<script>
  /**
   * The phase control every Sound section carries, defined once so the wording
   * and the range cannot drift between the twelve voices that show it.
   *
   * Degrees rather than radians or fractions because that is how everyone who
   * has ever wired two subwoofers already thinks about it. Steps of 5° — the
   * effect is a slow interference curve, so finer resolution is fiddle with no
   * payoff, and 5 keeps the notable angles (90, 180, 270) reachable exactly.
   */
  import Slider from '../Slider.svelte';

  let { value = $bindable(0) } = $props();
</script>

<Slider
  label="Phase"
  bind:value
  min={0}
  max={355}
  step={5}
  unit="°"
  format={(v) => String(Math.round(v))}
  hint="Where in its cycle the wave starts. Felt only against another voice near the same frequency: in step they reinforce, half a turn apart they thin each other out — hold both and turn until the overlap feels right. On one-shots it also sets how hard the first edge lands (90° starts a sine at its crest)."
/>
