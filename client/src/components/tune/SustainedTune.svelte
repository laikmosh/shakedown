<script>
  /**
   * The panel for any voice that tracks a condition rather than an event.
   *
   * Road texture, lockup and braking load differ only in what feeds them and in
   * the units on two sliders. Giving each its own component would mean three
   * copies of the same scope, the same ADSR knobs and the same hold test, which
   * is exactly how the three drift apart. The screech keeps a bespoke panel
   * because it carries the wheel-speed unit detection, which belongs to nothing
   * else.
   */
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

  /**
   * @param voice        the params group
   * @param trigger      {label, hint, from, to, min, max, step, format} — the two
   *                     ends of the range that maps the signal to intensity
   * @param live         () => string, the number the effect is acting on
   * @param calibrate    whether this voice has a calibration flow
   * @param priority     whether it can pull the others down
   * @param testLabel    wording for the hold button
   */
  let {
    voice,
    trigger,
    live = null,
    calibrate = false,
    priority = true,
    testLabel = 'Hold',
    children = null,
  } = $props();

  let p = $derived(params[voice]);
  let testOn = $state(false);

  function toggleTest() {
    testOn = !testOn;
    graph.setVoiceTest(voice, testOn ? 1 : null, params);
  }

  // The test must not outlive the panel, or a voice is left held on another tab.
  $effect(() => () => graph.setVoiceTest(voice, null, params));

  let reading = $state(null);
  $effect(() => {
    if (!live) return;
    const timer = setInterval(() => (reading = live()), 250);
    return () => clearInterval(timer);
  });

  let audible = $derived(graph.effectAudible(voice, params));
  let fmt = $derived(trigger.format ?? ((v) => String(v)));
</script>

<VoiceAbout {voice} />

<div class="sticky">
  <VoiceScope
    shape={p.wave}
    freq={p.freq}
    level={p.volume}
    attackMs={p.attackMs}
    decayMs={p.decayMs}
    sustain={p.sustain}
    releaseMs={p.releaseMs}
    sustained
    held={() => graph.voiceHeld(voice) || testOn}
    ago={() => (graph.voiceHeld(voice) || testOn ? 0 : Infinity)}
  />
  <button class="toggle" class:on={testOn} onclick={toggleTest}>
    {testOn ? `Stop ${testLabel.toLowerCase()}` : testLabel}
  </button>
</div>

<VoiceHeader {voice} {priority} />

{#if testOn && !audible}
  <p class="hint muted-note">This voice is muted — solo or mute is silencing it.</p>
{/if}

<Section title="Trigger" summary={fmt(p[trigger.from])}>
  <p class="hint">{trigger.hint}</p>
  {#if reading}<p class="hint live">Right now: <strong>{reading}</strong></p>{/if}
  <Slider
    label={trigger.fromLabel ?? 'Threshold'}
    bind:value={p[trigger.from]}
    min={trigger.min}
    max={trigger.max}
    step={trigger.step}
    format={fmt}
    hint={trigger.fromHint}
  />
  <Slider
    label={trigger.toLabel ?? 'Full strength'}
    bind:value={p[trigger.to]}
    min={trigger.min}
    max={trigger.max}
    step={trigger.step}
    format={fmt}
    hint={trigger.toHint}
  />
  {#if calibrate}<Calibrate {voice} />{/if}
</Section>

<Section title="Sound" summary="{p.wave} · {p.freq.toFixed(0)} Hz" open={false}>
  <WaveSelect bind:value={p.wave} />
  <PhaseSlider bind:value={p.phaseDeg} />
  <Slider label="Frequency" bind:value={p.freq} min={20} max={80} step={0.5}
    unit=" Hz" format={(v) => v.toFixed(1)} />
  <Slider label="Level" bind:value={p.volume} min={0} max={1} step={0.01} />
</Section>

<Section
  title="Shape"
  summary="{Math.round(p.attackMs)} / {Math.round(p.releaseMs)} ms"
  open={false}
>
  <div class="knobs">
    <Knob label="Attack" bind:value={p.attackMs} min={5} max={300} step={5} unit=" ms" fallback={25} />
    <Knob label="Decay" bind:value={p.decayMs} min={10} max={600} step={10} unit=" ms" fallback={90} />
    <Knob label="Sustain" bind:value={p.sustain} min={0} max={1} step={0.01} fallback={0.9} />
    <Knob label="Release" bind:value={p.releaseMs} min={20} max={800} step={10} unit=" ms" fallback={160} />
  </div>
  <p class="hint">
    Sustain is held for as long as the condition lasts, so only attack and
    release set how quickly it arrives and lets go.
  </p>
</Section>

{#if children}{@render children()}{/if}

<style>
  .live {
    color: var(--fg);
  }
  .live strong {
    color: var(--accent);
    font-variant-numeric: tabular-nums;
  }
</style>
