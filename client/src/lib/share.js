/**
 * Sending a tuning to someone else, and taking one in.
 *
 * Tuning profiles are the thing this project's neighbouring community trades
 * most — whole forum threads exist for nothing but swapping them — and until
 * now an evening's work could not leave the phone it was made on.
 *
 * The rule that matters is on the way in: **importing can add profiles and can
 * never cost you one.** A name that collides is renamed rather than replacing
 * what is already there, because the alternative is that pasting a stranger's
 * "Race" silently destroys yours, and nothing about the gesture warns you.
 * Plain functions so that rule is testable without a Svelte build.
 */

/** Marks an exported document, so pasting something else fails clearly. */
export const EXPORT_TAG = 'gt7-haptics/profiles';

/**
 * Build the shareable document.
 *
 * Car bindings travel with the profiles, because a profile named for a car is
 * not much use without knowing which car that was — but only the bindings whose
 * profile is actually included, or the recipient gets dangling references.
 */
export function buildExport(saved, bindings, names = null) {
  const chosen = names ?? Object.keys(saved).sort();
  const out = {};
  for (const name of chosen) {
    if (saved[name]) out[name] = saved[name];
  }
  const kept = {};
  for (const [code, name] of Object.entries(bindings ?? {})) {
    if (out[name]) kept[code] = name;
  }
  return { tag: EXPORT_TAG, version: 1, saved: out, bindings: kept };
}

/**
 * Work out what an incoming document would add, without applying anything.
 *
 * Returns the renames it would make, so the caller can write them and report
 * them. Keeping the decision separate from the writing is what lets this be
 * tested against the rule it exists to enforce.
 *
 * @returns {{entries: Array<[string, object]>, bindings: object, error: string|null}}
 */
export function planImport(doc, existing) {
  if (!doc || doc.tag !== EXPORT_TAG || typeof doc.saved !== 'object' || !doc.saved) {
    return {
      entries: [],
      bindings: {},
      error: 'That does not look like exported gt7-haptics profiles.',
    };
  }

  const entries = [];
  const renamed = {};
  const taken = new Set(Object.keys(existing));
  for (const [name, snapshot] of Object.entries(doc.saved)) {
    if (!snapshot || typeof snapshot !== 'object') continue;
    let target = name;
    let n = 2;
    // `taken` rather than `existing`, so two incoming profiles that would land
    // on the same new name cannot collide with each other either.
    while (taken.has(target)) target = `${name} (${n++})`;
    taken.add(target);
    renamed[name] = target;
    entries.push([target, snapshot]);
  }

  const bindings = {};
  for (const [code, name] of Object.entries(doc.bindings ?? {})) {
    if (renamed[name]) bindings[code] = renamed[name];
  }

  return {
    entries,
    bindings,
    error: entries.length ? null : 'Nothing in there to import.',
  };
}
