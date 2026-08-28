<script>
  /**
   * Profiles: which tuning is loaded, whether it has been changed, and the two
   * different things "save" can mean.
   *
   * The old panel was a list of names, a text box and one Save button. Save
   * always meant "write whatever is in the box", so updating the profile you
   * were editing and creating a new one were the same gesture distinguished only
   * by spelling — retype the name exactly and it silently overwrote, get a
   * character wrong and you had two profiles. Nothing anywhere said whether what
   * you were currently feeling had ever been saved at all, so the safe move was
   * to retype the name every time, which is the behaviour that makes an accident
   * inevitable.
   *
   * Three changes fix it, and none of them is a confirmation dialog:
   *
   *  1. The state is visible. The active profile is named, and an `edited` badge
   *     appears the moment the live tuning diverges from it.
   *  2. The two meanings are two buttons. `Update "Race"` overwrites what is
   *     loaded and says which. `Save as new…` opens the name field, and if the
   *     name typed already exists the button relabels itself to `Overwrite`
   *     before it is pressed rather than after.
   *  3. Anything that would discard work asks — loading over unsaved changes and
   *     deleting — by arming rather than by popping up, so a mis-tap costs one
   *     tap and not a session's tuning.
   */
  import {
    acceptPendingCar,
    bindCar,
    boundProfile,
    cars,
    deleteProfile,
    dismissPendingCar,
    exportProfiles,
    importProfiles,
    loadProfile,
    profileDirty,
    profileNames,
    profiles,
    resetParams,
    revertToActive,
    saveProfileAs,
    updateActiveProfile,
  } from '../../lib/params.svelte.js';

  /** 'idle' | 'naming' | 'share' */
  let mode = $state('idle');
  let shareText = $state('');
  let shareNote = $state('');
  let shareBad = $state(false);

  async function openShare() {
    mode = 'share';
    shareText = exportProfiles();
    shareNote = '';
    shareBad = false;
    disarm();
  }

  async function copyOut() {
    try {
      await navigator.clipboard.writeText(shareText);
      shareNote = 'Copied. Paste it wherever you like — a note, a message, a forum post.';
      shareBad = false;
    } catch {
      // Clipboard access needs a secure context, which plain http:// is not.
      shareNote = 'Could not reach the clipboard. Select the text above and copy it by hand.';
      shareBad = true;
    }
  }

  function bringIn() {
    const { added, error } = importProfiles(shareText);
    shareBad = Boolean(error);
    shareNote = error
      ? error
      : `Imported ${added.length}: ${added.join(', ')}. Nothing of yours was replaced — a name that already existed came in renamed.`;
    if (!error) shareText = exportProfiles();
  }

  let draft = $state('');
  /** Profiles armed for a destructive tap, cleared as soon as anything else happens. */
  let confirmLoad = $state(null);
  let confirmDelete = $state(null);

  let dirty = $derived(profileDirty());
  let names = $derived(profileNames());
  let active = $derived(profiles.active);
  let bound = $derived(boundProfile(cars.current));
  let clash = $derived(names.includes(draft.trim()) && draft.trim() !== '');

  function disarm() {
    confirmLoad = null;
    confirmDelete = null;
  }

  function onLoad(name) {
    if (name === active && !dirty) return;
    // Loading over unsaved work is the one destructive thing that looks
    // harmless, so it is the one that arms.
    if (dirty && confirmLoad !== name) {
      confirmLoad = name;
      confirmDelete = null;
      return;
    }
    loadProfile(name);
    disarm();
    mode = 'idle';
  }

  function onDelete(name) {
    if (confirmDelete !== name) {
      confirmDelete = name;
      confirmLoad = null;
      return;
    }
    deleteProfile(name);
    disarm();
  }

  function onSaveAs() {
    if (saveProfileAs(draft)) {
      draft = '';
      mode = 'idle';
      disarm();
    }
  }

  function startNaming() {
    // Seeded with the active name so "save a variant of this" starts from
    // something to edit rather than from an empty box.
    draft = active ? `${active} 2` : '';
    mode = 'naming';
    disarm();
  }
</script>

{#if cars.pending}
  <div class="pending">
    <p>
      Car #{cars.pending} is set up to use
      <strong>{boundProfile(cars.pending)}</strong>, but this tuning has unsaved
      changes. Nothing has been switched.
    </p>
    <div class="row">
      <button onclick={dismissPendingCar}>Keep editing</button>
      <button class="on" onclick={acceptPendingCar}>Discard and switch</button>
    </div>
  </div>
{/if}

<div class="status" class:dirty>
  <span class="what">
    {#if active}{active}{:else}No profile loaded{/if}
  </span>
  <span class="badge">
    {#if dirty}edited{:else if active}saved{:else}defaults{/if}
  </span>
</div>

{#if names.length}
  <div class="list">
    {#each names as name}
      <div class="profilerow" class:current={name === active}>
        <button class="load" onclick={() => onLoad(name)}>
          <span class="name">{name}</span>
          {#if confirmLoad === name}
            <span class="warnnote">Discard changes and load?</span>
          {:else if name === active}
            <span class="note">{dirty ? 'loaded · edited' : 'loaded'}</span>
          {:else if profiles.bindings[cars.current] === name}
            <span class="note">this car</span>
          {/if}
        </button>
        <button
          class="del"
          class:armed={confirmDelete === name}
          onclick={() => onDelete(name)}
          aria-label={confirmDelete === name ? `Confirm delete ${name}` : `Delete ${name}`}
        >
          {confirmDelete === name ? 'Sure?' : '✕'}
        </button>
      </div>
    {/each}
  </div>
{/if}

{#if mode === 'naming'}
  <div class="saverow">
    <input
      placeholder="Name for this tuning"
      bind:value={draft}
      onkeydown={(e) => e.key === 'Enter' && onSaveAs()}
    />
  </div>
  <div class="row">
    <button onclick={() => (mode = 'idle')}>Cancel</button>
    <button class:on={!clash} class:warnbtn={clash} disabled={!draft.trim()} onclick={onSaveAs}>
      {clash ? `Overwrite “${draft.trim()}”` : 'Save as new'}
    </button>
  </div>
  {#if clash}
    <p class="hint muted-note">
      A profile called “{draft.trim()}” already exists — saving replaces it.
    </p>
  {/if}
{:else}
  <div class="row">
    <button class:on={dirty && active} disabled={!active || !dirty} onclick={updateActiveProfile}>
      {active ? `Update “${active}”` : 'Update'}
    </button>
    <button onclick={startNaming}>Save as new…</button>
  </div>
  {#if dirty}
    <button class="wide" onclick={() => { revertToActive(); disarm(); }}>
      Revert to {active ? `“${active}”` : 'defaults'}
    </button>
  {/if}
  {#if mode !== 'share'}
    <button class="wide" onclick={openShare}>Share or import…</button>
  {/if}
{/if}

{#if mode === 'share'}
  <div class="share">
    <p class="hint">
      Everything above as text, car bindings included. Copy it to send a tuning to
      someone, or paste theirs in and import. Importing only ever adds: a name
      that clashes with one of yours arrives renamed rather than replacing it.
    </p>
    <textarea bind:value={shareText} spellcheck="false" rows="6"></textarea>
    {#if shareNote}
      <p class="hint" class:muted-note={shareBad}>{shareNote}</p>
    {/if}
    <div class="row">
      <button onclick={copyOut}>Copy out</button>
      <button onclick={bringIn} disabled={!shareText.trim()}>Import</button>
    </div>
    <button class="wide" onclick={() => (mode = 'idle')}>Done</button>
  </div>
{/if}

<div class="car">
  {#if cars.current}
    <p class="hint">
      Driving car <strong>#{cars.current}</strong>.
      {#if bound}
        It loads <strong>{bound}</strong> automatically — unless there are
        unsaved changes, which are never discarded for a switch.
      {:else}
        Bind a profile to it and selecting this car in GT7 loads that tuning.
      {/if}
    </p>
    <div class="row">
      {#if bound}
        <button onclick={() => bindCar(cars.current, null)}>Unbind this car</button>
      {/if}
      <button
        disabled={!active || bound === active}
        onclick={() => bindCar(cars.current, active)}
      >
        {active ? `Use “${active}” for this car` : 'Load a profile to bind it'}
      </button>
    </div>
  {:else}
    <p class="hint">
      Drive and GT7 will report which car you are in; a profile can then be bound
      to it so swapping cars swaps the tuning.
    </p>
  {/if}
</div>

<button class="reset wide" onclick={resetParams}>Reset everything to defaults</button>

<style>
  .status {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.6rem;
    padding: 0.55rem 0.7rem;
    margin-bottom: 0.5rem;
    background: var(--bg);
    border: 1px solid var(--line);
    border-radius: 0.6rem;
  }
  .status.dirty {
    border-color: var(--warn);
  }
  .what {
    font-size: 0.95rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .badge {
    flex: none;
    font-size: 0.66rem;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--dim);
  }
  .status.dirty .badge {
    color: var(--warn);
  }

  .list {
    display: grid;
    gap: 0.35rem;
    margin-bottom: 0.5rem;
  }
  .profilerow {
    display: flex;
    gap: 0.4rem;
  }
  .load {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.6rem;
    text-align: left;
  }
  .profilerow.current .load {
    border-color: var(--accent);
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .note,
  .warnnote {
    flex: none;
    font-size: 0.68rem;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--dim);
  }
  .warnnote {
    color: var(--warn);
  }
  .del {
    flex: none;
    min-width: 3rem;
    color: var(--dim);
  }
  .del.armed {
    color: var(--warn);
    border-color: var(--warn);
  }

  .row {
    display: flex;
    gap: 0.4rem;
  }
  .row button {
    flex: 1;
  }
  .row button:disabled {
    opacity: 0.4;
  }
  .warnbtn {
    border-color: var(--warn) !important;
    color: var(--warn);
  }
  .wide {
    width: 100%;
    margin-top: 0.4rem;
  }
  .saverow {
    display: flex;
    margin-bottom: 0.4rem;
  }
  input {
    flex: 1;
    min-width: 0;
    background: var(--bg);
    border: 1px solid var(--line);
    color: var(--fg);
    border-radius: 0.55rem;
    padding: 0.6rem;
    font-size: 0.9rem;
  }

  .share {
    margin-top: 0.6rem;
    padding-top: 0.6rem;
    border-top: 1px solid var(--line);
  }
  textarea {
    width: 100%;
    background: var(--bg);
    border: 1px solid var(--line);
    color: var(--fg);
    border-radius: 0.55rem;
    padding: 0.6rem;
    font-size: 0.75rem;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    resize: vertical;
  }
  .car {
    margin-top: 0.8rem;
    padding-top: 0.6rem;
    border-top: 1px solid var(--line);
  }
  .pending {
    margin-bottom: 0.6rem;
    padding: 0.7rem 0.8rem;
    background: var(--bg);
    border: 1px solid var(--warn);
    border-radius: 0.6rem;
  }
  .pending p {
    margin: 0 0 0.5rem;
    font-size: 0.84rem;
    line-height: 1.45;
    color: var(--fg);
  }
  .reset {
    color: var(--dim);
  }
</style>
