<script>
  import { health } from '../lib/health.svelte.js';
  import { session } from '../lib/session.svelte.js';
  import { conn } from '../lib/ws.svelte.js';

  /**
   * One badge, read in priority order: a broken link matters more than a quiet
   * console, which matters more than what the car happens to be doing.
   */
  let state = $derived.by(() => {
    if (conn.status !== 'live') {
      return conn.status === 'connecting'
        ? { text: 'connecting', tone: 'warn' }
        : { text: `reconnecting${conn.attempt > 1 ? ` (${conn.attempt})` : ''}`, tone: 'bad' };
    }
    if (!health.reachable) return { text: 'server unreachable', tone: 'bad' };
    if (!health.connected) return { text: 'no telemetry', tone: 'warn' };
    if (session.replaying) return { text: 'catching up', tone: 'warn' };
    if (session.gateOpen) return { text: 'driving', tone: 'ok' };
    return { text: conn.display?.paused ? 'paused' : 'in menus', tone: 'idle' };
  });
</script>

<div class="badge {state.tone}" title="{health.packetsPerSec.toFixed(0)} packets/sec at the server">
  <span class="dot"></span>
  <span class="text">{state.text}</span>
  {#if health.connected}
    <span class="rate">{health.packetsPerSec.toFixed(0)}/s</span>
  {/if}
</div>

<style>
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    padding: 0.3rem 0.6rem;
    border: 1px solid var(--line);
    border-radius: 999px;
    font-size: 0.8rem;
    color: var(--dim);
    background: var(--panel);
    min-width: 0;
  }
  .text {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .dot {
    width: 0.5rem;
    height: 0.5rem;
    border-radius: 50%;
    background: currentColor;
    flex: none;
  }
  .rate {
    font-variant-numeric: tabular-nums;
    opacity: 0.7;
  }
  .ok {
    color: var(--accent);
  }
  .warn {
    color: var(--warn);
  }
  .bad {
    color: #f2777a;
  }
</style>
