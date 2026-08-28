<script>
  /**
   * Where every voice is going, and what is actually coming out of each channel.
   *
   * Per-voice channel pickers alone leave one question unanswered, and it is the
   * question that matters on a rig with a single transducer wired to one side:
   * is anything being sent somewhere nothing is plugged in? A routing table can
   * only say what was configured. The two meters say what the output is really
   * carrying, measured after the limiter — so a voice stranded on a dead channel
   * shows up as a bar moving on a side you cannot feel.
   *
   * The meters are read from the animation frame and written straight into the
   * DOM, never into reactive state: this updates continuously and re-rendering a
   * component sixty times a second is the one cost this project cannot pay.
   */
  import Channel from './Channel.svelte';
  import Picker from './Picker.svelte';
  import * as graph from '../../lib/audio/graph.js';
  import { device, params, ZONES } from '../../lib/params.svelte.js';

  let { voices } = $props();

  let split = $derived(
    voices.filter((v) => params[v.key].zone !== 'all').length
  );

  let leftEl, rightEl, leftBar, rightBar, reductionEl;

  /** Peak-hold decay, so a thump leaves a mark long enough to read. */
  const FALL = 0.9;
  let held = { left: 0, right: 0 };

  $effect(() => {
    let raf = 0;
    const frame = () => {
      const levels = graph.channelLevels();
      for (const side of ['left', 'right']) {
        held[side] = Math.max(levels[side], held[side] * FALL);
      }
      paint(leftBar, leftEl, held.left);
      paint(rightBar, rightEl, held.right);

      if (reductionEl) {
        const dB = graph.limiterReduction();
        reductionEl.textContent = dB < -0.5 ? `${dB.toFixed(1)} dB` : 'none';
        reductionEl.classList.toggle('warn', dB < -6);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  });

  function paint(bar, readout, level) {
    if (!bar) return;
    // Square-rooted: RMS of a sine peaking at 1.0 is 0.7, and the interesting
    // part of a haptic signal lives well below that.
    const shown = Math.min(1, Math.sqrt(level) * 1.2);
    bar.style.width = `${shown * 100}%`;
    bar.classList.toggle('live', level > 0.002);
    if (readout) readout.textContent = level > 0.002 ? `${Math.round(shown * 100)}%` : 'silent';
  }

  /** Which voices are currently routed to each side, for the summary lines. */
  let sides = $derived.by(() => {
    const out = { left: [], right: [] };
    for (const voice of voices) {
      const channel = params[voice.key].channel;
      if (!params[voice.key].enabled) continue;
      if (channel !== 'right') out.left.push(voice.name);
      if (channel !== 'left') out.right.push(voice.name);
    }
    return out;
  });
</script>

<p class="hint">
  One transducer on one channel? Leave everything on <strong>Both</strong> — a
  mono signal is copied to each side at full level, so nothing is lost. Split
  them only once a second shaker is wired.
</p>

<div class="meters">
  <div class="meter">
    <span class="side">Left</span>
    <span class="track"><i bind:this={leftBar}></i></span>
    <span class="read" bind:this={leftEl}>silent</span>
  </div>
  <div class="meter">
    <span class="side">Right</span>
    <span class="track"><i bind:this={rightBar}></i></span>
    <span class="read" bind:this={rightEl}>silent</span>
  </div>
</div>

<p class="hint">
  Measured at the output, after the limiter. Play the resonance sweep on one side
  to find out which transducer is which — and if a side reads a level you cannot
  feel, that is a voice going somewhere nothing is connected.
</p>

<div class="going">
  <div><b>Left carries</b><span>{sides.left.join(' · ') || 'nothing'}</span></div>
  <div><b>Right carries</b><span>{sides.right.join(' · ') || 'nothing'}</span></div>
  <div><b>Limiter pulling back</b><span bind:this={reductionEl}>none</span></div>
</div>

<p class="hint">
  Ten voices can sound at once. When the limiter is working hard the whole rig
  goes flat rather than loud, so drop the master or a voice level if that reads
  more than a few dB.
</p>

<h3>Channel</h3>
{#each voices as voice}
  <Channel bind:value={params[voice.key].channel} label={voice.name} />
{/each}
<Channel bind:value={params.tone.channel} label="Resonance sweep" />

<h3>Device</h3>
<p class="hint">
  A second phone is a second shaker. Give each device a zone in
  <strong>Settings</strong>, assign voices to zones here, and each phone plays
  only its own — the engine and road under the seat, impacts and lockup on the
  pedal tray, say. Both fed the same telemetry, so they cannot drift apart, and
  there is no sound card or cable run between them.
</p>
<p class="hint">
  This device is zone <strong>{device.zone}</strong>.
  {#if device.zone === 'all'}
    It plays everything, which is what one phone should do.
  {:else if !split}
    Nothing is assigned to a zone yet, so it still plays everything.
  {/if}
</p>
{#each voices as voice}
  <Picker
    bind:value={params[voice.key].zone}
    label={voice.name}
    options={ZONES}
    muted={params[voice.key].zone !== 'all' &&
      device.zone !== 'all' &&
      params[voice.key].zone !== device.zone}
  />
{/each}

<style>
  .meters {
    display: grid;
    gap: 0.35rem;
    margin: 0.3rem 0 0.6rem;
  }
  .meter {
    display: grid;
    grid-template-columns: 2.8rem 1fr 3.2rem;
    align-items: center;
    gap: 0.5rem;
  }
  .side {
    font-size: 0.7rem;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--dim);
  }
  .track {
    display: block;
    height: 0.55rem;
    border-radius: 0.3rem;
    background: var(--bg);
    border: 1px solid var(--line);
    overflow: hidden;
  }
  .track i {
    display: block;
    height: 100%;
    width: 0;
    background: var(--dim);
    transition: background 160ms ease;
  }
  .track i:global(.live) {
    background: var(--accent);
  }
  .read {
    font-size: 0.72rem;
    color: var(--dim);
    text-align: right;
    font-variant-numeric: tabular-nums;
  }

  .going {
    display: grid;
    gap: 0.3rem;
    margin: 0.2rem 0 0.6rem;
    padding: 0.6rem 0.7rem;
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 0.6rem;
  }
  .going div {
    display: flex;
    justify-content: space-between;
    gap: 0.8rem;
    font-size: 0.8rem;
  }
  .going b {
    font-weight: 400;
    color: var(--dim);
    flex: none;
  }
  .going span {
    text-align: right;
    color: var(--fg);
  }
  .going span:global(.warn) {
    color: var(--warn);
  }

  h3 {
    margin: 1rem 0 0.3rem;
    font-size: 0.68rem;
    letter-spacing: 0.13em;
    text-transform: uppercase;
    color: var(--accent);
    font-weight: 500;
  }
</style>
