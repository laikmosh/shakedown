<script>
  /**
   * The engine has no envelope — it is continuous — so what needs showing is the
   * mapping: what a given RPM turns into.
   *
   * Top: the tone itself, at the frequency and level the oscillator is being
   * given right now. Bottom: the transfer curve across the whole rev range, with
   * the band shaded and a live dot riding it. Floor, curve, both frequency ends
   * and the band edges all read off one picture, and the dot shows where the car
   * actually spends its time — which is the thing that was invisible for so long.
   */
  import * as graph from '../../lib/audio/graph.js';
  import { activeBand, bandPosition, curve, lastOutput } from '../../lib/audio/engineEffect.js';
  import { params } from '../../lib/params.svelte.js';
  import { session } from '../../lib/session.svelte.js';
  import { waveSample } from '../../lib/waveform.js';
  import { latestPacket } from '../../lib/ws.svelte.js';

  const reduced =
    typeof matchMedia === 'function' &&
    matchMedia('(prefers-reduced-motion: reduce)').matches;

  let waveCanvas;
  let curveCanvas;
  let phase = 0;
  let last = 0;

  /** Seconds for one idle sweep up the rev band and back down. */
  const SWEEP_SECS = 7;
  let sweep = 0;
  let sweeping = $state(true);

  /**
   * What to draw right now.
   *
   * While the car is actually driving — or the hand test is holding a rev — this
   * follows the real output, because that is the truth. Parked, there is nothing
   * to follow and a frozen picture makes the sliders look broken: moving the
   * limit frequency or the curve would change nothing on screen. So it sweeps
   * the band instead, and every parameter demonstrates itself continuously.
   */
  function sample(dt) {
    const driving = session.gateOpen || graph.engineTestActive();
    const out = lastOutput();

    if (driving && out.hz > 0) {
      sweeping = false;
      const packet = latestPacket();
      return { norm: out.norm, hz: out.hz, level: out.level, rpm: packet?.rpm ?? null };
    }

    sweeping = true;
    sweep = (sweep + dt / SWEEP_SECS) % 1;
    // Up and back down, so both ends of every range get their turn.
    const norm = 1 - Math.abs(sweep * 2 - 1);
    const { freqMin, freqMax, floor, exp, volume } = params.engine;
    return {
      norm,
      hz: freqMin + (freqMax - freqMin) * norm,
      level: volume * curve(norm, floor, exp),
      rpm: null,
    };
  }

  function drawWave(state, dt) {
    if (!waveCanvas) return;
    const ctx = waveCanvas.getContext('2d');
    const w = waveCanvas.width;
    const h = waveCanvas.height;
    const mid = h / 2;
    const { hz, level } = state;

    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(139, 151, 166, 0.13)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, mid + 0.5);
    ctx.lineTo(w, mid + 0.5);
    ctx.stroke();

    if (!reduced) phase += dt * hz * 0.35; // slowed, or it is a blur
    const amp = (h / 2 - 5) * Math.max(0.05, Math.min(1, level));
    // Cycles shown scale with pitch, so a higher note visibly bunches up.
    const cycles = 2 + (hz - 20) / 12;

    ctx.beginPath();
    for (let x = 0; x <= w; x += 1) {
      const y = mid - waveSample(params.engine.wave, (x / w) * cycles + phase) * amp;
      x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.strokeStyle = '#4fd1c5';
    ctx.lineWidth = 2;
    ctx.shadowColor = 'rgba(79, 209, 197, 0.85)';
    ctx.shadowBlur = 9;
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  function drawCurve(state) {
    if (!curveCanvas) return;
    const ctx = curveCanvas.getContext('2d');
    const w = curveCanvas.width;
    const h = curveCanvas.height;
    const packet = latestPacket();
    const redline = packet?.rpm_max || 11000;
    const reference = packet ?? { rpm_max: redline, rpm_min: 0 };
    const { floorPct, ceilPct } = activeBand(reference, params);
    const pad = 6;

    ctx.clearRect(0, 0, w, h);

    // band region
    ctx.fillStyle = 'rgba(79, 209, 197, 0.08)';
    ctx.fillRect(floorPct * w, 0, Math.max(1, (ceilPct - floorPct) * w), h);
    ctx.strokeStyle = 'rgba(79, 209, 197, 0.3)';
    ctx.setLineDash([2, 4]);
    for (const pct of [floorPct, ceilPct]) {
      ctx.beginPath();
      ctx.moveTo(pct * w, 0);
      ctx.lineTo(pct * w, h);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // the level curve across the whole rev range
    const levelAt = (rpm) => {
      const norm = bandPosition(rpm, redline, floorPct, ceilPct);
      return curve(norm, params.engine.floor, params.engine.exp) * params.engine.volume;
    };
    ctx.beginPath();
    for (let x = 0; x <= w; x += 1) {
      const y = h - pad - levelAt((x / w) * redline) * (h - pad * 2);
      x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.strokeStyle = '#4fd1c5';
    ctx.lineWidth = 2;
    ctx.shadowColor = 'rgba(79, 209, 197, 0.7)';
    ctx.shadowBlur = 8;
    ctx.stroke();
    ctx.shadowBlur = 0;

    // the frequency ramp, quieter — it shares the axis but not the units
    ctx.beginPath();
    for (let x = 0; x <= w; x += 1) {
      const norm = bandPosition((x / w) * redline, redline, floorPct, ceilPct);
      const hz = params.engine.freqMin + (params.engine.freqMax - params.engine.freqMin) * norm;
      const frac = (hz - 20) / 60;
      const y = h - pad - frac * (h - pad * 2);
      x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.strokeStyle = 'rgba(246, 185, 59, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Where the engine is: the real RPM while driving, otherwise the swept
    // position, so the dot and the waveform above always agree.
    const dotRpm =
      state.rpm ?? (floorPct + (ceilPct - floorPct) * state.norm) * redline;
    if (dotRpm) {
      const x = Math.min(1, dotRpm / redline) * w;
      const y = h - pad - levelAt(dotRpm) * (h - pad * 2);
      ctx.fillStyle = '#e8edf3';
      ctx.shadowColor = 'rgba(232, 237, 243, 0.9)';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    }
  }

  $effect(() => {
    // No dependency list: the loop re-reads every parameter each frame, so a
    // slider shows its effect immediately without restarting the animation.
    let raf = 0;
    last = performance.now();
    const frame = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const state = sample(dt);
      drawWave(state, dt);
      drawCurve(state);
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  });
</script>

<div class="scope">
  <canvas bind:this={waveCanvas} width="600" height="86" aria-hidden="true"></canvas>
  <div class="divider"></div>
  <canvas bind:this={curveCanvas} class="curve" width="600" height="96" aria-hidden="true"></canvas>
  <div class="meta">
    <span class="mode" class:demo={sweeping}>{sweeping ? 'demo sweep' : 'live'}</span>
    <span class="legend"><i class="sw level"></i>level</span>
    <span class="legend"><i class="sw freq"></i>pitch</span>
    <span>limit</span>
  </div>
</div>

<style>
  .scope {
    margin: 0.3rem 0 0.5rem;
    border: 1px solid var(--line);
    border-radius: 0.6rem;
    background:
      radial-gradient(80% 120% at 50% 0%, rgb(79 209 197 / 0.07), transparent 70%),
      var(--bg);
    overflow: hidden;
  }
  canvas {
    display: block;
    width: 100%;
    height: 5.4rem;
  }
  .curve {
    height: 6rem;
  }
  /* Pinned at the top of a short screen, this has to leave room for controls. */
  @media (max-height: 46rem) {
    canvas { height: 4.2rem; }
    .curve { height: 4.6rem; }
  }
  .divider {
    height: 1px;
    background: var(--line);
  }
  .meta {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.5rem;
    padding: 0.35rem 0.6rem 0.5rem;
    font-size: 0.62rem;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--dim);
  }
  .legend {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }
  .sw {
    width: 0.8rem;
    height: 0.15rem;
    border-radius: 1px;
  }
  .sw.level {
    background: var(--accent);
  }
  .sw.freq {
    background: var(--warn);
  }
  .mode {
    color: var(--accent);
  }
  .mode.demo {
    color: var(--dim);
  }
</style>
