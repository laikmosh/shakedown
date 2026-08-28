<script>
  import { session, start } from '../lib/session.svelte.js';

  let busy = $state(false);
  let error = $state('');

  async function begin() {
    busy = true;
    error = '';
    try {
      await start();
    } catch (e) {
      error = String(e?.message ?? e);
      busy = false;
    }
  }
</script>

{#if !session.started}
  <div class="overlay">
    <div class="card">
      <h1>Shakedown</h1>
      <p>
        Plug the phone into the amp, turn the volume up, and tap to start. iOS only
        allows audio to begin from a tap, so this is needed once per session.
      </p>
      <button onclick={begin} disabled={busy}>
        {busy ? 'Starting…' : 'Start'}
      </button>
      {#if error}<p class="error">{error}</p>{/if}
      <p class="note">Keep this page in the foreground — Safari suspends audio otherwise.</p>
    </div>
  </div>
{/if}

<style>
  .overlay {
    position: fixed;
    inset: 0;
    display: grid;
    place-items: center;
    background: var(--bg);
    z-index: 10;
    padding: 1.5rem;
  }
  .card {
    max-width: 22rem;
    text-align: center;
  }
  h1 {
    margin: 0 0 0.75rem;
    font-size: 1.6rem;
    letter-spacing: 0.02em;
  }
  p {
    color: var(--dim);
    line-height: 1.5;
    font-size: 0.95rem;
  }
  button {
    margin-top: 1.5rem;
    width: 100%;
    padding: 1.1rem;
    font-size: 1.15rem;
    font-weight: 600;
    border: 0;
    border-radius: 0.75rem;
    background: var(--accent);
    color: #06131a;
  }
  button:disabled {
    opacity: 0.6;
  }
  .note {
    font-size: 0.8rem;
    margin-top: 1.25rem;
  }
  .error {
    color: var(--warn);
    font-size: 0.85rem;
  }
</style>
