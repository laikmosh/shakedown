/**
 * The parameters and the audio graph have to agree.
 *
 * Every voice in the graph reads `params[key]`, and every field it reads has to
 * exist or the voice fails in a way no test catches — a missing frequency ramps
 * an oscillator to NaN, which is silence, and silence is what half these voices
 * are supposed to be most of the time. Nothing else in the suite would notice.
 *
 * This also pins the defaults themselves, because the rule about which voices
 * start switched on is a real design decision rather than an accident of
 * whichever value was typed last: a voice ships on only when its trigger is
 * unambiguous from telemetry alone.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CHANNELS, DEFAULTS, PROFILE_GROUPS, ZONES } from '../src/lib/defaults.js';
import { GUIDE, SHARED } from '../src/lib/guide.js';
import { VOICES as UI_VOICES, METERED } from '../src/lib/voices.js';

// The graph builds an AudioContext lazily, so importing it needs no mock.
const graph = await import('../src/lib/audio/graph.js');

test('every voice in the graph has a parameter group', () => {
  for (const key of graph.EFFECTS) {
    assert.ok(DEFAULTS[key], `${key} has no defaults`);
  }
  // And nothing is a parameter group pretending to be a voice.
  // `balance` is shared by the two voices that are one measurement; `master`
  // and `duck` are shared by all of them.
  const SHARED = ['master', 'duck', 'balance'];
  const extra = PROFILE_GROUPS.filter(
    (group) => !graph.EFFECTS.includes(group) && !SHARED.includes(group)
  );
  assert.deepEqual(extra, [], `groups that are not voices: ${extra.join(', ')}`);
});

test('every voice can be muted, soloed and routed', () => {
  for (const key of graph.EFFECTS) {
    const voice = DEFAULTS[key];
    assert.equal(typeof voice.enabled, 'boolean', `${key}.enabled`);
    assert.equal(typeof voice.solo, 'boolean', `${key}.solo`);
    assert.ok(CHANNELS.includes(voice.channel), `${key}.channel is ${voice.channel}`);
    // Full level to both sides is the only default that is right for a rig with
    // one transducer wired to one channel, which is the common case.
    assert.equal(voice.channel, 'both', `${key} must default to both channels`);
    // And every voice plays on a single phone that has never heard of zones.
    assert.ok(ZONES.includes(voice.zone), `${key}.zone is ${voice.zone}`);
    assert.equal(voice.zone, 'all', `${key} must default to playing everywhere`);
  }
  assert.equal(DEFAULTS.tone.channel, 'both', 'the resonance sweep is routed too');
});

test('the balance voices are one measurement split by sign', () => {
  // Both driven from the same ratio, so they can never sound at once — which is
  // what lets them sit at different frequencies without ever colliding.
  assert.ok(DEFAULTS.understeer.threshold > 0 && DEFAULTS.oversteer.threshold > 0);
  assert.ok(DEFAULTS.understeer.full > DEFAULTS.understeer.threshold);
  assert.ok(DEFAULTS.oversteer.full > DEFAULTS.oversteer.threshold);
  // A push is a scrub you lean on; a slide is an event you catch.
  assert.ok(DEFAULTS.understeer.freq < DEFAULTS.oversteer.freq, 'push sits lower');
  assert.ok(DEFAULTS.oversteer.attackMs < DEFAULTS.understeer.attackMs, 'slide arrives faster');
  // Shipped on, because they silence themselves until the car's own neutral has
  // been measured — unlike a threshold in millimetres, which cannot.
  assert.equal(DEFAULTS.understeer.enabled, true);
  assert.equal(DEFAULTS.oversteer.enabled, true);
  assert.equal(DEFAULTS.balance.axis, 'auto', 'which axis is yaw is discoverable');
});

test('held voices carry the envelope their factory reads', () => {
  for (const key of graph.HELD_EFFECTS) {
    const voice = DEFAULTS[key];
    // Pulsed voices chop instead of holding, so they carry a rate, not an ADSR.
    const fields =
      voice.rateHz === undefined
        ? ['wave', 'freq', 'volume', 'attackMs', 'decayMs', 'sustain', 'releaseMs']
        : ['wave', 'freq', 'volume', 'rateHz'];
    for (const field of fields) {
      assert.notEqual(voice[field], undefined, `${key}.${field} is missing`);
    }
  }
});

test('the screens list the same voices the graph plays', () => {
  assert.deepEqual(
    UI_VOICES.map((v) => v.key),
    graph.EFFECTS,
    'the Tune tabs and the audio graph must not drift apart'
  );
  // The engine is the dial on the Play screen, so it is the one without a bar.
  assert.deepEqual(
    graph.EFFECTS.filter((key) => !METERED.some((v) => v.key === key)),
    ['engine']
  );
});

test('a voice ships enabled only when its trigger needs no discovery', () => {
  // On: a gear change is exact, deceleration is physics, slip has a measured
  // baseline, and the rev limit is a fraction of a number the car reports.
  for (const key of ['engine', 'impact', 'shift', 'screech', 'lockup', 'brake', 'revlimit']) {
    assert.equal(DEFAULTS[key].enabled, true, `${key} should ship on`);
  }
  // Off: road texture needs a threshold measured from your own surfaces, the
  // boost field has no documented unit, and the driver-aid bits may report a
  // setting rather than an intervention — which would pulse for a whole lap.
  for (const key of ['road', 'assist', 'boost']) {
    assert.equal(DEFAULTS[key].enabled, false, `${key} should ship off`);
  }
});

test('the rev limiter defaults to the reading that is not in doubt', () => {
  assert.equal(DEFAULTS.revlimit.source, 'rpm');
  assert.ok(DEFAULTS.revlimit.thresholdPct > 0.9, 'and to genuinely being on it');
});

test('the screech threshold clears the baseline a driven wheel always carries', () => {
  // Measured on a real lap: a steady 4% under power. Anything at or under that
  // screeches for the whole lap, which is exactly what happened once.
  assert.ok(DEFAULTS.screech.thresholdPct > 0.05, 'must sit clear of 4%');
  assert.ok(DEFAULTS.screech.fullPct > DEFAULTS.screech.thresholdPct);
  // A locking wheel has no such margin, so its threshold is allowed to sit lower.
  assert.ok(DEFAULTS.lockup.thresholdPct < DEFAULTS.screech.thresholdPct);
});

test('braking triggers above engine braking and below a real stop', () => {
  assert.ok(DEFAULTS.brake.thresholdG > 0.35, 'engine braking runs to about 0.3g');
  assert.ok(DEFAULTS.brake.thresholdG < DEFAULTS.brake.fullG);
  assert.ok(DEFAULTS.brake.fullG <= 2, 'a road car cannot reach 2g');
});

test('profiles capture the feel and leave the tuning aids alone', () => {
  // The resonance sweep is a property of the transducer bolted to the seat and
  // the test sliders are scratch values; neither changes with the car, and
  // including them would mark a profile edited for nudging a test slider.
  assert.ok(!PROFILE_GROUPS.includes('tone'));
  assert.ok(!PROFILE_GROUPS.includes('test'));
  assert.ok(PROFILE_GROUPS.includes('master'));
  for (const key of graph.EFFECTS) assert.ok(PROFILE_GROUPS.includes(key), key);
});

test('a downshift ships distinguishable from an upshift, but can be evened out', () => {
  assert.ok(DEFAULTS.shift.downLevel < 1, 'softer by default');
  assert.ok(DEFAULTS.shift.downFreqOffset < 0, 'and lower');
  assert.ok(DEFAULTS.shift.freq + DEFAULTS.shift.downFreqOffset > 15, 'never below feel');
});

test('every voice explains itself', () => {
  // A panel of eight sliders is not self-explanatory, and a voice added without
  // a description would ship as a tab full of unlabelled numbers. The panel
  // renders nothing at all when the entry is missing, so nothing else would
  // notice — which is exactly why this is a test rather than a convention.
  for (const key of graph.EFFECTS) {
    const entry = GUIDE[key];
    assert.ok(entry, `${key} has no guide entry`);
    for (const field of ['what', 'when', 'feel']) {
      assert.equal(typeof entry[field], 'string', `${key}.${field}`);
      assert.ok(entry[field].length > 30, `${key}.${field} is too thin to be useful`);
    }
    assert.ok(entry.controls?.length, `${key} lists no controls`);
    for (const [label, text] of entry.controls) {
      assert.ok(label && text, `${key} has a control with no label or no text`);
    }
  }
});

test('the shared controls are described once, not per voice', () => {
  // Solo, priority, channel and zone behave identically everywhere. Repeating
  // them twelve times is twelve places for the wording to drift apart.
  assert.ok(SHARED.length >= 4);
  const sharedLabels = SHARED.map(([label]) => label.toLowerCase());
  for (const key of graph.EFFECTS) {
    for (const [label] of GUIDE[key].controls) {
      assert.ok(
        !sharedLabels.includes(label.toLowerCase()),
        `${key} re-describes the shared control "${label}"`
      );
    }
  }
});

test('a voice that needs an extended packet says so', () => {
  // Otherwise "switched on and permanently silent" is indistinguishable from
  // broken, which is the worst way for a feature to be unavailable.
  for (const voice of UI_VOICES) {
    if (voice.needs) {
      assert.ok(GUIDE[voice.key].needs, `${voice.key} must explain what it needs`);
    }
  }
});
