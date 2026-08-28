<script>
  /**
   * Pick a waveform by its shape rather than its name.
   *
   * The icons are drawn from the same function the synth and the scope use, so
   * the button shows the curve you are about to hear — no hand-drawn glyph that
   * can quietly stop matching the audio.
   */
  import { SHAPE_NOTES, SHAPES, waveSample } from '../lib/waveform.js';

  let { value = $bindable('sine') } = $props();

  const W = 44, H = 20;

  function iconPath(shape) {
    const points = [];
    for (let x = 0; x <= W; x += 1) {
      const y = H / 2 - waveSample(shape, (x / W) * 1.5) * (H / 2 - 3);
      points.push(`${x === 0 ? 'M' : 'L'}${x} ${y.toFixed(2)}`);
    }
    return points.join(' ');
  }

  const PATHS = Object.fromEntries(SHAPES.map((s) => [s, iconPath(s)]));
</script>

<div class="waves" role="radiogroup" aria-label="Waveform">
  {#each SHAPES as shape}
    <button
      class:on={value === shape}
      role="radio"
      aria-checked={value === shape}
      aria-label={shape}
      onclick={() => (value = shape)}
    >
      <svg viewBox="0 0 {W} {H}" aria-hidden="true">
        <path d={PATHS[shape]} fill="none" stroke="currentColor" stroke-width="2"
              stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke" />
      </svg>
      <span>{shape}</span>
    </button>
  {/each}
</div>
<p class="hint">{SHAPE_NOTES[value]}</p>

<style>
  .waves {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 0.35rem;
    margin: 0.3rem 0 0.1rem;
  }
  button {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.2rem;
    padding: 0.5rem 0.2rem;
    border: 1px solid var(--line);
    border-radius: 0.55rem;
    background: transparent;
    color: var(--dim);
  }
  button.on {
    color: var(--accent);
    border-color: var(--accent);
    background: rgb(79 209 197 / 0.08);
  }
  svg {
    display: block;
    width: 100%;
    max-width: 2.9rem;
    height: 1.2rem;
    overflow: visible;
  }
  button.on svg {
    filter: drop-shadow(0 0 4px rgb(79 209 197 / 0.75));
  }
  span {
    font-size: 0.58rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
</style>
