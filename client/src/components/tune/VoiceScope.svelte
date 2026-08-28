<script>
  /**
   * One shot, drawn as it will be felt.
   *
   * The trace is the actual signal: the selected waveform, at the frequency set
   * on the slider, shaped by the ADSR from the knobs. That makes the whole voice
   * legible at once — a 90ms decay at 40Hz is visibly four cycles, and pulling
   * the release out to 400ms visibly turns a punch into a wobble. Numbers cannot
   * say that; the shape says it immediately.
   *
   * When the effect fires — a real kerb, or the test button — a playhead sweeps
   * the trace in real time, so the picture and the seat agree.
   */
  import { envelopeAt, envelopeLength, waveSample } from '../../lib/waveform.js';

  let {
    shape = 'sine',
    freq = 40,
    level = 1,
    attackMs,
    decayMs,
    sustain,
    holdMs = 0,
    releaseMs,
    /** Screech holds its sustain for as long as the slide lasts. */
    sustained = false,
    /** ms since this voice last fired; Infinity when it has not. */
    ago = () => Infinity,
    /** Whether a sustained voice is being held right now. */
    held = () => false,
  } = $props();

  const reduced =
    typeof matchMedia === 'function' &&
    matchMedia('(prefers-reduced-motion: reduce)').matches;

  let canvas;

  // A nominal hold, so a sustained voice still shows a stage with no set length.
  let hold = $derived(sustained ? Math.max(140, (attackMs + decayMs) * 0.9) : holdMs);
  let env = $derived({ attackMs, decayMs, sustain, holdMs: hold, releaseMs });
  let totalMs = $derived(Math.max(1, envelopeLength(env)));

  function render() {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const mid = h / 2;
    const amp = (h / 2 - 6) * Math.max(0.05, level);

    ctx.clearRect(0, 0, w, h);

    // -- ground: a faint grid, so amplitude has a reference ------------------
    ctx.strokeStyle = 'rgba(139, 151, 166, 0.13)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, mid + 0.5);
    ctx.lineTo(w, mid + 0.5);
    ctx.stroke();

    // -- stage dividers ------------------------------------------------------
    const stages = [attackMs, attackMs + decayMs, attackMs + decayMs + hold];
    ctx.strokeStyle = 'rgba(139, 151, 166, 0.16)';
    ctx.setLineDash([2, 4]);
    for (const ms of stages) {
      const x = (ms / totalMs) * w;
      ctx.beginPath();
      ctx.moveTo(x, 4);
      ctx.lineTo(x, h - 4);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // -- the envelope, as a glowing outline ----------------------------------
    const upper = [];
    const lower = [];
    for (let x = 0; x <= w; x += 2) {
      const ms = (x / w) * totalMs;
      const e = envelopeAt(ms, env) * amp;
      upper.push([x, mid - e]);
      lower.push([x, mid + e]);
    }

    ctx.beginPath();
    upper.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    for (let i = lower.length - 1; i >= 0; i--) ctx.lineTo(lower[i][0], lower[i][1]);
    ctx.closePath();
    const fill = ctx.createLinearGradient(0, 0, 0, h);
    fill.addColorStop(0, 'rgba(79, 209, 197, 0.16)');
    fill.addColorStop(0.5, 'rgba(79, 209, 197, 0.05)');
    fill.addColorStop(1, 'rgba(79, 209, 197, 0.16)');
    ctx.fillStyle = fill;
    ctx.fill();

    ctx.strokeStyle = 'rgba(79, 209, 197, 0.45)';
    ctx.lineWidth = 1;
    for (const side of [upper, lower]) {
      ctx.beginPath();
      side.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
    }

    // -- the signal itself ---------------------------------------------------
    // Cycles across the view = frequency x duration. At 40Hz over 180ms that is
    // about seven, which is exactly what the shaker will do.
    const cycles = (freq * totalMs) / 1000;
    const playAt = playhead();

    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(79, 209, 197, 0.85)';
    ctx.shadowBlur = 9;
    ctx.beginPath();
    for (let x = 0; x <= w; x += 1) {
      const frac = x / w;
      const ms = frac * totalMs;
      const y = mid - waveSample(shape, frac * cycles) * envelopeAt(ms, env) * amp;
      x ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.strokeStyle = '#4fd1c5';
    ctx.stroke();
    ctx.shadowBlur = 0;

    // -- playhead ------------------------------------------------------------
    if (playAt !== null) {
      const x = playAt * w;
      // Dim what has not happened yet, so the sweep reads as progress.
      ctx.fillStyle = 'rgba(11, 14, 18, 0.62)';
      ctx.fillRect(x, 0, w - x, h);

      ctx.strokeStyle = '#e8edf3';
      ctx.shadowColor = 'rgba(232, 237, 243, 0.9)';
      ctx.shadowBlur = 8;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, 2);
      ctx.lineTo(x, h - 2);
      ctx.stroke();
      ctx.shadowBlur = 0;
    }
  }

  /** 0..1 across the envelope, or null when nothing is playing. */
  function playhead() {
    if (reduced) return null;
    const since = ago();
    if (sustained && held()) {
      // Sit in the sustain while the tyres are still sliding.
      const into = Math.min(since, attackMs + decayMs + hold);
      return Math.min(1, into / totalMs);
    }
    if (!Number.isFinite(since) || since > totalMs) return null;
    return since / totalMs;
  }

  $effect(() => {
    // Touch every parameter so the static picture redraws when a knob moves.
    void [shape, freq, level, attackMs, decayMs, sustain, hold, releaseMs];
    let raf = 0;
    const frame = () => {
      render();
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  });
</script>

<div class="scope">
  <canvas bind:this={canvas} width="600" height="128" aria-hidden="true"></canvas>
  <div class="meta">
    <span>{shape}</span>
    <span>{freq.toFixed(1)} Hz</span>
    <span>{((freq * totalMs) / 1000).toFixed(1)} cycles</span>
    <span>{sustained ? 'held while sliding' : `${Math.round(totalMs)} ms`}</span>
  </div>
</div>

<style>
  .scope {
    position: relative;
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
    height: 8rem;
  }
  @media (max-height: 46rem) {
    canvas { height: 6rem; }
  }
  .meta {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.35rem 0.6rem 0.5rem;
    font-size: 0.62rem;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--dim);
    font-variant-numeric: tabular-nums;
  }
  .meta span:first-child {
    color: var(--accent);
  }
</style>
