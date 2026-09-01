<script>
  import Calibrate from './Calibrate.svelte';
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
  import { eventState } from '../../lib/session.svelte.js';

  // A test press and a real kerb are the same event to the scope.
  let testAt = $state(0);
  const ago = () =>
    Math.min(eventState().impactAgoMs, testAt ? performance.now() - testAt : Infinity);

  let audible = $derived(graph.effectAudible('impact', params));
  let total = $derived(
    params.impact.attackMs + params.impact.decayMs + params.impact.holdMs + params.impact.releaseMs
  );
</script>

<VoiceAbout voice="impact" />

<div class="sticky">
  <VoiceScope
    shape={params.impact.wave}
    freq={params.impact.freq}
    level={params.impact.volume}
    attackMs={params.impact.attackMs}
    decayMs={params.impact.decayMs}
    sustain={params.impact.sustain}
    holdMs={params.impact.holdMs}
    releaseMs={params.impact.releaseMs}
    {ago}
  />
  <TestButton
    label="Test kerb hit"
    decayMs={total}
    silenced={!audible}
    onfire={() => { testAt = performance.now(); graph.fireTest('impact', params); }}
  />
</div>

<VoiceHeader voice="impact" />

<Section title="Trigger" summary="{params.impact.thresholdMm.toFixed(1)} mm">
  <Slider label="Sensitivity" bind:value={params.impact.thresholdMm} min={0.2} max={20} step={0.1}
    unit=" mm" format={(v) => v.toFixed(1)}
    hint="Suspension travel in one packet that counts as a strike. The Data tab shows what kerbs really read." />
  <Calibrate voice="impact" />
</Section>

<Section title="Crashes" summary="{params.impact.crashG.toFixed(1)} g">
  <p class="hint">
    Walls and other cars barely move the suspension — a crash is caught from the
    accelerometer instead: a sudden one-frame jump in g, in any direction, that
    no amount of braking or cornering can produce. The Data tab shows the live
    jolt so this can be set from a real shunt.
  </p>
  <Slider label="Crash trigger" bind:value={params.impact.crashG} min={0.5} max={6} step={0.1}
    unit=" g" format={(v) => v.toFixed(1)}
    hint="Jolt that counts as contact. Grip builds in tenths of a g per frame, so 2 g is already nothing but crashes." />
  <Slider label="Full strength at" bind:value={params.impact.crashFullG} min={2} max={15} step={0.5}
    unit=" g" format={(v) => v.toFixed(1)}
    hint="Jolt that lands the hit at full level. Every detected crash starts from a solid knock and scales up to here." />
</Section>

<Section title="Sound" summary="{params.impact.wave} · {params.impact.freq.toFixed(0)} Hz" open={false}>
  <WaveSelect bind:value={params.impact.wave} />
  <PhaseSlider bind:value={params.impact.phaseDeg} />
  <Slider label="Frequency" bind:value={params.impact.freq} min={20} max={80} step={0.5}
    unit=" Hz" format={(v) => v.toFixed(1)}
    hint="Sit it on the shaker's resonance to be felt; a few Hz off the engine tells kerbs apart by pitch." />
  <Slider label="Level" bind:value={params.impact.volume} min={0} max={1} step={0.01} />
</Section>

<Section title="Shape" summary="{Math.round(total)} ms" open={false}>
  <div class="knobs">
    <Knob label="Attack" bind:value={params.impact.attackMs} min={1} max={60} step={1} unit=" ms" fallback={4} />
    <Knob label="Decay" bind:value={params.impact.decayMs} min={10} max={400} step={5} unit=" ms" fallback={60} />
    <Knob label="Sustain" bind:value={params.impact.sustain} min={0} max={1} step={0.01} fallback={0.25} />
    <Knob label="Hold" bind:value={params.impact.holdMs} min={0} max={400} step={5} unit=" ms" fallback={30} />
    <Knob label="Release" bind:value={params.impact.releaseMs} min={10} max={600} step={10} unit=" ms" fallback={90} />
  </div>
  <p class="hint">
    Drag up or down; slide sideways for finer steps, double-tap to reset one.
  </p>
</Section>
