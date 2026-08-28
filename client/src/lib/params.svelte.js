/**
 * Tuning state and named profiles.
 *
 * The values themselves live in `defaults.js`; this module owns the live copy,
 * where it is stored, and what a profile means.
 */

import { CHANNELS, DEFAULTS, PROFILE_GROUPS, ZONES } from './defaults.js';
import { buildExport, planImport } from './share.js';

export { CHANNELS, DEFAULTS, PROFILE_GROUPS, ZONES };

const PARAMS_KEY = 'gt7.params';
const PROFILES_KEY = 'gt7.profiles';
const ZONE_KEY = 'gt7.zone';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/** Merge stored values over defaults so params added later still get a value. */
function merge(defaults, stored) {
  const out = clone(defaults);
  if (!stored || typeof stored !== 'object') return out;
  for (const [group, values] of Object.entries(out)) {
    if (!stored[group]) continue;
    for (const key of Object.keys(values)) {
      const value = stored[group][key];
      if (value !== undefined && typeof value === typeof values[key]) {
        out[group][key] = value;
      }
    }
  }
  return out;
}

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private browsing or a full quota — tuning still works for this session.
  }
}

/**
 * Seeded from localStorage so the rig works with no server and nothing blocks on
 * the network; `hydrate()` then replaces it with whatever the server holds.
 */
export const params = $state(merge(DEFAULTS, read(PARAMS_KEY, null)));

/** Where the tuning currently lives, for the settings panel to report. */
export const sync = $state({ state: 'local', savedAt: null, detail: '' });

/** Sliders fire continuously; one write per drag, not per frame. */
const PUSH_DEBOUNCE_MS = 800;

let hydrated = false;
let pushTimer = null;

/**
 * Profiles, plus the two things that make saving legible: which one is active,
 * and which car each is bound to.
 */
export const profiles = $state(readProfiles());

/** The car GT7 currently reports, and any binding waiting on unsaved changes. */
export const cars = $state({ current: 0, pending: null });

/**
 * Settings that belong to this phone rather than to the tuning.
 *
 * `zone` is which set of voices this device plays, and it is deliberately NOT
 * part of a profile: the whole point of two phones is that they share one tuning
 * and disagree about exactly this. Stored locally, never pushed to the server,
 * and never captured by a save — so a profile copied to a second phone does not
 * drag the first phone's identity along with it.
 */
export const device = $state({ zone: read(ZONE_KEY, 'all') });

export function setZone(zone) {
  device.zone = zone;
  write(ZONE_KEY, zone);
}

function readProfiles() {
  const stored = read(PROFILES_KEY, null);
  // The original shape was a flat name->snapshot map with a magic `__active`
  // key. Read it once and it is written back in the current shape.
  if (stored && (stored.saved || stored.bindings)) {
    return {
      saved: stored.saved ?? {},
      active: stored.active ?? null,
      bindings: stored.bindings ?? {},
    };
  }
  const legacy = { ...(stored ?? {}) };
  const active = legacy.__active ?? null;
  delete legacy.__active;
  return { saved: legacy, active, bindings: {} };
}

function currentDocument() {
  return {
    params: $state.snapshot(params),
    profiles: $state.snapshot(profiles.saved),
    active: profiles.active,
    bindings: $state.snapshot(profiles.bindings),
  };
}

async function flush() {
  try {
    const response = await fetch('/tuning', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(currentDocument()),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    sync.state = 'saved';
    sync.savedAt = Date.now();
    sync.detail = '';
  } catch (error) {
    // The local copy is already written, so nothing is lost — the next change
    // pushes the whole document again.
    sync.state = 'offline';
    sync.detail = String(error.message ?? error);
  }
}

function schedulePush() {
  if (!hydrated) return; // never overwrite the server with defaults pre-load
  clearTimeout(pushTimer);
  // Built at flush time rather than now, so a drag sends only its final value.
  pushTimer = setTimeout(flush, PUSH_DEBOUNCE_MS);
}

/**
 * Load tuning from the server, falling back to the local copy when it cannot be
 * reached. Call once at startup, before the save effect is allowed to run.
 */
export async function hydrate() {
  let stored = null;
  try {
    const response = await fetch('/tuning', { cache: 'no-store' });
    if (response.ok) stored = await response.json();
  } catch {
    sync.state = 'offline';
    sync.detail = 'server unreachable — using this device only';
    hydrated = true;
    return;
  }

  if (stored?.params) {
    applyGroups(merge(DEFAULTS, stored.params));
    if (stored.profiles && typeof stored.profiles === 'object') {
      profiles.saved = stored.profiles;
      profiles.active = stored.active ?? null;
      profiles.bindings = stored.bindings ?? {};
    }
    sync.state = 'saved';
    sync.savedAt = (stored.updated ?? 0) * 1000 || null;
    hydrated = true;
    return;
  }

  // Nothing stored yet: adopt whatever this device has and seed the server, so
  // the first run after this change keeps the tuning already in the browser.
  hydrated = true;
  sync.detail = 'migrated this device’s tuning to the server';
  await flush();
}

/** Assign group by group, so the reactive proxies the UI is bound to stay put. */
function applyGroups(source) {
  for (const [group, values] of Object.entries(source)) {
    if (params[group]) Object.assign(params[group], values);
  }
}

export function persistParams(snapshot) {
  // Local first and synchronously: it is the copy that survives a dead server.
  write(PARAMS_KEY, snapshot);
  schedulePush();
}

function persistProfiles() {
  write(PROFILES_KEY, {
    saved: $state.snapshot(profiles.saved),
    active: profiles.active,
    bindings: $state.snapshot(profiles.bindings),
  });
  schedulePush();
}

// -- profiles --------------------------------------------------------------

/** The live values a profile would store, as a plain object. */
function profileSnapshot() {
  const snapshot = $state.snapshot(params);
  const out = {};
  for (const group of PROFILE_GROUPS) out[group] = snapshot[group];
  return out;
}

/** What the active profile (or, with none, the defaults) says the values are. */
function baseline() {
  const source = profiles.active
    ? merge(DEFAULTS, profiles.saved[profiles.active])
    : clone(DEFAULTS);
  const out = {};
  for (const group of PROFILE_GROUPS) out[group] = source[group];
  return out;
}

/**
 * Whether the live tuning has diverged from where it was saved.
 *
 * This is the whole point of the rework. Before it, a profile was a name you
 * typed into a box and "Save" always meant "write this name", so overwriting the
 * profile you were editing and creating a new one were the same gesture with a
 * different spelling — and nothing on screen said whether what you were feeling
 * had ever been saved at all.
 *
 * Compared by serialising rather than walking: both sides are built from
 * DEFAULTS in the same key order, the document is a couple of kB, and this only
 * runs on render and on car changes.
 */
export function profileDirty() {
  return JSON.stringify(profileSnapshot()) !== JSON.stringify(baseline());
}

/** Overwrite the profile currently loaded. */
export function updateActiveProfile() {
  const name = profiles.active;
  if (!name || !profiles.saved[name]) return false;
  profiles.saved[name] = profileSnapshot();
  persistProfiles();
  return true;
}

/** Save the live tuning under `name`, replacing any profile already called that. */
export function saveProfileAs(name) {
  const trimmed = name.trim();
  if (!trimmed) return false;
  profiles.saved[trimmed] = profileSnapshot();
  profiles.active = trimmed;
  persistProfiles();
  return true;
}

export function loadProfile(name) {
  const stored = profiles.saved[name];
  if (!stored) return false;
  applyGroups(baselineOf(stored));
  profiles.active = name;
  cars.pending = null;
  persistProfiles();
  return true;
}

function baselineOf(stored) {
  const merged = merge(DEFAULTS, stored);
  const out = {};
  for (const group of PROFILE_GROUPS) out[group] = merged[group];
  return out;
}

/** Throw away unsaved changes, back to the active profile or to the defaults. */
export function revertToActive() {
  applyGroups(baseline());
}

export function deleteProfile(name) {
  delete profiles.saved[name];
  if (profiles.active === name) profiles.active = null;
  for (const [code, bound] of Object.entries(profiles.bindings)) {
    if (bound === name) delete profiles.bindings[code];
  }
  persistProfiles();
}

export function resetParams() {
  applyGroups(clone(DEFAULTS));
  profiles.active = null;
  persistProfiles();
}

export function profileNames() {
  return Object.keys(profiles.saved).sort();
}

// -- sharing ---------------------------------------------------------------

/**
 * Everything worth sending to someone else, as text.
 *
 * The device's zone is deliberately not included — see `device`. The rules
 * themselves live in `share.js`, where they can be tested.
 */
export function exportProfiles(names = null) {
  const doc = buildExport(
    $state.snapshot(profiles.saved),
    $state.snapshot(profiles.bindings),
    names
  );
  return JSON.stringify(doc, null, 2);
}

/**
 * Merge an exported document in. Adds profiles; never replaces one.
 *
 * @returns {{added: string[], error: string|null}}
 */
export function importProfiles(text) {
  let doc;
  try {
    doc = JSON.parse(text);
  } catch {
    return { added: [], error: 'That is not valid JSON.' };
  }

  const { entries, bindings, error } = planImport(doc, profiles.saved);
  if (error) return { added: [], error };

  for (const [name, snapshot] of entries) {
    // Merged against DEFAULTS so a profile exported by an older or newer build
    // arrives complete rather than missing whichever voices it predates.
    profiles.saved[name] = baselineOf(snapshot);
  }
  for (const [code, name] of Object.entries(bindings)) {
    // Only bind cars this phone has no opinion about already.
    if (!profiles.bindings[code]) profiles.bindings[code] = name;
  }
  persistProfiles();
  return { added: entries.map(([name]) => name), error: null };
}

// -- per-car profiles ------------------------------------------------------

/** Bind the car GT7 is currently reporting to a profile, or clear the binding. */
export function bindCar(code, name) {
  if (!code) return;
  if (name) profiles.bindings[code] = name;
  else delete profiles.bindings[code];
  cars.pending = null;
  persistProfiles();
}

/** The profile bound to the car being driven, if any. */
export function boundProfile(code = cars.current) {
  const name = profiles.bindings[code];
  return name && profiles.saved[name] ? name : null;
}

/**
 * Called when the car GT7 reports changes.
 *
 * Switching is automatic, with one refusal: unsaved changes are never discarded
 * to make room for a binding. Changing car happens in a menu, which is exactly
 * where tuning experiments live, and silently throwing one away because a
 * different car was selected would be the worst kind of helpfulness. The switch
 * is offered instead, and stays offered until it is taken or the work is saved.
 */
export function noteCar(code) {
  if (!code || code === cars.current) return;
  cars.current = code;

  const bound = boundProfile(code);
  if (!bound || bound === profiles.active) {
    cars.pending = null;
    return;
  }
  if (profileDirty()) {
    cars.pending = code;
    return;
  }
  loadProfile(bound);
}

/** Take a switch that was held back by unsaved changes. */
export function acceptPendingCar() {
  const bound = boundProfile(cars.pending);
  if (bound) loadProfile(bound);
  cars.pending = null;
}

export function dismissPendingCar() {
  cars.pending = null;
}
