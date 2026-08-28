/**
 * Profile sharing tests.
 *
 * One rule carries all the weight: importing may add profiles and may never
 * destroy one. Pasting a stranger's tuning is a gesture with no undo and no
 * warning attached, so a name collision has to rename rather than replace.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buildExport, EXPORT_TAG, planImport } from '../src/lib/share.js';

const mine = {
  Race: { master: { volume: 0.8 } },
  Wet: { master: { volume: 0.5 } },
};

test('an export carries the profiles and the bindings that point at them', () => {
  const doc = buildExport(mine, { 1234: 'Race', 9999: 'Deleted' });
  assert.equal(doc.tag, EXPORT_TAG);
  assert.deepEqual(Object.keys(doc.saved).sort(), ['Race', 'Wet']);
  assert.deepEqual(doc.bindings, { 1234: 'Race' });
});

test('a binding whose profile is not being sent is dropped, not dangling', () => {
  const doc = buildExport(mine, { 1234: 'Race', 5678: 'Wet' }, ['Race']);
  assert.deepEqual(Object.keys(doc.saved), ['Race']);
  assert.deepEqual(doc.bindings, { 1234: 'Race' }, 'Wet is not in this export');
});

test('importing adds, and a clash renames rather than replacing', () => {
  const incoming = buildExport({ Race: { master: { volume: 0.1 } } }, {});
  const { entries, error } = planImport(incoming, mine);
  assert.equal(error, null);
  assert.deepEqual(entries.map(([name]) => name), ['Race (2)']);
  // The value that came in is theirs; mine is untouched because the name moved.
  assert.deepEqual(entries[0][1], { master: { volume: 0.1 } });
});

test('a run of clashes keeps counting rather than colliding again', () => {
  const existing = { Race: {}, 'Race (2)': {}, 'Race (3)': {} };
  const { entries } = planImport(buildExport({ Race: { a: 1 } }, {}), existing);
  assert.deepEqual(entries.map(([name]) => name), ['Race (4)']);
});

test('two incoming profiles cannot land on the same name as each other', () => {
  // Both would rename to "Race (2)" if the plan only checked what already
  // existed, and the second would silently eat the first.
  const incoming = {
    tag: EXPORT_TAG,
    version: 1,
    saved: { Race: { a: 1 }, 'Race (2)': { a: 2 } },
    bindings: {},
  };
  const { entries } = planImport(incoming, { Race: {} });
  const names = entries.map(([name]) => name);
  assert.equal(new Set(names).size, names.length, `duplicate targets: ${names}`);
  assert.ok(!names.includes('Race'), 'must not overwrite the existing one');
});

test('bindings follow the rename', () => {
  const incoming = buildExport({ Race: { a: 1 } }, { 1234: 'Race' });
  const { entries, bindings } = planImport(incoming, mine);
  assert.deepEqual(entries.map(([n]) => n), ['Race (2)']);
  assert.deepEqual(bindings, { 1234: 'Race (2)' }, 'or it would point at my Race');
});

test('anything that is not an export is refused with a reason', () => {
  for (const junk of [null, {}, { tag: 'something-else', saved: {} }, { tag: EXPORT_TAG }]) {
    const { entries, error } = planImport(junk, mine);
    assert.deepEqual(entries, []);
    assert.ok(error, `must explain itself for ${JSON.stringify(junk)}`);
  }
  // Valid shape, nothing usable inside.
  const empty = planImport({ tag: EXPORT_TAG, saved: {} }, mine);
  assert.equal(empty.entries.length, 0);
  assert.match(empty.error, /Nothing/);
});

test('a round trip through JSON preserves everything', () => {
  const doc = buildExport(mine, { 1234: 'Race' });
  const { entries, bindings, error } = planImport(JSON.parse(JSON.stringify(doc)), {});
  assert.equal(error, null);
  assert.deepEqual(entries.map(([n]) => n).sort(), ['Race', 'Wet']);
  assert.deepEqual(bindings, { 1234: 'Race' });
});

test('planning writes nothing, so a refused import cannot half-apply', () => {
  const before = JSON.stringify(mine);
  planImport(buildExport({ Race: { a: 1 } }, {}), mine);
  planImport({ nonsense: true }, mine);
  assert.equal(JSON.stringify(mine), before);
});
