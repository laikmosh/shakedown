<script>
  import Calibrate from './Calibrate.svelte';
  import EngineScope from './EngineScope.svelte';
  import Section from './Section.svelte';
  import VoiceAbout from './VoiceAbout.svelte';
  import Slider from '../Slider.svelte';
  import VoiceHeader from './VoiceHeader.svelte';
  import PhaseSlider from './PhaseSlider.svelte';
  import WaveSelect from '../WaveSelect.svelte';
  import * as graph from '../../lib/audio/graph.js';
  import { activeBand, bandPosition } from '../../lib/audio/engineEffect.js';
  import { params } from '../../lib/params.svelte.js';
  import { conn } from '../../lib/ws.svelte.js';

  let testOn = $state(false);

  function toggleTest() {
    testOn = !testOn;
    graph.setEngineTest(testOn ? params.test.rpm : null, params);
  }

  // Keep the held level following the RPM slider while the test runs.
  $effect(() => {
    if (testOn) graph.setEngineTest(params.test.rpm, params);
  });

  // The hand test must never outlive this screen.
  $effect(() => () => graph.setEngineTest(null, params));

  let revLimit = $state(graph.TEST_RPM_MAX);
  $effect(() => {
    const timer = setInterval(() => (revLimit = graph.testRpmMax()), 1000);
    return () => clearInterval(timer);
  });

  const revBandHint = (pct) => `${Math.round(pct * revLimit)} rpm in this car`;

  // The band actually in force, in rpm. Guessing at percentages is what made
  // this so hard to get right by feel.
  let band = $derived.by(() => {
    const packet = conn.display;
    if (!packet?.rpm_max) return null;
    const { floorPct, ceilPct } = activeBand(packet, params);
    return {
      from: Math.round(floorPct * packet.rpm_max),
      to: Math.round(ceilPct * packet.rpm_max),
      auto: params.engine.autoBand && Boolean(packet.rpm_min),
      position: bandPosition(packet.rpm, packet.rpm_max, floorPct, ceilPct),
    };
  });
</script>

<VoiceAbout voice="engine" />

<div class="sticky">
  <EngineScope />
  <button class="toggle" class:on={testOn} onclick={toggleTest}>
    {testOn ? 'Stop engine test' : 'Hold engine at RPM'}
  </button>
  <!-- The RPM comes with the button. Holding the engine without being able to
       say where is most of a test you cannot use: the whole point is feeling
       the curve move across the range. -->
  <Slider label="Test RPM" bind:value={params.test.rpm} min={0} max={revLimit} step={50}
    unit=" rpm" format={(v) => String(Math.round(v))} />
</div>

<VoiceHeader voice="engine" priority={false} />

<Section
  title="Sound"
  summary="{params.engine.wave} · {params.engine.freqMin.toFixed(0)}–{params.engine.freqMax.toFixed(0)} Hz"
>
  <WaveSelect bind:value={params.engine.wave} />
  <PhaseSlider bind:value={params.engine.phaseDeg} />
  <Slider label="Frequency at idle" bind:value={params.engine.freqMin} min={20} max={80} step={0.5}
    unit=" Hz" format={(v) => v.toFixed(1)} />
  <Slider label="Frequency at limit" bind:value={params.engine.freqMax} min={20} max={80} step={0.5}
    unit=" Hz" format={(v) => v.toFixed(1)}
    hint="Set both the same to park it on the shaker's resonance instead." />
  <Slider label="Level" bind:value={params.engine.volume} min={0} max={1} step={0.01} />
</Section>

<Section
  title="Response"
  summary={band ? `${band.from}–${band.to} rpm` : params.engine.autoBand ? 'auto band' : 'manual'}
 open={false}>
  <div class="effectrow">
    <span>Rev band</span>
    <button class:on={params.engine.autoBand}
            onclick={() => (params.engine.autoBand = !params.engine.autoBand)}>
      {params.engine.autoBand ? 'auto' : 'manual'}
    </button>
  </div>
  {#if !params.engine.autoBand}
    <Slider label="Band starts at" bind:value={params.engine.rpmFloorPct} min={0} max={0.9} step={0.01}
      format={(v) => `${Math.round(v * 100)}%`} hint={revBandHint(params.engine.rpmFloorPct)} />
    <Slider label="Band ends at" bind:value={params.engine.rpmCeilPct} min={0.2} max={1} step={0.01}
      format={(v) => `${Math.round(v * 100)}%`} hint={revBandHint(params.engine.rpmCeilPct)} />
  {/if}
  <p class="hint">
    The slice of the rev range mapped to full output. <strong>auto</strong> follows
    each car's shift-light point.
    {#if band}
      Now <strong>{band.from}–{band.to} rpm</strong>, sitting at
      {Math.round(band.position * 100)}%.
    {/if}
  </p>

  <Slider label="Idle level" bind:value={params.engine.floor} min={0} max={0.9} step={0.01}
    hint="Lower widens the gap between idle and the limit." />
  <Slider label="Curve" bind:value={params.engine.exp} min={0.5} max={3} step={0.05}
    format={(v) => v.toFixed(2)}
    hint="Above 1 holds back the middle so the top does the talking." />
</Section>

<Section title="Calibration" open={false}>
  <p class="hint">
    No priority for the engine by design: it sounds continuously, so prioritising
    it would simply mute everything else — that is what solo is for.
  </p>
  <Calibrate voice="engine" />
</Section>
