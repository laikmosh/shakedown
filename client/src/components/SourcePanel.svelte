<script>
  /**
   * The plugin manager: which telemetry source runs, its settings, and
   * installing new ones.
   *
   * Everything rendered here is driven by the manifests the server reports —
   * the settings form comes from each plugin's declared fields, so a new
   * game plugin gets a working settings UI without this file changing.
   * Install and update end with "restart the server": that is the honest
   * unit of reload for something that owns sockets, and pretending otherwise
   * is how half-loaded plugin systems are made.
   */
  import { health, refresh } from '../lib/health.svelte.js';

  let sources = $state(null);
  let busy = $state(false);
  let message = $state('');
  let failed = $state(false);
  let restartNeeded = $state(false);
  /** Which plugin's settings are open; defaults to the active one. */
  let open = $state(null);
  /** Draft values per plugin id, keyed 'id.key'. */
  let drafts = $state({});
  let installUrl = $state('');
  let showInstall = $state(false);

  async function load() {
    try {
      const data = await (await fetch('/api/plugins', { cache: 'no-store' })).json();
      sources = data;
      open ??= data.active;
      for (const plugin of data.plugins) {
        for (const field of plugin.settings) {
          drafts[`${plugin.id}.${field.key}`] ??= plugin.values[field.key] ?? '';
        }
      }
    } catch {
      message = 'Could not reach the server.';
      failed = true;
    }
  }

  async function call(url, options, okMessage) {
    busy = true;
    message = '';
    failed = false;
    try {
      const response = await fetch(url, options);
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail ?? 'rejected');
      if (data.restart_required) restartNeeded = true;
      message = okMessage;
      await load();
      refresh();
      return data;
    } catch (error) {
      message = String(error.message ?? error);
      failed = true;
      return null;
    } finally {
      busy = false;
    }
  }

  const activate = (id) =>
    call(
      '/api/plugins/active',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id }),
      },
      'Switched. The new source takes a few seconds to connect.'
    );

  function save(plugin) {
    const values = {};
    for (const field of plugin.settings) {
      const draft = drafts[`${plugin.id}.${field.key}`];
      if (draft !== '' && draft != null) values[field.key] = draft;
    }
    return call(
      `/api/plugins/${plugin.id}/settings`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ values }),
      },
      plugin.id === sources?.active
        ? 'Saved. Reconnecting — this takes a few seconds.'
        : 'Saved.'
    );
  }

  const install = () =>
    call(
      '/api/plugins/install',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: installUrl.trim() }),
      },
      'Installed.'
    ).then((ok) => ok && (installUrl = ''));

  async function updatePlugin(plugin) {
    const check = await call(`/api/plugins/${plugin.id}/update`, {}, '');
    if (!check) return;
    if (!check.available) {
      message = `${plugin.name} is already up to date (${check.current ?? plugin.version}).`;
      return;
    }
    await call(
      `/api/plugins/${plugin.id}/update`,
      { method: 'POST' },
      `Updated to ${check.latest}.`
    );
  }

  const removePlugin = (plugin) =>
    confirm(`Remove the ${plugin.name} plugin? Its settings are kept.`) &&
    call(`/api/plugins/${plugin.id}`, { method: 'DELETE' }, 'Removed.');

  load();
</script>

<h3>Telemetry source</h3>

{#if sources}
  {#if sources.forced}
    <p class="hint">
      The source was forced at startup (a --source flag or SIM/REPLAY
      environment). Switching here overrides that until the next restart.
    </p>
  {/if}

  <div class="sources">
    {#each sources.plugins as plugin (plugin.id)}
      <div class="source" class:active={plugin.id === sources.active}>
        <button
          class="pick"
          disabled={busy}
          onclick={() =>
            plugin.id === sources.active
              ? (open = open === plugin.id ? null : plugin.id)
              : activate(plugin.id).then(() => (open = plugin.id))}
        >
          <span class="dot" class:on={plugin.id === sources.active}></span>
          <span class="name">
            {plugin.name}
            <small>{plugin.game || plugin.description}</small>
          </span>
          <span class="meta">v{plugin.version}{plugin.builtin ? '' : ' · installed'}</span>
        </button>

        {#if open === plugin.id && (plugin.settings.length || !plugin.builtin)}
          <div class="detail">
            {#each plugin.settings as field (field.key)}
              <label class="field">
                <span>{field.label}</span>
                {#if field.type === 'select'}
                  <select bind:value={drafts[`${plugin.id}.${field.key}`]}>
                    {#each field.options as option}<option>{option}</option>{/each}
                  </select>
                {:else}
                  <input
                    bind:value={drafts[`${plugin.id}.${field.key}`]}
                    inputmode={field.type === 'ip' || field.type === 'number' ? 'decimal' : 'text'}
                    autocomplete="off"
                    autocapitalize="off"
                    spellcheck="false"
                    placeholder={field.placeholder}
                  />
                {/if}
                {#if field.help}<small class="help">{field.help}</small>{/if}
                {#if plugin.value_sources[field.key] === 'environment'}
                  <small class="help">Currently from the server's environment; saving stores it here instead.</small>
                {/if}
              </label>
            {/each}
            <div class="actions">
              {#if plugin.settings.length}
                <button class="primary" onclick={() => save(plugin)} disabled={busy}>
                  {busy ? 'Saving…' : 'Save'}
                </button>
              {/if}
              {#if !plugin.builtin}
                <button onclick={() => updatePlugin(plugin)} disabled={busy}>Update</button>
                <button onclick={() => removePlugin(plugin)} disabled={busy}>Remove</button>
              {/if}
            </div>
          </div>
        {/if}
      </div>
    {/each}
  </div>

  {#if sources.error}
    <p class="message bad">Source error: {sources.error}</p>
  {/if}
  {#each sources.broken as b}
    <p class="message bad">A plugin failed to load ({b.path}): {b.error}</p>
  {/each}

  {#if showInstall}
    <label class="field">
      <span>Plugin repository URL</span>
      <input
        bind:value={installUrl}
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        placeholder="https://github.com/someone/shakedown-plugin-example"
      />
      <small class="help">
        An https git repository with a plugin.json at its root. Installing runs
        git clone on the server; nothing loads until the server restarts.
      </small>
    </label>
    <div class="actions">
      <button class="primary" onclick={install} disabled={busy || !installUrl.trim()}>
        {busy ? 'Installing…' : 'Install'}
      </button>
      <button onclick={() => (showInstall = false)} disabled={busy}>Cancel</button>
    </div>
  {:else}
    <button class="add" onclick={() => (showInstall = true)}>
      Add a game… <small>install a source plugin from a git URL</small>
    </button>
  {/if}

  {#if restartNeeded}
    <p class="message">
      Restart the server to load plugin changes — plugins own sockets, so a
      restart is the one honest reload.
    </p>
  {/if}
  {#if message}
    <p class="message" class:bad={failed}>{message}</p>
  {/if}
  <p class="hint">
    Telemetry: {health.connected ? `${health.packetsPerSec.toFixed(0)} packets/s` : 'silent'}.
    Switching or saving reconnects the source; give it a few seconds before judging.
  </p>
{:else if message}
  <p class="message bad">{message}</p>
{:else}
  <p class="hint">Loading sources…</p>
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
  .sources {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    margin-top: 0.4rem;
  }
  .source {
    border: 1px solid var(--line);
    border-radius: 0.55rem;
    overflow: hidden;
  }
  .source.active {
    border-color: var(--accent);
  }
  .pick {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    width: 100%;
    background: transparent;
    border: 0;
    color: var(--fg);
    padding: 0.6rem 0.7rem;
    text-align: left;
    font-size: 0.9rem;
  }
  .dot {
    flex: none;
    width: 0.55rem;
    height: 0.55rem;
    border-radius: 50%;
    border: 1px solid var(--dim);
  }
  .dot.on {
    background: var(--accent);
    border-color: var(--accent);
  }
  .name {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
  }
  .name small {
    color: var(--dim);
    font-size: 0.72rem;
  }
  .meta {
    color: var(--dim);
    font-size: 0.72rem;
    font-variant-numeric: tabular-nums;
  }
  .detail {
    border-top: 1px solid var(--line);
    padding: 0.2rem 0.7rem 0.7rem;
  }
  .field {
    display: block;
    margin-top: 0.7rem;
    font-size: 0.9rem;
  }
  .field span {
    display: block;
    margin-bottom: 0.35rem;
  }
  input,
  select {
    width: 100%;
    background: var(--bg);
    border: 1px solid var(--line);
    color: var(--fg);
    border-radius: 0.55rem;
    padding: 0.7rem;
    font-size: 1rem;
  }
  .help {
    display: block;
    color: var(--dim);
    font-size: 0.72rem;
    line-height: 1.4;
    margin-top: 0.3rem;
  }
  .actions {
    display: flex;
    gap: 0.4rem;
    margin-top: 0.8rem;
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
  .add {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.1rem;
    width: 100%;
    margin-top: 0.5rem;
    background: transparent;
    border: 1px dashed var(--line);
    color: var(--fg);
    border-radius: 0.55rem;
    padding: 0.6rem 0.7rem;
    font-size: 0.88rem;
    text-align: left;
  }
  .add small {
    color: var(--dim);
    font-size: 0.72rem;
  }
  .message {
    font-size: 0.82rem;
    color: var(--accent);
    margin: 0.7rem 0 0;
  }
  .message.bad {
    color: var(--warn);
  }
  .hint {
    color: var(--dim);
    font-size: 0.78rem;
    line-height: 1.45;
    margin: 0.5rem 0 0;
  }
</style>
