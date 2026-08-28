<script>
  import { health } from '../lib/health.svelte.js';
  import Picker from './tune/Picker.svelte';
  import { device, setZone, sync, ZONES } from '../lib/params.svelte.js';
  import * as keepalive from '../lib/audio/keepalive.js';
  import SourcePanel from './SourcePanel.svelte';
  import UpdatePanel from './UpdatePanel.svelte';

  let { onclose } = $props();

  /**
   * The audio context's own state, polled rather than derived: iOS changes it
   * from outside the app entirely — another app taking the route — and there is
   * no reactive signal to hang off. Worth showing because an interrupted
   * context looks exactly like a broken app from the outside: every control
   * still works, nothing makes a sound, and nothing says why.
   */
  let audio = $state(keepalive.state());
  let route = $state(false);
  $effect(() => {
    const id = setInterval(() => {
      audio = keepalive.state();
      route = keepalive.holdingRoute();
    }, 500);
    return () => clearInterval(id);
  });
</script>

<div class="scrim" onclick={onclose} role="presentation"></div>

<div class="panel" role="dialog" aria-label="Settings">
  <div class="head">
    <h2>Settings</h2>
    <button class="close" onclick={onclose} aria-label="Close">✕</button>
  </div>

  <SourcePanel />

  <h3>This device</h3>
  <Picker
    value={device.zone}
    label="Zone"
    options={ZONES}
    onchange={setZone}
  />
  <p class="note">
    Which voices this phone plays. Leave it on <strong>all</strong> for a single
    shaker. With a second phone driving a second amp, give them different zones
    and assign voices under <strong>Tune → Channels</strong> — both are fed the
    same telemetry, so they cannot drift apart. This setting stays on this
    device: it is the one thing two phones sharing a profile must disagree about.
  </p>

  <dl>
    <div><dt>Server</dt><dd>{health.reachable ? 'reachable' : 'unreachable'}</dd></div>
    <div><dt>Source</dt><dd>{health.mode ?? '—'}</dd></div>
    <div><dt>Telemetry</dt><dd>{health.connected ? `${health.packetsPerSec.toFixed(0)}/s` : 'silent'}</dd></div>
    <div><dt>Last packet</dt><dd>{health.idleSecs == null ? 'never' : `${health.idleSecs.toFixed(1)}s ago`}</dd></div>
    <div><dt>Clients</dt><dd>{health.clients}</dd></div>
    <div>
      <dt>Audio</dt>
      <dd class:warn={audio !== 'running'}>
        {#if audio === 'running'}
          holding the output
        {:else if audio === 'none'}
          not started
        {:else}
          {audio} — tap to take it back
        {/if}
      </dd>
    </div>
    <div>
      <dt>Output route</dt>
      <dd class:warn={!route}>
        {route ? 'ours' : 'held by another app'}
      </dd>
    </div>
    <div>
      <dt>Tuning</dt>
      <dd class:warn={sync.state === 'offline'}>
        {#if sync.state === 'offline'}
          this device only
        {:else if sync.savedAt}
          saved on server
        {:else}
          loading…
        {/if}
      </dd>
    </div>
  </dl>
  <p class="hint">
    Effect settings and profiles are stored on the server, so they follow you to a
    new phone or browser instead of living only in this one's local storage. A
    copy is kept on the device too, so tuning still works if the server is down.
    {#if sync.detail}<br />{sync.detail}{/if}
  </p>

  <UpdatePanel />
</div>

<style>
  h3 {
    margin: 1rem 0 0.2rem;
    font-size: 0.68rem;
    letter-spacing: 0.13em;
    text-transform: uppercase;
    color: var(--accent);
    font-weight: 500;
  }
  .note {
    color: var(--dim);
    font-size: 0.78rem;
    line-height: 1.45;
    margin: 0.3rem 0 0.6rem;
  }
  .scrim {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.55);
    z-index: 20;
  }
  .panel {
    position: fixed;
    z-index: 21;
    left: 50%;
    top: 50%;
    transform: translate(-50%, -50%);
    width: min(24rem, calc(100vw - 2rem));
    max-height: calc(100vh - 3rem);
    overflow-y: auto;
    background: var(--panel);
    border: 1px solid var(--line);
    border-radius: 0.9rem;
    padding: 1rem;
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  h2 {
    margin: 0;
    font-size: 1.05rem;
  }
  .close {
    background: transparent;
    border: 0;
    color: var(--dim);
    font-size: 1.1rem;
    padding: 0.3rem 0.5rem;
  }
  dl {
    margin: 1rem 0 0;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    border-top: 1px solid var(--line);
    padding-top: 0.7rem;
  }
  dl > div {
    display: flex;
    justify-content: space-between;
    font-size: 0.82rem;
  }
  dt {
    color: var(--dim);
  }
  dd {
    margin: 0;
    font-variant-numeric: tabular-nums;
  }
  dd.warn {
    color: var(--warn);
  }
  .hint {
    color: var(--dim);
    font-size: 0.78rem;
    line-height: 1.45;
    margin: 0.5rem 0 0;
  }
</style>
