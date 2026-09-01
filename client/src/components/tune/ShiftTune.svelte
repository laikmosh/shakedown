<script>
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

  let testAt = $state(0);
  const ago = () =>
    Math.min(eventState().shiftAgoMs, testAt ? performance.now() - testAt : Infinity);

  let audible = $derived(graph.effectAudible('shift', params));
  let same = $derived(
    params.shift.downLevel === 1 && params.shift.downFreqOffset === 0
  );

  function fire(kind) {
    testAt = performance.now();
    graph.fireTest(kind, params);
  }
</script>

<VoiceAbout voice="shift" />

<div class="sticky">
  <VoiceScope
    shape={params.shift.wave}
    freq={params.shift.freq}
    level={params.shift.volume}
    attackMs={3}
    decayMs={params.shift.decayMs}
    sustain={0}
    releaseMs={0}
    {ago}
  />
  <div class="tests">
    <TestButton
      label="Test upshift"
      decayMs={params.shift.decayMs}
      silenced={!audible}
      onfire={() => fire('shift')}
    />
    <TestButton
      label="Test downshift"
      decayMs={params.shift.decayMs}
      silenced={!audible}
      onfire={() => fire('shift-down')}
    />
  </div>
</div>

<VoiceHeader voice="shift" />

<Section title="Sound" summary="{params.shift.wave} · {params.shift.freq.toFixed(0)} Hz">
  <WaveSelect bind:value={params.shift.wave} />
  <PhaseSlider bind:value={params.shift.phaseDeg} />
  <Slider label="Frequency" bind:value={params.shift.freq} min={20} max={80} step={0.5}
    unit=" Hz" format={(v) => v.toFixed(1)} />
  <Slider label="Level" bind:value={params.shift.volume} min={0} max={1} step={0.01} />
</Section>

<Section title="Shape" summary="{Math.round(params.shift.decayMs)} ms" open={false}>
  <div class="knobs">
    <Knob label="Decay" bind:value={params.shift.decayMs} min={20} max={300} step={5} unit=" ms" fallback={90} />
  </div>
  <p class="hint">
    One clean punch, no noise and no filter. Short is a punch; long turns into a
    wobble — the scope shows the difference as cycles.
  </p>
</Section>

<Section
  title="Downshift"
  summary={same ? 'same as up' : `${Math.round(params.shift.downLevel * 100)}% · ${params.shift.downFreqOffset > 0 ? '+' : ''}${params.shift.downFreqOffset} Hz`}
  open={false}
>
  <p class="hint">
    A downshift is the same engagement arriving softer and lower — the blip
    absorbs part of it, and the shock loads the drivetrain the other way. These
    two are relative to the settings above, so tuning the thump tunes both.
  </p>
  <Slider label="Downshift level" bind:value={params.shift.downLevel} min={0} max={1} step={0.01}
    format={(v) => `${Math.round(v * 100)}%`}
    hint="As a fraction of the upshift thump." />
  <Slider label="Downshift pitch" bind:value={params.shift.downFreqOffset} min={-20} max={20} step={1}
    unit=" Hz" format={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`}
    hint="Offset from the frequency above. Set this to 0 and the level to 100% and the two directions become identical again." />
  {#if same}
    <p class="hint">
      Set to identical, so every gear change feels the same — which is how this
      behaved before the directions were told apart.
    </p>
  {/if}
</Section>

<Section title="Trigger" summary="every gear change" open={false}>
  <p class="hint">
    Nothing to calibrate here: a gear change is exact, so this fires on every one
    the telemetry reports. Neutral is silent; reverse thumps like any other
    engagement, and counts as a downshift because the gear number falls.
  </p>
</Section>

<style>
  .tests {
    display: flex;
    gap: 0.4rem;
  }
  .tests :global(> *) {
    flex: 1;
    min-width: 0;
  }
</style>
