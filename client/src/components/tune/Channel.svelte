<script>
  /**
   * Which output channel a voice is sent to.
   *
   * `both` is full level to each side, not the -3dB a stereo panner's
   * equal-power law would give — see the routing note in lib/audio/graph.js.
   * With one transducer wired to one side, `both` is what makes everything
   * audible on it, which is why it is the default for every voice.
   */
  import { CHANNELS } from '../../lib/params.svelte.js';

  let { value = $bindable('both'), label = 'Channel' } = $props();

  const LABEL = { both: 'Both', left: 'Left', right: 'Right' };
</script>

<div class="effectrow">
  <span>{label}</span>
  <div class="btns">
    {#each CHANNELS as channel}
      <button class:on={value === channel} onclick={() => (value = channel)}>
        {LABEL[channel]}
      </button>
    {/each}
  </div>
</div>

<style>
  span {
    font-size: 0.85rem;
    color: var(--dim);
  }
  .btns button {
    padding: 0.5rem 0.7rem;
    font-size: 0.82rem;
  }
</style>
