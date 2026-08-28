<script>
  /**
   * The state controls for one voice, at the top of its own panel.
   *
   * These used to live in two shared tables — every effect's mute in one, every
   * effect's priority in another — which meant tuning one sound required
   * scrolling to a different section to solo it. They belong to the voice.
   */
  import Channel from './Channel.svelte';
  import * as graph from '../../lib/audio/graph.js';
  import { params } from '../../lib/params.svelte.js';

  let { voice, priority = true } = $props();

  let p = $derived(params[voice]);
  let audible = $derived(graph.effectAudible(voice, params));
  let anySolo = $derived(graph.EFFECTS.some((k) => params[k].solo));
</script>

<div class="state">
  <button class:off={!p.enabled} onclick={() => (p.enabled = !p.enabled)}>
    {p.enabled ? 'On' : 'Muted'}
  </button>
  <button class:on={p.solo} onclick={() => (p.solo = !p.solo)}>Solo</button>
  {#if priority}
    <button class:on={p.priority} onclick={() => (p.priority = !p.priority)}>
      Priority
    </button>
  {/if}
</div>

<Channel bind:value={p.channel} />

{#if !audible}
  <p class="hint muted-note">
    {p.enabled
      ? 'Another voice is soloed, so this one is silent right now.'
      : 'Muted — tests will fire but you will not feel them.'}
  </p>
{:else if anySolo && p.solo}
  <p class="hint">Soloed: the other voices are silent while you tune this one.</p>
{/if}

<style>
  .state {
    display: flex;
    gap: 0.4rem;
    margin-bottom: 0.5rem;
  }
  .state button {
    flex: 1;
  }
</style>
