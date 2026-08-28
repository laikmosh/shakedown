<script>
  /**
   * A manual trigger for a one-shot effect. The flash mirrors the effect's own
   * envelope — snap on, then fade over exactly the decay being tuned — so a
   * punch and a wobble look as different as they feel.
   */
  let { label, decayMs = 90, onfire, silenced = false } = $props();

  /** Hold long enough to register as a flash; below ~30ms the eye misses it. */
  const FLASH_HOLD_MS = 30;

  let hit = $state(false);
  let timer;

  function fire() {
    onfire();
    hit = true;
    clearTimeout(timer);
    timer = setTimeout(() => (hit = false), FLASH_HOLD_MS);
  }

  $effect(() => () => clearTimeout(timer));
</script>

<button class="test" class:hit style="--decay:{decayMs}ms" onclick={fire}>
  {label}
</button>
{#if silenced}
  <p class="note">Firing, but muted — solo or mute is silencing this effect.</p>
{/if}

<style>
  .test {
    width: 100%;
    margin: 0.35rem 0 0.5rem;
    padding: 0.85rem;
    font-size: 0.9rem;
    border: 1px solid var(--line);
    border-radius: 0.55rem;
    background: transparent;
    color: var(--fg);
    transition:
      background-color var(--decay) ease-out,
      color var(--decay) ease-out,
      border-color var(--decay) ease-out;
  }
  .test.hit {
    background: var(--accent);
    color: #06131a;
    border-color: transparent;
    transition-duration: 20ms;
  }
  @media (prefers-reduced-motion: reduce) {
    .test,
    .test.hit {
      transition-duration: 80ms;
    }
  }
  .note {
    color: var(--warn);
    font-size: 0.8rem;
    margin: 0 0 0.4rem;
  }
</style>
