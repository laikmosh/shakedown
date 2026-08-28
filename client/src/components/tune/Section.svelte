<script>
  /**
   * A collapsible group of controls.
   *
   * The voice panels were a single flat scroll — the engine alone stacked eight
   * sliders — which on a phone is three screens with no landmarks. Grouping them
   * gives the page a shape you can navigate instead of hunt through.
   *
   * Collapsed sections still show their current values, so folding one away
   * hides the controls without hiding the state. A summary that goes blank when
   * closed just trades scrolling for opening and closing.
   */
  let { title, summary = '', open = true, children } = $props();

  let expanded = $state(open);
</script>

<section class="section" class:expanded>
  <button class="head" onclick={() => (expanded = !expanded)} aria-expanded={expanded}>
    <span class="title">{title}</span>
    {#if summary}<span class="summary">{summary}</span>{/if}
    <span class="chev" aria-hidden="true">{expanded ? '−' : '+'}</span>
  </button>
  {#if expanded}
    <div class="body">{@render children()}</div>
  {/if}
</section>

<style>
  .section {
    border-top: 1px solid var(--line);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    width: 100%;
    padding: 0.85rem 0.1rem;
    background: none;
    border: 0;
    color: var(--fg);
    text-align: left;
    font-family: inherit;
  }
  .title {
    font-size: 0.7rem;
    letter-spacing: 0.13em;
    text-transform: uppercase;
    color: var(--dim);
    flex: none;
  }
  .expanded .title {
    color: var(--accent);
  }
  .summary {
    flex: 1;
    min-width: 0;
    font-size: 0.8rem;
    color: var(--dim);
    text-align: right;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .expanded .summary {
    opacity: 0;
  }
  .chev {
    flex: none;
    width: 1.4rem;
    text-align: center;
    font-size: 1.1rem;
    color: var(--dim);
    line-height: 1;
  }
  .body {
    padding-bottom: 0.6rem;
  }
</style>
