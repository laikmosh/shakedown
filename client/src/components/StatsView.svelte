<script>
  import * as graph from '../lib/audio/graph.js';
  import * as stats from '../lib/stats.svelte.js';
  import { conn } from '../lib/ws.svelte.js';

  /** Acceptance target: P99 inter-arrival under 50ms across a 20-minute session. */
  const P99_TARGET_MS = 50;

  let snap = $state(stats.snapshot());
  let latency = $state(0);

  $effect(() => {
    // Percentiles sort the whole sample set, so poll rather than recompute per packet.
    const timer = setInterval(() => {
      snap = stats.snapshot();
      latency = graph.outputLatencyMs();
    }, 1000);
    return () => clearInterval(timer);
  });

  const ms = (v) => `${v.toFixed(1)} ms`;
  let mins = $derived(Math.floor(snap.elapsed / 60));
  let secs = $derived(Math.floor(snap.elapsed % 60));
  let pass = $derived(snap.samples > 100 && snap.p99 < P99_TARGET_MS);
</script>

<div class="stats">
  <section class="panel">
    <h2>Arrival timing</h2>
    <dl>
      <div><dt>Session</dt><dd>{mins}m {secs}s</dd></div>
      <div><dt>Messages</dt><dd>{snap.count}</dd></div>
      <div><dt>Rate</dt><dd>{snap.rate.toFixed(1)} /s</dd></div>
      <div><dt>Dropped (seq gaps)</dt><dd>{snap.dropped}</dd></div>
      <div><dt>P50</dt><dd>{ms(snap.p50)}</dd></div>
      <div><dt>P95</dt><dd>{ms(snap.p95)}</dd></div>
      <div class:bad={snap.samples > 100 && !pass}><dt>P99</dt><dd>{ms(snap.p99)}</dd></div>
      <div><dt>Max gap</dt><dd>{ms(snap.max)}</dd></div>
    </dl>
    <p class="verdict" class:ok={pass}>
      {#if snap.samples <= 100}
        Collecting samples…
      {:else if pass}
        P99 under {P99_TARGET_MS} ms — meets the target.
      {:else}
        P99 over {P99_TARGET_MS} ms — check WiFi band and interference.
      {/if}
    </p>
  </section>

  <section class="panel">
    <h2>Output path</h2>
    <dl>
      <div><dt>Connection</dt><dd>{conn.status}</dd></div>
      <div><dt>Reconnect attempts</dt><dd>{conn.attempt}</dd></div>
      <div><dt>Audio output latency</dt><dd>{latency ? `${latency} ms` : 'n/a'}</dd></div>
      <div><dt>Sample rate</dt><dd>{graph.context()?.sampleRate ?? '—'} Hz</dd></div>
    </dl>
    <p class="hint">
      End-to-end is roughly WiFi transit plus output latency; the budget is under
      40 ms from packet receipt to transducer motion.
    </p>
  </section>

  <button onclick={() => stats.reset()}>Reset counters</button>
</div>

<style>
  .stats {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    padding-bottom: 2rem;
  }
  .panel {
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 0.85rem;
    padding: 0.9rem 1rem;
  }
  h2 {
    margin: 0 0 0.5rem;
    font-size: 1rem;
  }
  dl {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }
  dl > div {
    display: flex;
    justify-content: space-between;
    font-size: 0.9rem;
  }
  dt {
    color: var(--dim);
  }
  dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
  }
  dl > div.bad dd {
    color: var(--warn);
  }
  .verdict {
    font-size: 0.85rem;
    color: var(--warn);
    margin: 0.6rem 0 0;
  }
  .verdict.ok {
    color: var(--accent);
  }
  .hint {
    color: var(--dim);
    font-size: 0.8rem;
    line-height: 1.45;
    margin: 0.6rem 0 0;
  }
  button {
    border: 1px solid var(--line);
    background: var(--panel);
    color: var(--fg);
    border-radius: 0.55rem;
    padding: 0.85rem;
    font-size: 0.95rem;
  }
</style>
