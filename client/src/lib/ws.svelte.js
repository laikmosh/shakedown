/**
 * WebSocket transport: connect, auto-reconnect with backoff, expose status.
 *
 * Deliberately dumb. It hands every packet straight to its handler with no
 * buffering of any kind — a jitter buffer would trade variable latency for
 * constant latency, which is the wrong direction for haptics.
 *
 * Packets do NOT flow through reactive state. At 60Hz that would re-render the
 * UI on every frame for no benefit, so the display snapshot is throttled and the
 * audio path gets the raw packet directly.
 */

const DISPLAY_HZ = 10;

/**
 * The newest packet, deliberately outside reactive state.
 *
 * `conn.display` is throttled because re-rendering numerals 60 times a second
 * buys nothing. A gauge needle is the exception — it has to move continuously —
 * so the cluster polls this from its own animation frame instead, which costs no
 * component updates at all.
 */
let latest = null;

export function latestPacket() {
  return latest;
}
const MAX_BACKOFF_MS = 5000;

export const conn = $state({
  /** 'idle' | 'connecting' | 'live' | 'reconnecting' */
  status: 'idle',
  attempt: 0,
  /** Throttled copy of the newest packet, for display only. */
  display: null,
});

let socket = null;
let handlers = {};
let attempt = 0;
let retryTimer = null;
let stopped = false;
let lastDisplayAt = 0;

function url() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${location.host}/ws`;
}

function scheduleReconnect() {
  if (stopped) return;
  const delay = Math.min(500 * 2 ** attempt, MAX_BACKOFF_MS) + Math.random() * 250;
  attempt += 1;
  conn.attempt = attempt;
  clearTimeout(retryTimer);
  retryTimer = setTimeout(open, delay);
}

function open() {
  if (stopped) return;
  conn.status = attempt === 0 ? 'connecting' : 'reconnecting';

  socket = new WebSocket(url());

  socket.onopen = () => {
    attempt = 0;
    conn.attempt = 0;
    conn.status = 'live';
    handlers.onOpen?.();
  };

  socket.onmessage = (event) => {
    let packet;
    try {
      packet = JSON.parse(event.data);
    } catch {
      return;
    }
    handlers.onPacket?.(packet, performance.now());
    latest = packet;

    const nowMs = performance.now();
    if (nowMs - lastDisplayAt >= 1000 / DISPLAY_HZ) {
      lastDisplayAt = nowMs;
      conn.display = packet;
    }
  };

  socket.onclose = () => {
    conn.status = 'reconnecting';
    handlers.onClose?.();
    scheduleReconnect();
  };

  socket.onerror = () => {
    // onclose always follows, which is where reconnection is scheduled.
    socket?.close();
  };
}

export function connect(nextHandlers) {
  handlers = nextHandlers ?? {};
  stopped = false;
  attempt = 0;
  open();
}

export function disconnect() {
  stopped = true;
  clearTimeout(retryTimer);
  socket?.close();
  socket = null;
  conn.status = 'idle';
}
