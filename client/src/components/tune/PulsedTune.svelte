<script>
  /**
   * The panel for a voice that chops rather than holds — the rev limiter and the
   * driver aids.
   *
   * These have no envelope to tune: the character is entirely the pulse rate,
   * which is why the scope here draws the chop instead of an ADSR. What they do
   * have, and the other voices do not, is a question about where the signal
   * comes from at all, so `source` is the first control rather than a footnote.
   */
  import Section from './Section.svelte';
  import VoiceAbout from './VoiceAbout.svelte';
  import Slider from '../Slider.svelte';
  import VoiceHeader from './VoiceHeader.svelte';
  import PhaseSlider from './PhaseSlider.svelte';
  import WaveSelect from '../WaveSelect.svelte';
  import * as graph from '../../lib/audio/graph.js';
  import { params } from '../../lib/params.svelte.js';

  let { voice, sources, sourceHint, live = null, children = null } = $props();

  let p = $derived(params[voice]);
  let testOn = $state(false);

  function toggleTest() {
    testOn = !testOn;
    graph.setVoiceTest(voice, testOn ? 1 : null, params);
  }

  $effect(() => () => graph.setVoiceTest(voice, null, params));

  let reading = $state(null);
  $effect(() => {
    if (!live) return;
    const timer = setInterval(() => (reading = live()), 250);
    return () => clearInterval(timer);
  });

  let audible = $derived(graph.effectAudible(voice, params));
</script>

<VoiceAbout {voice} />

<div class="sticky">
  <div class="pulseview" class:live={graph.voiceHeld(voice) || testOn}>
    <span>{p.rateHz.toFixed(0)} pulses / sec</span>
    <span class="bars" aria-hidden="true">
      {#each Array.from({ length: 9 }) as _, i}<i style="animation-delay: {i * 0.06}s"></i>{/each}
    </span>
  </div>
  <button class="toggle" class:on={testOn} onclick={toggleTest}>
    {testOn ? 'Stop test' : 'Hold pulse'}
  </button>
</div>

<VoiceHeader {voice} />

{#if testOn && !audible}
  <p class="hint muted-note">This voice is muted — solo or mute is silencing it.</p>
{/if}

<Section title="Trigger" summary={sources.find((s) => s.key === p.source)?.name ?? p.source}>
  <p class="hint">{sourceHint}</p>
  <div class="effectrow">
    <span>Source</span>
    <div class="btns">
      {#each sources as source}
        <button class:on={p.source === source.key} onclick={() => (p.source = source.key)}>
          {source.name}
        </button>
      {/each}
    </div>
  </div>
  <p class="hint">{sources.find((s) => s.key === p.source)?.hint ?? ''}</p>
  {#if reading}<p class="hint live">Right now: <strong>{reading}</strong></p>{/if}
  {#if children}{@render children()}{/if}
</Section>

<Section title="Sound" summary="{p.rateHz.toFixed(0)} Hz · {p.freq.toFixed(0)} Hz" open={false}>
  <Slider label="Pulse rate" bind:value={p.rateHz} min={4} max={30} step={1}
    unit=" /s" format={(v) => String(Math.round(v))}
    hint="Slow reads as a judder, fast as a buzz. This is the whole character of the effect." />
  <WaveSelect bind:value={p.wave} />
  <PhaseSlider bind:value={p.phaseDeg} />
  <Slider label="Frequency" bind:value={p.freq} min={20} max={80} step={0.5}
    unit=" Hz" format={(v) => v.toFixed(1)} />
  <Slider label="Level" bind:value={p.volume} min={0} max={1} step={0.01} />
</Section>

<style>
  .pulseview {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.7rem 0.8rem;
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 0.6rem;
    font-size: 0.78rem;
    color: var(--dim);
  }
  .pulseview.live {
    border-color: var(--accent);
    color: var(--fg);
  }
  .bars {
    display: flex;
    align-items: center;
    gap: 0.2rem;
    height: 1.6rem;
  }
  .bars i {
    display: block;
    width: 0.28rem;
    height: 100%;
    border-radius: 0.14rem;
    background: var(--line);
  }
  .pulseview.live .bars i {
    background: var(--accent);
    animation: chop 0.42s steps(2, end) infinite;
  }
  @keyframes chop {
    0%,
    49% {
      opacity: 1;
      transform: scaleY(1);
    }
    50%,
    100% {
      opacity: 0.25;
      transform: scaleY(0.35);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .pulseview.live .bars i {
      animation: none;
    }
  }
  .live strong {
    color: var(--accent);
  }
</style>
