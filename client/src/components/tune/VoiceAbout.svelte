<script>
  /**
   * What this voice is, at the top of its panel.
   *
   * The identity and the feel are always visible, because they are two short
   * lines and they are what tells you whether you are on the right tab at all.
   * The control-by-control detail is folded away: it is reference material you
   * read once per voice, and leaving it open would push the scope and the test
   * button — the things you actually tune against — off the screen.
   *
   * `needs` is shown as a warning rather than a note when the voice genuinely
   * cannot work with the packet format currently arriving, so "switched on and
   * silent" is never left looking like a fault.
   */
  import Section from './Section.svelte';
  import { GUIDE, SHARED } from '../../lib/guide.js';
  import { voiceSupported, VOICES } from '../../lib/voices.js';
  import { derivedState } from '../../lib/session.svelte.js';

  let { voice } = $props();

  const guide = GUIDE[voice];
  const name = VOICES.find((v) => v.key === voice)?.name ?? voice;

  let format = $state('A');
  $effect(() => {
    const timer = setInterval(() => (format = derivedState().format), 500);
    return () => clearInterval(timer);
  });

  let unsupported = $derived(
    !voiceSupported(VOICES.find((v) => v.key === voice) ?? {}, format)
  );
</script>

{#if guide}
  <div class="about">
    <p class="what">{guide.what}</p>
    <p class="feel"><b>Feels like</b> {guide.feel}</p>

    {#if unsupported}
      <p class="hint muted-note">
        Your console is sending packet {format}, which carries no steering angle —
        so this voice cannot work and is staying silent rather than firing on
        zeros. It needs GT7 1.42 or newer.
      </p>
    {/if}

    <Section title="What this does" summary="triggers and controls" open={false}>
      <p class="hint"><b>Triggers</b> — {guide.when}</p>
      {#if guide.needs}
        <p class="hint"><b>Needs</b> — {guide.needs}</p>
      {/if}

      <h4>Controls</h4>
      <dl>
        {#each guide.controls as [label, text]}
          <div><dt>{label}</dt><dd>{text}</dd></div>
        {/each}
      </dl>

      <h4>On every voice</h4>
      <dl class="shared">
        {#each SHARED as [label, text]}
          <div><dt>{label}</dt><dd>{text}</dd></div>
        {/each}
      </dl>
    </Section>
  </div>
{/if}

<style>
  .about {
    margin-bottom: 0.4rem;
  }
  .what {
    margin: 0 0 0.35rem;
    font-size: 0.92rem;
    line-height: 1.45;
    color: var(--fg);
  }
  .feel {
    margin: 0 0 0.2rem;
    font-size: 0.84rem;
    line-height: 1.45;
    color: var(--dim);
  }
  .feel b,
  .hint b {
    color: var(--accent);
    font-weight: 500;
  }
  h4 {
    margin: 0.7rem 0 0.3rem;
    font-size: 0.64rem;
    letter-spacing: 0.13em;
    text-transform: uppercase;
    color: var(--dim);
    font-weight: 500;
  }
  dl {
    margin: 0;
    display: grid;
    gap: 0.5rem;
  }
  dl.shared {
    opacity: 0.8;
  }
  dt {
    font-size: 0.8rem;
    color: var(--fg);
  }
  dd {
    margin: 0.1rem 0 0;
    font-size: 0.8rem;
    line-height: 1.45;
    color: var(--dim);
  }
</style>
