/**
 * Server-side health, polled.
 *
 * Distinct from the WebSocket status, and the difference matters when something
 * is wrong: the phone can be perfectly connected to a server that is hearing
 * nothing from the game. One says "is my link up", the other "is the source
 * talking", and only both together explain a silent rig.
 */

const POLL_MS = 3000;

export const health = $state({
  /** Did the last poll reach the server at all? */
  reachable: false,
  /** Is the server receiving telemetry from the active source? */
  connected: false,
  packetsPerSec: 0,
  clients: 0,
  idleSecs: null,
  mode: null,
  /** The server's own version, shown in Settings → About. */
  version: null,
});

let timer = null;

async function poll() {
  try {
    const response = await fetch('/health', { cache: 'no-store' });
    if (!response.ok) throw new Error(String(response.status));
    const data = await response.json();
    health.reachable = true;
    health.connected = Boolean(data.connected);
    health.packetsPerSec = data.packets_per_sec ?? 0;
    health.clients = data.clients ?? 0;
    health.idleSecs = data.seconds_since_last_packet;
    health.mode = data.source ?? null;
    health.version = data.version ?? null;
  } catch {
    health.reachable = false;
    health.connected = false;
  }
}

export function startPolling() {
  if (timer) return;
  poll();
  timer = setInterval(poll, POLL_MS);
}

/** Poll once, now — used right after changing settings. */
export function refresh() {
  return poll();
}
