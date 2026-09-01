<script>
  /**
   * The turbo dump: boost built under load, released when the throttle shuts.
   *
   * The only voice whose threshold is in units nobody can name. GT7's boost
   * field is read by different tools as absolute bar and as bar over
   * atmospheric, and gt-telem does not settle it — so the detector measures a
   * RISE above whatever this car reports off-throttle, which is unit-agnostic,
   * and this panel puts the live number next to the slider so the threshold is
   * set against something actually observed rather than assumed.
   */
  import Knob from '../Knob.svelte';
  import Section from './Section.svelte';
  import VoiceAbout from './VoiceAbout.svelte';
  import Slider from '../Slider.svelte';
  import TestButton from '../TestButton.svelte';
  import VoiceHeader from './VoiceHeader.svelte';
  import VoiceScope from './VoiceScope.svelte';
  import PhaseSlider from './PhaseSlider.svelte';
  import WaveSelect from '../WaveSelect.svelte';
  import * as graph from '../../lib/audio/graph.js';
  import { params } from '../../lib/params.svelte.js';
  import { derivedState, eventState } from '../../lib/session.svelte.js';

  let testAt = $state(0);
  const ago = () =>
    Math.min(eventState().boostAgoMs, testAt ? performance.now() - testAt : Infinity);

  let audible = $derived(graph.effectAudible('boost', params));

  let live = $state(null);
  $effect(() => {
    const timer = setInterval(() => (live = derivedState()), 250);
    return () => clearInterval(timer);
  });
</script>

<VoiceAbout voice="boost" />

<div class="sticky">
  <VoiceScope
    shape={params.boost.wave}
    freq={params.boost.freq}
    level={params.boost.volume}
    attackMs={3}
    decayMs={params.boost.decayMs}
    sustain={0}
    releaseMs={0}
    {ago}
  />
  <TestButton
    label="Test dump"
    decayMs={params.boost.decayMs}
    silenced={!audible}
    onfire={() => { testAt = performance.now(); graph.fireTest('boost', params); }}
  />
</div>

<VoiceHeader voice="boost" />

<Section title="Trigger" summary={params.boost.dropThreshold.toFixed(2)}>
  <p class="hint">
    Fires when the throttle closes with boost standing. What is measured is the
    rise above this car's own off-throttle reading, so the scale below is
    whatever units GT7 happens to report — set it from the live figures rather
    than from a number that sounds right.
  </p>
  {#if live}
    <p class="hint live">
      {#if live.turbo}
        Off-throttle floor <strong>{live.boostFloor.toFixed(2)}</strong> ·
        last dump measured <strong>{live.lastBoostDump.toFixed(2)}</strong>
      {:else}
        This car reports no turbo, so nothing will fire. Drive a turbocharged car
        to set this up.
      {/if}
    </p>
  {/if}
  <Slider label="Dump size" bind:value={params.boost.dropThreshold} min={0.05} max={3} step={0.05}
    format={(v) => v.toFixed(2)}
    hint="Lift off in a turbo car, read the measured dump above, then set this just under it." />
</Section>

<Section title="Sound" summary="{params.boost.wave} · {params.boost.freq.toFixed(0)} Hz" open={false}>
  <WaveSelect bind:value={params.boost.wave} />
  <PhaseSlider bind:value={params.boost.phaseDeg} />
  <Slider label="Frequency" bind:value={params.boost.freq} min={20} max={80} step={0.5}
    unit=" Hz" format={(v) => v.toFixed(1)} />
  <Slider label="Level" bind:value={params.boost.volume} min={0} max={1} step={0.01} />
</Section>

<Section title="Shape" summary="{Math.round(params.boost.decayMs)} ms" open={false}>
  <div class="knobs">
    <Knob label="Decay" bind:value={params.boost.decayMs} min={40} max={400} step={10} unit=" ms" fallback={140} />
  </div>
  <p class="hint">
    Longer than a gear thump on purpose: a wastegate is a sigh, not a punch.
  </p>
</Section>

<style>
  .live {
    color: var(--fg);
  }
  .live strong {
    color: var(--accent);
    font-variant-numeric: tabular-nums;
  }
</style>
