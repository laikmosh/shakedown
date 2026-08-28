<script>
  /**
   * A knob, for parameters that belong to a set.
   *
   * Envelope stages are read as a group — attack against decay against release —
   * and five full-width sliders stacked vertically neither look like a group nor
   * fit on a phone. Knobs put the whole envelope on one line.
   *
   * The gesture is a vertical drag, not a rotation: rotation asks you to track an
   * arc with a fingertip that is covering it. Dragging sideways while held makes
   * the adjustment finer, which is the only practical way to land a precise value
   * on a touchscreen with no modifier keys.
   */
  let {
    label,
    value = $bindable(),
    min = 0,
    max = 1,
    step = 0.01,
    unit = '',
    fallback = null, // double-tap restores this
    format = (v) => (step < 1 ? v.toFixed(2) : String(Math.round(v))),
  } = $props();

  /** Pixels of vertical travel for the full range, at normal sensitivity. */
  const TRAVEL = 190;
  const R = 26;

  let dragging = $state(false);

  const clamp = (v) => Math.min(max, Math.max(min, v));
  const quantise = (v) => clamp(Math.round(v / step) * step);

  let norm = $derived((value - min) / (max - min));

  // 270 degrees, opening at the bottom — the shape a knob is expected to have.
  const A0 = 135, A1 = 405;
  function polar(r, deg) {
    const a = ((deg - 90) * Math.PI) / 180;
    return [32 + r * Math.cos(a), 32 + r * Math.sin(a)];
  }
  function arc(from, to) {
    const [x0, y0] = polar(R, from);
    const [x1, y1] = polar(R, to);
    return `M${x0} ${y0} A${R} ${R} 0 ${to - from > 180 ? 1 : 0} 1 ${x1} ${y1}`;
  }
  const TRACK = arc(A0, A1);
  let valuePath = $derived(arc(A0, A0 + (A1 - A0) * Math.max(0.0001, norm)));
  let pointer = $derived(polar(R - 9, A0 + (A1 - A0) * norm));

  function grab(event) {
    const startY = event.clientY;
    const startX = event.clientX;
    const startValue = value;
    dragging = true;
    event.currentTarget.setPointerCapture(event.pointerId);

    const move = (e) => {
      const dy = startY - e.clientY;
      // Sideways distance buys precision: 60px out halves the sensitivity.
      const fine = 1 / (1 + Math.abs(e.clientX - startX) / 60);
      value = quantise(startValue + (dy / TRAVEL) * (max - min) * fine);
    };
    const done = (e) => {
      dragging = false;
      const el = event.currentTarget;
      el.releasePointerCapture?.(e.pointerId);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', done);
      el.removeEventListener('pointercancel', done);
    };
    event.currentTarget.addEventListener('pointermove', move);
    event.currentTarget.addEventListener('pointerup', done);
    event.currentTarget.addEventListener('pointercancel', done);
  }

  function keydown(event) {
    const big = (max - min) / 10;
    const map = {
      ArrowUp: step, ArrowRight: step,
      ArrowDown: -step, ArrowLeft: -step,
      PageUp: big, PageDown: -big,
    };
    if (event.key in map) {
      value = quantise(value + map[event.key]);
    } else if (event.key === 'Home') {
      value = min;
    } else if (event.key === 'End') {
      value = max;
    } else {
      return;
    }
    event.preventDefault();
  }

  function reset() {
    if (fallback !== null) value = quantise(fallback);
  }
</script>

<div
  class="knob"
  class:dragging
  role="slider"
  tabindex="0"
  aria-label={label}
  aria-valuemin={min}
  aria-valuemax={max}
  aria-valuenow={value}
  aria-valuetext="{format(value)}{unit}"
  onpointerdown={grab}
  onkeydown={keydown}
  ondblclick={reset}
>
  <svg viewBox="0 0 64 64" aria-hidden="true">
    <path d={TRACK} fill="none" stroke="var(--line)" stroke-width="5" stroke-linecap="round" />
    <path d={valuePath} fill="none" stroke="var(--accent)" stroke-width="5" stroke-linecap="round" />
    <circle cx="32" cy="32" r="18" fill="var(--bg)" stroke="var(--line)" />
    <line x1="32" y1="32" x2={pointer[0]} y2={pointer[1]}
          stroke="var(--fg)" stroke-width="2.5" stroke-linecap="round" />
  </svg>
  <span class="value">{format(value)}{unit}</span>
  <span class="label">{label}</span>
</div>

<style>
  .knob {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.1rem;
    /* The padding is the touch target: the dial alone is too small to grab. */
    padding: 0.4rem 0.2rem 0.5rem;
    border-radius: 0.5rem;
    touch-action: none;
    -webkit-tap-highlight-color: transparent;
    cursor: ns-resize;
    user-select: none;
  }
  .knob.dragging {
    background: var(--panel);
  }
  .knob:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  svg {
    display: block;
    width: 100%;
    max-width: 3.6rem;
    height: auto;
  }
  .value {
    font-size: 0.78rem;
    font-variant-numeric: tabular-nums;
    color: var(--accent);
    line-height: 1.2;
  }
  .label {
    font-size: 0.62rem;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--dim);
    text-align: center;
    line-height: 1.2;
  }

  @media (pointer: coarse) {
    .knob { padding: 0.5rem 0.2rem 0.6rem; }
    svg { max-width: 4rem; }
    .value { font-size: 0.85rem; }
  }
</style>
