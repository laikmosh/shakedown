<script>
  import Cluster from './components/Cluster.svelte';
  import ConfigPanel from './components/ConfigPanel.svelte';
  import ConnectionBadge from './components/ConnectionBadge.svelte';
  import DataView from './components/DataView.svelte';
  import StartOverlay from './components/StartOverlay.svelte';
  import StatsView from './components/StatsView.svelte';
  import TuneView from './components/TuneView.svelte';
  import * as graph from './lib/audio/graph.js';
  import { startPolling } from './lib/health.svelte.js';
  import { device, hydrate, params, persistParams } from './lib/params.svelte.js';
  import { session } from './lib/session.svelte.js';

  const TABS = ['Play', 'Tune', 'Data', 'Stats'];
  let tab = $state('Play');
  // Which voice the Tune tab opens on, so tapping a voice on the cluster lands
  // on its controls instead of wherever you were last.
  let tuneSound = $state('engine');
  let showConfig = $state(false);

  // Pull the stored tuning before anything can save over it. Fire and forget:
  // the local copy is already loaded, so nothing waits on the network.
  hydrate();

  // Any tuning change is persisted and pushed straight into the live graph, which
  // routes every value through a scheduled ramp. That is what makes the sliders
  // usable while driving: no reload, no restart, no zipper noise.
  $effect(() => {
    const snapshot = $state.snapshot(params);
    persistParams(snapshot);
    graph.applyParams(params);
  });

  // Which voices this phone owns. A device setting rather than a tuning one, so
  // it is pushed separately from the profile that both phones share.
  $effect(() => graph.setDeviceZone(device.zone));

  $effect(() => {
    if (session.started) startPolling();
  });
</script>

<StartOverlay />

{#if session.started}
  <main>
    <header>
      <ConnectionBadge />
      <button class="gear" onclick={() => (showConfig = true)} aria-label="Settings">⚙</button>
    </header>
    <nav>
      {#each TABS as name}
        <button class:on={tab === name} onclick={() => (tab = name)}>{name}</button>
      {/each}
    </nav>
    <div class="body">
      {#if tab === 'Play'}
        <Cluster ontune={(voice) => { tuneSound = voice; tab = 'Tune'; }} />
      {:else if tab === 'Tune'}
        <TuneView bind:sound={tuneSound} />
      {:else if tab === 'Data'}
        <DataView />
      {:else}
        <StatsView />
      {/if}
    </div>
  </main>

  {#if showConfig}
    <ConfigPanel onclose={() => (showConfig = false)} />
  {/if}
{/if}

<style>
  main {
    max-width: 32rem;
    margin: 0 auto;
    padding: 0.75rem 1rem calc(1rem + env(safe-area-inset-bottom));
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding-top: env(safe-area-inset-top);
  }
  .gear {
    flex: none;
    background: transparent;
    border: 1px solid var(--line);
    color: var(--dim);
    border-radius: 0.55rem;
    padding: 0.35rem 0.6rem;
    font-size: 1rem;
    line-height: 1;
  }
  nav {
    display: flex;
    gap: 0.4rem;
    padding: 0.7rem 0 0.9rem;
  }
  nav button {
    flex: 1;
    padding: 0.7rem 0.4rem;
    font-size: 0.9rem;
    border: 1px solid var(--line);
    background: transparent;
    color: var(--dim);
    border-radius: 0.6rem;
  }
  nav button.on {
    background: var(--panel);
    color: var(--fg);
  }
</style>
