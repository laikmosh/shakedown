/**
 * Arrival instrumentation. Built early on purpose — it settles latency questions
 * that are otherwise guesswork.
 *
 * Samples are kept in a plain array rather than reactive state: appending to a
 * $state array 60 times a second would invalidate every reader on every packet.
 * The view polls `snapshot()` about once a second instead.
 */

/** ~27 minutes at 60Hz, enough for the 20-minute acceptance run. */
const MAX_SAMPLES = 100_000;

let deltas = [];
let lastArrival = 0;
let count = 0;
let dropped = 0;
let lastSeq = null;
let startedAt = 0;
let skewMs = 0;

export function reset() {
  deltas = [];
  lastArrival = 0;
  count = 0;
  dropped = 0;
  lastSeq = null;
  startedAt = performance.now();
  skewMs = 0;
}

/** Called for every arriving packet, before any coalescing. */
export function record(packet, arrivalMs) {
  if (!startedAt) startedAt = arrivalMs;
  count += 1;

  if (lastArrival) {
    const delta = arrivalMs - lastArrival;
    if (deltas.length < MAX_SAMPLES) deltas.push(delta);
  }
  lastArrival = arrivalMs;

  if (lastSeq !== null && packet.seq > lastSeq + 1) dropped += packet.seq - lastSeq - 1;
  lastSeq = packet.seq;

  // Server stamp vs local clock. The absolute value is meaningless (unsynced
  // clocks), but its drift over a session shows whether we are falling behind.
  skewMs = Date.now() - packet.t * 1000;
}

function percentile(sorted, q) {
  if (!sorted.length) return 0;
  const index = Math.min(Math.floor(sorted.length * q), sorted.length - 1);
  return sorted[index];
}

export function snapshot() {
  const sorted = [...deltas].sort((a, b) => a - b);
  const elapsed = startedAt ? (performance.now() - startedAt) / 1000 : 0;
  return {
    elapsed,
    count,
    dropped,
    rate: elapsed > 0 ? count / elapsed : 0,
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
    max: sorted.length ? sorted[sorted.length - 1] : 0,
    skewMs,
    samples: sorted.length,
  };
}
