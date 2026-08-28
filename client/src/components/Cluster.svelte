<script>
  /**
   * The Play screen: one instrument cluster.
   *
   * Every value here is read from the audio layer rather than recomputed, so the
   * display cannot drift from what the shaker is actually being fed — the engine
   * waveform is drawn from the frequency and level the oscillator was last given.
   *
   * It runs on its own animation frame and touches no reactive state per frame.
   * The main thread also parses telemetry and schedules Web Audio, so a cluster
   * that re-rendered components at 60Hz would be paid for in the one place this
   * project cannot afford it.
   */
  import Slider from './Slider.svelte';
  import * as graph from '../lib/audio/graph.js';
  import { lastOutput } from '../lib/audio/engineEffect.js';
  import { params } from '../lib/params.svelte.js';
  import {
    derivedState,
    eventState,
    session,
    slipState,
    suspPeaks,
  } from '../lib/session.svelte.js';
  import { METERED, voiceSupported } from '../lib/voices.js';
  import { conn, latestPacket } from '../lib/ws.svelte.js';

  let { ontune } = $props();

  const GEAR_LABEL = { '-1': 'R', 0: 'N' };
  const reduced =
    typeof matchMedia === 'function' &&
    matchMedia('(prefers-reduced-motion: reduce)').matches;

  // -- dial geometry ------------------------------------------------------
  const CX = 200, CY = 172, R = 150;
  const A0 = 148, A1 = 392; // a 244-degree sweep, opening at the bottom

  function polar(r, deg) {
    const a = ((deg - 90) * Math.PI) / 180;
    return [CX + r * Math.cos(a), CY + r * Math.sin(a)];
  }
  function arcPath(r) {
    const [x0, y0] = polar(r, A0);
    const [x1, y1] = polar(r, A1);
    return `M${x0} ${y0} A${r} ${r} 0 1 1 ${x1} ${y1}`;
  }
  const TRACK = arcPath(R);

  // -- element handles ----------------------------------------------------
  let bandEl, valueEl, needleEl, waveEl;
  let gearEl, rpmEl, kmhEl, hzEl;

  const WHEEL_POS = [
    [-36, 26], [36, 26],   // FL FR
    [-36, 90], [36, 90],   // RL RR
  ];

  /**
   * Every voice with a meter — the engine is the dial itself.
   *
   * Only the ones switched on get a row. With ten voices, listing the muted ones
   * would push the ones you are actually feeling off the bottom of the screen,
   * and a meter for something that cannot sound is not information. Enabling a
   * voice in Tune makes its row appear here.
   */
  const wheelEls = WHEEL_POS.map(() => ({ g: null, ring: null, body: null }));
  const voiceEls = Object.fromEntries(
    METERED.map((v) => [v.key, { row: null, sig: null, read: null }])
  );

  /**
   * Which voices get a row: the ones switched on that this packet format can
   * actually drive. A meter pinned at zero because the console cannot send
   * steering is indistinguishable from a broken effect, so it is not shown at
   * all — the Tune panel is where it explains itself.
   */
  let format = $state('A');
  $effect(() => {
    const timer = setInterval(() => (format = derivedState().format), 500);
    return () => clearInterval(timer);
  });

  let shown = $derived(
    METERED.filter((v) => params[v.key].enabled && voiceSupported(v, format))
  );

  const chanEls = { left: null, right: null };
  const chanHold = { left: 0, right: 0 };

  // -- the frame loop -----------------------------------------------------
  let shownRpm = 0;
  let phase = 0;
  let sweep = 1.15; // ignition self-test, like a real cluster

  // Interpolated in JS rather than with color-mix(): this is written straight
  // into an SVG attribute every frame, where support is far less certain.
  const COOL = [79, 209, 197], WARM = [246, 185, 59], HOT = [255, 95, 69];
  const mix = (a, b, t) =>
    `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',')})`;

  function heat(t) {
    const k = Math.max(0, Math.min(1, t));
    return k < 0.55 ? mix(COOL, WARM, k / 0.55) : mix(WARM, HOT, (k - 0.55) / 0.45);
  }

  function drawFrame(dt) {
    const packet = latestPacket();
    const out = lastOutput();
    const redline = packet?.rpm_max || 11000;

    let rpm = packet?.rpm ?? 0;
    if (sweep > 0) {
      sweep -= dt;
      rpm = redline * Math.sin(Math.min(Math.PI, (1.15 - sweep) * 2.9));
    }

    // Critically damped follow: an instrument settles, it does not snap.
    shownRpm += (rpm - shownRpm) * Math.min(1, dt * 12);
    const t = Math.max(0, Math.min(1, shownRpm / redline));

    valueEl?.setAttribute('stroke-dasharray', `${t * 100} 100`);
    valueEl?.setAttribute('stroke', heat(out.norm));

    if (bandEl) {
      const from = (out.bandFrom / redline) * 100;
      const to = (out.bandTo / redline) * 100;
      bandEl.setAttribute('stroke-dasharray', `0 ${from} ${Math.max(0, to - from)} 100`);
    }

    const deg = A0 + (A1 - A0) * t;
    const [nx0, ny0] = polar(R - 31, deg);
    const [nx1, ny1] = polar(R - 5, deg);
    if (needleEl) {
      needleEl.setAttribute('x1', nx0); needleEl.setAttribute('y1', ny0);
      needleEl.setAttribute('x2', nx1); needleEl.setAttribute('y2', ny1);
      needleEl.setAttribute('stroke', out.norm >= 0.999 ? '#ff5f45' : 'var(--fg)');
    }

    if (gearEl) {
      const gear = packet ? (GEAR_LABEL[packet.gear] ?? packet.gear) : '—';
      if (gearEl.textContent !== String(gear)) gearEl.textContent = gear;
      gearEl.classList.toggle('limit', out.norm >= 0.999);
    }
    if (rpmEl) rpmEl.textContent = packet ? Math.round(shownRpm).toLocaleString('en-US') : '—';
    if (kmhEl) kmhEl.textContent = packet ? Math.round(packet.speed * 3.6) : '—';
    if (hzEl) hzEl.textContent = out.hz ? out.hz.toFixed(1) : '—';

    drawWave(dt, out);
    drawWheels(packet);
    drawVoices();
  }

  function drawWave(dt, out) {
    if (!waveEl) return;
    const ctx = waveEl.getContext('2d');
    const w = waveEl.width, h = waveEl.height;
    ctx.clearRect(0, 0, w, h);
    if (!out.hz) return;

    if (!reduced) phase += dt * out.hz;
    const level = Math.max(0, Math.min(1, out.level));
    ctx.beginPath();
    for (let x = 0; x <= w; x += 2) {
      const y =
        h / 2 +
        Math.sin((x / w) * Math.PI * 6 + phase * 2 * Math.PI) * (h / 2 - 3) * level;
      x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.strokeStyle = out.norm >= 0.999 ? '#ff5f45' : '#4fd1c5';
    ctx.lineWidth = 2;
    ctx.globalAlpha = 0.3 + 0.7 * level;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawWheels(packet) {
    const peaks = suspPeaks();
    const slip = slipState();
    for (let i = 0; i < wheelEls.length; i++) {
      const el = wheelEls[i];
      if (!el?.body) continue;
      const hit = peaks[i] ?? 0;
      const struck = hit >= params.impact.thresholdMm;
      el.body.setAttribute('fill', struck ? 'var(--accent)' : 'var(--line)');
      const [dx, dy] = WHEEL_POS[i];
      el.g.setAttribute(
        'transform',
        `translate(${CX + dx} ${CY + dy + Math.min(3, hit * 0.5)})`
      );
      const ratio = Math.abs(slip.ratioPerWheel?.[i] ?? 0);
      const slipping = ratio >= params.screech.thresholdPct;
      el.ring.setAttribute('opacity', slipping ? String(Math.min(1, ratio * 2)) : '0');
      el.ring.setAttribute('r', String(12 + (slipping ? Math.min(6, ratio * 8) : 0)));
    }
  }

  /** A one-shot's meter is its envelope decaying, so a fired event is visible. */
  function envelope(agoMs, lengthMs) {
    return Math.max(0, 1 - agoMs / lengthMs);
  }

  function drawVoices() {
    const peaks = suspPeaks();
    const slip = slipState();
    const events = eventState();
    const derived = derivedState();
    const ducked = graph.duckedEffects();

    const worstStrike = Math.max(...peaks);
    const shiftEnv = envelope(events.shiftAgoMs, params.shift.decayMs + 60);
    const boostEnv = envelope(events.boostAgoMs, params.boost.decayMs + 60);
    const held = (key) => graph.voiceHeld(key);

    const readings = {
      road: {
        value: derived.textureMm,
        live: held('road'),
        text: `${derived.textureMm.toFixed(2)} mm`,
      },
      impact: {
        value: worstStrike,
        live: worstStrike >= params.impact.thresholdMm,
        text: `${worstStrike.toFixed(1)} mm`,
      },
      shift: { value: shiftEnv, live: shiftEnv > 0.02, text: shiftEnv > 0.02 ? 'fired' : '—' },
      screech: {
        value: slip.spinRatio,
        live: held('screech'),
        text: slip.calibrated ? `${Math.round(slip.spinRatio * 100)}%` : 'calibrating',
      },
      lockup: {
        value: slip.lockRatio,
        live: held('lockup'),
        text: slip.calibrated ? `${Math.round(slip.lockRatio * 100)}%` : 'calibrating',
      },
      brake: {
        value: derived.decelG,
        live: held('brake'),
        text: `${derived.decelG.toFixed(2)} g`,
      },
      revlimit: {
        value: held('revlimit') ? 1 : 0,
        live: held('revlimit'),
        text: held('revlimit') ? 'on it' : '—',
      },
      assist: {
        value: held('assist') ? 1 : 0,
        live: held('assist'),
        text: held('assist') ? 'cutting' : '—',
      },
      boost: { value: boostEnv, live: boostEnv > 0.02, text: boostEnv > 0.02 ? 'dumped' : '—' },
      understeer: {
        value: derived.balance.understeer,
        live: held('understeer'),
        text: derived.balance.calibrated
          ? `${Math.round(derived.balance.understeer * 100)}%`
          : 'learning',
      },
      oversteer: {
        value: derived.balance.oversteer,
        live: held('oversteer'),
        text: derived.balance.calibrated
          ? `${Math.round(derived.balance.oversteer * 100)}%`
          : 'learning',
      },
    };

    for (const voice of METERED) {
      const el = voiceEls[voice.key];
      if (!el?.sig) continue;
      const r = readings[voice.key];
      const width = Math.max(0, Math.min(1, r.value / voice.meterMax)) * 300;
      el.sig.setAttribute('width', String(width));
      el.sig.setAttribute('fill', r.live ? 'var(--accent)' : 'var(--dim)');
      if (el.read.textContent !== r.text) el.read.textContent = r.text;
      el.row.classList.toggle('live', r.live);
      // Ducking is shown, not documented.
      el.row.classList.toggle('ducked', ducked.has(voice.key));
    }

    drawChannels();
  }

  /**
   * The two output channels, measured after the limiter.
   *
   * On the Play screen rather than only in Tune because this is the question you
   * ask while seated: is the rig getting everything? A rig with one transducer
   * on one side shows one bar moving and the other flat, and that is exactly
   * right — until a voice is routed away and the flat side starts moving.
   */
  function drawChannels() {
    if (!chanEls.left) return;
    const levels = graph.channelLevels();
    for (const side of ['left', 'right']) {
      chanHold[side] = Math.max(levels[side], chanHold[side] * 0.9);
      const shown = Math.min(1, Math.sqrt(chanHold[side]) * 1.2);
      chanEls[side].style.width = `${shown * 100}%`;
      chanEls[side].classList.toggle('quiet', chanHold[side] <= 0.002);
    }
  }

  $effect(() => {
    let raf = 0;
    let last = performance.now();
    const frame = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      drawFrame(dt);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  });

  // Ticks are static; build them once.
  const TICKS = (() => {
    const out = [];
    for (let i = 0; i <= 11; i++) {
      const t = i / 11;
      const deg = A0 + (A1 - A0) * t;
      const [x1, y1] = polar(R - 16, deg);
      const [x2, y2] = polar(R - 22, deg);
      out.push({ x1, y1, x2, y2, hot: t > 0.82 });
    }
    return out;
  })();
</script>

<div class="cluster">
  <div class="dialwrap">
    <svg class="dial" viewBox="0 0 400 320" role="img"
         aria-label="Engine speed, mapped rev band, and per-wheel activity">
      {#each TICKS as tick}
        <line x1={tick.x1} y1={tick.y1} x2={tick.x2} y2={tick.y2}
              stroke={tick.hot ? '#ff5f45' : 'var(--line)'} stroke-width="1.5" />
      {/each}

      <path d={TRACK} pathLength="100" fill="none" stroke="var(--line)" stroke-width="2" />
      <!-- the slice of the rev range that maps to output -->
      <path bind:this={bandEl} d={TRACK} pathLength="100" fill="none"
            stroke="var(--line)" stroke-width="11" opacity="0.7" />
      <path bind:this={valueEl} d={TRACK} pathLength="100" fill="none"
            stroke="var(--accent)" stroke-width="11" />
      <line bind:this={needleEl} stroke="var(--fg)" stroke-width="2.5" stroke-linecap="round" />

      <!-- wheels in plan view: a front-left kerb lights front-left -->
      {#each WHEEL_POS as pos, i}
        <g bind:this={wheelEls[i].g} transform="translate({CX + pos[0]} {CY + pos[1]})">
          <circle bind:this={wheelEls[i].ring} r="12" fill="none"
                  stroke="var(--warn)" stroke-width="2" opacity="0" />
          <rect bind:this={wheelEls[i].body} x="-4.5" y="-9" width="9" height="18"
                rx="2" fill="var(--line)" />
        </g>
      {/each}
    </svg>

    <div class="centre">
      <div class="gear" bind:this={gearEl}>—</div>
      <div class="rpm"><b bind:this={rpmEl}>—</b> rpm</div>
      <div class="kmh"><span bind:this={kmhEl}>—</span> km/h</div>
      <div class="tone">
        <canvas bind:this={waveEl} class="wave" width="600" height="60" aria-hidden="true"></canvas>
        <div class="tonelabel"><span>tone</span><b><span bind:this={hzEl}>—</span> Hz</b></div>
      </div>
    </div>
  </div>

  <div class="voices">
    {#each shown as voice (voice.key)}
      <div class="voice" bind:this={voiceEls[voice.key].row}>
        <button class="vname" onclick={() => ontune?.(voice.key)}>{voice.name}</button>
        <span class="meter">
          <svg viewBox="0 0 300 22" preserveAspectRatio="none">
            <rect x="0" y="8" width="300" height="6" fill="var(--panel)" />
            <rect bind:this={voiceEls[voice.key].sig} x="0" y="8" width="0" height="6"
                  fill="var(--dim)" />
          </svg>
        </span>
        <span class="vread" bind:this={voiceEls[voice.key].read}>—</span>
      </div>
    {/each}
  </div>

  <div class="channels">
    <span class="clabel">L</span>
    <span class="ctrack"><i bind:this={chanEls.left} class="quiet"></i></span>
    <span class="clabel">R</span>
    <span class="ctrack"><i bind:this={chanEls.right} class="quiet"></i></span>
  </div>

  <Slider label="Master volume" bind:value={params.master.volume} min={0} max={1} step={0.01} />

  <button
    class="mute"
    class:muted={params.master.volume === 0}
    onclick={() => (params.master.volume = params.master.volume > 0 ? 0 : 0.8)}
  >
    {params.master.volume > 0 ? 'Mute' : 'Unmute'}
  </button>

  {#if session.wakeLock === 'none'}
    <p class="warnline">
      Screen may sleep — no wake lock available. Set the phone's auto-lock to Never.
    </p>
  {/if}
</div>

<style>
  .cluster {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }

  .dialwrap {
    position: relative;
    width: 100%;
    margin: 0 auto 0.4rem;
    background: radial-gradient(120% 90% at 50% 12%, #161d25 0%, var(--panel) 44%, var(--bg) 100%);
    border: 1px solid var(--line);
    border-radius: 0.5rem;
    overflow: hidden;
  }
  .dial {
    display: block;
    width: 100%;
    height: auto;
  }

  .centre {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    padding-top: 3%;
    pointer-events: none;
  }
  .gear {
    font-size: clamp(3.6rem, 20vw, 5rem);
    font-weight: 250;
    line-height: 0.86;
    letter-spacing: -0.045em;
    font-variant-numeric: tabular-nums;
  }
  .gear:global(.limit) {
    color: #ff5f45;
  }
  .rpm {
    font-size: clamp(0.95rem, 4.4vw, 1.15rem);
    color: var(--dim);
    margin-top: 0.2rem;
    font-variant-numeric: tabular-nums;
  }
  .rpm b {
    font-weight: 500;
    color: var(--fg);
  }
  .kmh {
    font-size: 0.64rem;
    letter-spacing: 0.15em;
    text-transform: uppercase;
    color: var(--dim);
    margin-top: 0.25rem;
    font-variant-numeric: tabular-nums;
  }
  .tone {
    margin-top: 0.7rem;
    width: 58%;
  }
  .wave {
    display: block;
    width: 100%;
    height: 30px;
  }
  .tonelabel {
    display: flex;
    justify-content: space-between;
    font-size: 0.56rem;
    letter-spacing: 0.15em;
    text-transform: uppercase;
    color: var(--dim);
    margin-top: 0.1rem;
  }
  .tonelabel b {
    color: var(--accent);
    font-weight: 500;
    font-variant-numeric: tabular-nums;
  }

  .voices {
    display: grid;
    gap: 0.4rem;
  }
  .voice {
    display: grid;
    grid-template-columns: 4.6rem 1fr 3.4rem;
    align-items: center;
    gap: 0.5rem;
    min-height: 3rem;
    padding: 0 0.5rem;
    border: 1px solid var(--line);
    border-radius: 0.4rem;
    background: var(--panel);
    transition: opacity 160ms ease, border-color 160ms ease;
  }
  .voice:global(.ducked) {
    opacity: 0.32;
  }
  .voice:global(.live) {
    border-color: var(--accent);
  }
  .vname {
    font-size: 0.66rem;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--dim);
    background: none;
    border: 0;
    padding: 0.6rem 0;
    text-align: left;
    font-family: inherit;
  }
  .voice:global(.live) .vname {
    color: var(--fg);
  }
  .meter {
    display: block;
    padding: 0.5rem 0;
  }
  .meter svg {
    display: block;
    width: 100%;
    height: 22px;
  }
  .vread {
    font-size: 0.75rem;
    color: var(--dim);
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .voice:global(.live) .vread {
    color: var(--accent);
  }

  /* Two hairlines rather than a panel: this is a glance-check that both sides
     are carrying what you meant them to, not something to read while driving. */
  .channels {
    display: grid;
    grid-template-columns: auto 1fr auto 1fr;
    align-items: center;
    gap: 0.4rem;
    padding: 0.1rem 0.2rem;
  }
  .clabel {
    font-size: 0.6rem;
    letter-spacing: 0.1em;
    color: var(--dim);
  }
  .ctrack {
    display: block;
    height: 0.3rem;
    border-radius: 0.15rem;
    background: var(--panel);
    overflow: hidden;
  }
  .ctrack i {
    display: block;
    height: 100%;
    width: 0;
    background: var(--accent);
  }
  .ctrack i:global(.quiet) {
    background: var(--line);
  }

  .mute {
    margin-top: 0.25rem;
    padding: 1rem;
    font-size: 1.05rem;
    font-weight: 600;
    border: 1px solid var(--line);
    border-radius: 0.75rem;
    background: var(--panel);
    color: var(--fg);
  }
  .mute.muted {
    background: var(--warn);
    color: #1a1000;
    border-color: transparent;
  }
  .warnline {
    color: var(--warn);
    font-size: 0.8rem;
  }
</style>
