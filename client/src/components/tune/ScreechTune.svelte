<script>
  import Calibrate from './Calibrate.svelte';
  import Knob from '../Knob.svelte';
  import Section from './Section.svelte';
  import VoiceAbout from './VoiceAbout.svelte';
  import Slider from '../Slider.svelte';
  import VoiceHeader from './VoiceHeader.svelte';
  import VoiceScope from './VoiceScope.svelte';
  import PhaseSlider from './PhaseSlider.svelte';
  import WaveSelect from '../WaveSelect.svelte';
  import * as graph from '../../lib/audio/graph.js';
  import { params } from '../../lib/params.svelte.js';
  import { slipState } from '../../lib/session.svelte.js';

  const UNITS = ['auto', 'rad', 'rev'];

  let testOn = $state(false);

  function toggleTest() {
    testOn = !testOn;
    graph.setScreechTest(testOn ? params.test.slip : null, params);
  }

  $effect(() => {
    if (testOn) graph.setScreechTest(params.test.slip, params);
  });
  $effect(() => () => graph.setScreechTest(null, params));

  // Slip is derived from telemetry, so the readout only means anything live.
  let slip = $state(null);
  $effect(() => {
    const timer = setInterval(() => (slip = slipState()), 250);
    return () => clearInterval(timer);
  });

  let audible = $derived(graph.effectAudible('screech', params));
</script>

<VoiceAbout voice="screech" />

<div class="sticky">
  <VoiceScope
    shape={params.screech.wave}
    freq={params.screech.freq}
    level={params.screech.volume}
    attackMs={params.screech.attackMs}
    decayMs={params.screech.decayMs}
    sustain={params.screech.sustain}
    releaseMs={params.screech.releaseMs}
    sustained
    held={() => graph.screechActive() || testOn}
    ago={() => (graph.screechActive() || testOn ? 0 : Infinity)}
  />
  <button class="toggle" class:on={testOn} onclick={toggleTest}>
    {testOn ? 'Stop screech test' : 'Hold screech'}
  </button>
</div>

<VoiceHeader voice="screech" />

{#if testOn && !audible}
  <p class="hint muted-note">Screech is muted — solo or mute is silencing it.</p>
{/if}

<Section
  title="Trigger"
  summary="{Math.round(params.screech.thresholdPct * 100)}%{slip?.calibrated ? '' : ' · calibrating'}"
>
  <p class="hint">
    Driven by how fast the contact patch is sliding — wheel surface speed against
    ground speed — so it rises with a slide instead of switching on. This is the
    <strong>wheelspin</strong> half only: a wheel the car is outrunning belongs
    to the Lockup voice, which is the same measurement with the other sign.
  </p>
  <Slider label="Threshold" bind:value={params.screech.thresholdPct} min={0.05} max={0.6} step={0.01}
    format={(v) => `${Math.round(v * 100)}%`}
    hint="Driven wheels sit near 4% under power, so anything close to that screeches constantly." />
  <Slider label="Full slide" bind:value={params.screech.fullPct} min={0.1} max={2} step={0.05}
    format={(v) => `${Math.round(v * 100)}%`}
    hint="100% means the wheel is turning at twice road speed." />
  <Calibrate voice="screech" />
</Section>

<Section title="Sound" summary="{params.screech.wave} · {params.screech.freq.toFixed(0)} Hz" open={false}>
  <WaveSelect bind:value={params.screech.wave} />
  <PhaseSlider bind:value={params.screech.phaseDeg} />
  <Slider label="Frequency" bind:value={params.screech.freq} min={20} max={80} step={0.5}
    unit=" Hz" format={(v) => v.toFixed(1)} />
  <Slider label="Level" bind:value={params.screech.volume} min={0} max={1} step={0.01} />
</Section>

<Section
  title="Shape"
  summary="{Math.round(params.screech.attackMs)} / {Math.round(params.screech.releaseMs)} ms"
 open={false}>
  <div class="knobs">
    <Knob label="Attack" bind:value={params.screech.attackMs} min={5} max={300} step={5} unit=" ms" fallback={30} />
    <Knob label="Decay" bind:value={params.screech.decayMs} min={10} max={600} step={10} unit=" ms" fallback={120} />
    <Knob label="Sustain" bind:value={params.screech.sustain} min={0} max={1} step={0.01} fallback={0.7} />
    <Knob label="Release" bind:value={params.screech.releaseMs} min={20} max={800} step={10} unit=" ms" fallback={180} />
  </div>
  <p class="hint">
    Sustain is held for as long as the tyres slide, so only attack and release
    set how quickly it arrives and lets go.
  </p>
</Section>

<Section title="Test" summary={testOn ? 'holding' : ''} open={false}>
  <Slider label="Test intensity" bind:value={params.test.slip} min={0} max={1} step={0.01}
    hint="Held while the test is on, so the envelope can be felt without provoking a slide." />

  <div class="effectrow">
    <span>Wheel speed unit</span>
    <div class="btns">
      {#each UNITS as unit}
        <button class:on={params.screech.unit === unit}
                onclick={() => (params.screech.unit = unit)}>{unit}</button>
      {/each}
    </div>
  </div>
  <p class="hint">
    GT7's wheel field is documented as revolutions per second but widely read as
    radians — a factor of 6.28. <strong>auto</strong> settles it from your own data.
    {#if slip}
      {#if slip.calibrated}
        Using <strong>{slip.unit}</strong>.
      {:else}
        Calibrating — {Math.round(slip.progress * 100)}%; drive above 30 km/h off
        the brakes.
      {/if}
    {/if}
  </p>
</Section>
