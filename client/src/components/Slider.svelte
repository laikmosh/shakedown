<script>
  /**
   * A slider, for single continuous values where precision across a long travel
   * matters — levels, frequencies, thresholds.
   *
   * The track and thumb are drawn by hand rather than left to the platform. A
   * native range input renders a fixed ~28px thumb no matter how tall the input
   * is, so making the control taller only pads it with dead space: the thumb
   * stays exactly as hard to hit. The visible size has to be set explicitly.
   */
  let {
    label,
    value = $bindable(),
    min = 0,
    max = 1,
    step = 0.01,
    unit = '',
    hint = '',
    format = (v) => (step < 1 ? v.toFixed(2) : String(v)),
  } = $props();

  // Drives the filled portion of the track, so the slider reads at a glance.
  let pct = $derived(`${((value - min) / (max - min)) * 100}%`);
</script>

<label class="slider">
  <span class="row">
    <span class="label">{label}</span>
    <span class="value">{format(value)}{unit}</span>
  </span>
  <input type="range" {min} {max} {step} bind:value style="--pct: {pct}" />
  {#if hint}<span class="hint">{hint}</span>{/if}
</label>

<style>
  .slider {
    display: block;
    padding: 0.55rem 0;
  }
  .row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 1rem;
  }
  .label {
    font-size: 0.95rem;
  }
  .value {
    font-variant-numeric: tabular-nums;
    color: var(--accent);
    font-size: 0.95rem;
  }
  .hint {
    display: block;
    font-size: 0.75rem;
    color: var(--dim);
    margin-top: 0.15rem;
  }

  input[type='range'] {
    -webkit-appearance: none;
    appearance: none;
    display: block;
    width: 100%;
    margin: 0.35rem 0 0;
    background: transparent;
    /* The element's height is the hit area; the thumb below is what you see. */
    height: 2.25rem;
    /* Let a vertical swipe scroll the page even when it starts on a slider. */
    touch-action: pan-y;
  }
  input[type='range']:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
    border-radius: 0.5rem;
  }

  input[type='range']::-webkit-slider-runnable-track {
    height: 0.5rem;
    border-radius: 0.25rem;
    background: linear-gradient(
      to right,
      var(--accent) 0 var(--pct),
      var(--line) var(--pct) 100%
    );
  }
  input[type='range']::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 1.6rem;
    height: 1.6rem;
    border-radius: 50%;
    background: var(--fg);
    border: 2px solid var(--bg);
    box-shadow: 0 1px 4px rgb(0 0 0 / 0.55);
    /* Centre the thumb on the track: half the difference, negated. */
    margin-top: calc((0.5rem - 1.6rem) / 2);
  }

  input[type='range']::-moz-range-track {
    height: 0.5rem;
    border-radius: 0.25rem;
    background: var(--line);
  }
  input[type='range']::-moz-range-progress {
    height: 0.5rem;
    border-radius: 0.25rem;
    background: var(--accent);
  }
  input[type='range']::-moz-range-thumb {
    width: 1.6rem;
    height: 1.6rem;
    border-radius: 50%;
    background: var(--fg);
    border: 2px solid var(--bg);
  }

  /* Touch: a fingertip is about 9mm across and covers what it is dragging, so
     the thumb grows well past the platform default and the track with it. */
  @media (pointer: coarse) {
    .slider {
      padding: 0.7rem 0;
    }
    .label,
    .value {
      font-size: 1.05rem;
    }
    .hint {
      font-size: 0.8rem;
    }
    input[type='range'] {
      height: 3rem;
      margin-top: 0.45rem;
    }
    input[type='range']::-webkit-slider-runnable-track {
      height: 0.75rem;
      border-radius: 0.375rem;
    }
    input[type='range']::-webkit-slider-thumb {
      width: 2.35rem;
      height: 2.35rem;
      margin-top: calc((0.75rem - 2.35rem) / 2);
    }
    input[type='range']::-moz-range-track,
    input[type='range']::-moz-range-progress {
      height: 0.75rem;
      border-radius: 0.375rem;
    }
    input[type='range']::-moz-range-thumb {
      width: 2.35rem;
      height: 2.35rem;
    }
  }
</style>
