<script>
  /**
   * App version and updates.
   *
   * The server only contacts GitHub when this panel asks it to (opening
   * Settings does), never in the background — see updates.py for why. Applying
   * depends on how the server is installed, which the server reports: pip and
   * git installs can update themselves, a container says how to pull instead.
   */
  import { health } from '../lib/health.svelte.js';

  let status = $state(null);
  let busy = $state(false);
  let message = $state('');
  let failed = $state(false);

  async function check(force = false) {
    busy = true;
    message = '';
    failed = false;
    try {
      status = await (
        await fetch(`/api/update${force ? '?force=1' : ''}`, { cache: 'no-store' })
      ).json();
      if (force && status && !status.available && !status.error) {
        message = 'Up to date.';
      }
      if (status?.error) {
        message = `Could not check: ${status.error}`;
        failed = true;
      }
    } catch {
      message = 'Could not reach the server.';
      failed = true;
    } finally {
      busy = false;
    }
  }

  async function apply() {
    busy = true;
    message = '';
    failed = false;
    try {
      const response = await fetch('/api/update/apply', { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail ?? 'rejected');
      message = 'Updated. Restart the server to run the new version.';
    } catch (error) {
      message = String(error.message ?? error);
      failed = true;
    } finally {
      busy = false;
    }
  }

  check();
</script>

<h3>About</h3>
<dl>
  <div><dt>Shakedown</dt><dd>v{health.version ?? '…'}</dd></div>
  {#if status?.channel}
    <div><dt>Installed via</dt><dd>{status.channel}</dd></div>
  {/if}
</dl>

{#if status?.disabled}
  <p class="hint">Update checks are switched off on the server (--no-update-check).</p>
{:else if status?.available}
  <p class="message">
    Version {status.latest} is available.
    {#if status.url}<a href={status.url} target="_blank" rel="noreferrer">Release notes</a>{/if}
  </p>
  <div class="actions">
    {#if status.channel === 'docker'}
      <p class="hint">
        This server runs in a container, so the image is the unit of update —
        pull the new image and recreate the container.
      </p>
    {:else}
      <button class="primary" onclick={apply} disabled={busy}>
        {busy ? 'Updating…' : `Install ${status.latest}`}
      </button>
    {/if}
  </div>
{:else}
  <div class="actions">
    <button onclick={() => check(true)} disabled={busy}>
      {busy ? 'Checking…' : 'Check for updates'}
    </button>
  </div>
{/if}

{#if message}
  <p class="message" class:bad={failed}>{message}</p>
{/if}

<style>
  h3 {
    margin: 1rem 0 0.2rem;
    font-size: 0.68rem;
    letter-spacing: 0.13em;
    text-transform: uppercase;
    color: var(--accent);
    font-weight: 500;
  }
  dl {
    margin: 0.4rem 0 0;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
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
  .actions {
    display: flex;
    gap: 0.4rem;
    margin-top: 0.6rem;
  }
  .actions button {
    flex: 1;
    border: 1px solid var(--line);
    background: transparent;
    color: var(--fg);
    border-radius: 0.55rem;
    padding: 0.6rem;
    font-size: 0.85rem;
  }
  .primary {
    background: var(--accent);
    color: #06131a;
    border-color: transparent;
    font-weight: 600;
  }
  button:disabled {
    opacity: 0.5;
  }
  .message {
    font-size: 0.82rem;
    color: var(--accent);
    margin: 0.7rem 0 0;
  }
  .message.bad {
    color: var(--warn);
  }
  .message a {
    color: inherit;
  }
  .hint {
    color: var(--dim);
    font-size: 0.78rem;
    line-height: 1.45;
    margin: 0.5rem 0 0;
  }
</style>
