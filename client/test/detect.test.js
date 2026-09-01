/**
 * Detector tests. These encode the rules that decide whether the rig thumps, so
 * they are worth pinning down: every one of these cases is something that either
 * fires a phantom effect or silently eats a real one.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  comparable,
  createBoostTracker,
  createCrashTracker,
  createDecelTracker,
  createRealtimeTracker,
  createTextureTracker,
  detectImpacts,
  detectShift,
  driving,
  intensity,
  MAX_PACKET_GAP_MS,
  suspensionRms,
} from '../src/lib/detect.js';

const FRAME = 1 / 60;

/** Build a packet; `t` is in seconds, matching the wire protocol. */
function pkt(seq, over = {}) {
  return {
    seq,
    t: 1000 + seq * FRAME,
    on_track: true,
    paused: false,
    rpm: 4000,
    rpm_max: 8000,
    gear: 3,
    speed: 40,
    throttle: 0.5,
    brake: 0,
    susp: [0.08, 0.08, 0.085, 0.085],
    ...over,
  };
}

test('nothing fires on the first packet of a session', () => {
  assert.equal(detectShift(null, pkt(1, { gear: 4 })), null);
  assert.deepEqual(detectImpacts(null, pkt(1), 1.5), []);
});

test('a gear change between consecutive packets thumps', () => {
  assert.equal(detectShift(pkt(1, { gear: 3 }), pkt(2, { gear: 4 })), 'up');
});

test('the direction is reported, because the two do not feel alike', () => {
  assert.equal(detectShift(pkt(1, { gear: 5 }), pkt(2, { gear: 4 })), 'down');
  assert.equal(detectShift(pkt(1, { gear: 2 }), pkt(2, { gear: 3 })), 'up');
  // Truthiness is what callers actually branch on, so nothing may be falsy.
  assert.ok(detectShift(pkt(1, { gear: 5 }), pkt(2, { gear: 4 })));
});

test('a shift still fires after a dropped packet', () => {
  // §4.2: a drop costs ~16ms of detection delay, never a missed thump.
  const prev = pkt(1, { gear: 3 });
  const cur = { ...pkt(3, { gear: 4 }), t: prev.t + 2 * FRAME };
  assert.equal(detectShift(prev, cur), 'up');
});

test('dropping into neutral is silent, engaging any gear is not', () => {
  assert.equal(detectShift(pkt(1, { gear: 3 }), pkt(2, { gear: 0 })), null);
  assert.equal(detectShift(pkt(1, { gear: 0 }), pkt(2, { gear: 1 })), 'up');
  // Reverse is a real engagement and has a real clunk.
  assert.equal(detectShift(pkt(1, { gear: 0 }), pkt(2, { gear: -1 })), 'down');
});

test('no effects while paused or off track', () => {
  assert.equal(detectShift(pkt(1, { gear: 3 }), pkt(2, { gear: 4, paused: true })), null);
  assert.equal(detectShift(pkt(1, { gear: 3 }), pkt(2, { gear: 4, on_track: false })), null);
  assert.deepEqual(
    detectImpacts(pkt(1), pkt(2, { susp: [0.09, 0.08, 0.085, 0.085], on_track: false }), 1.5),
    []
  );
  assert.equal(driving(pkt(1, { on_track: false })), false);
});

test('a long gap suppresses everything — state may have teleported', () => {
  const prev = pkt(1, { gear: 3 });
  const cur = { ...pkt(2, { gear: 5 }), t: prev.t + (MAX_PACKET_GAP_MS + 50) / 1000 };
  assert.equal(comparable(prev, cur), false);
  assert.equal(detectShift(prev, cur), null);
  assert.deepEqual(detectImpacts(prev, { ...cur, susp: [0.2, 0.08, 0.085, 0.085] }, 1.5), []);
});

test('out-of-order and duplicate packets are ignored', () => {
  assert.equal(comparable(pkt(5), pkt(4)), false);
  assert.equal(comparable(pkt(5), pkt(5)), false);
});

test('impacts trigger per wheel above threshold, scaled by delta', () => {
  const prev = pkt(1, { susp: [0.08, 0.08, 0.085, 0.085] });
  // FL moves 3mm, RL moves 2mm, the others hold.
  const cur = pkt(2, { susp: [0.083, 0.08, 0.087, 0.085] });
  const hits = detectImpacts(prev, cur, 1.5);
  assert.deepEqual(
    hits.map((h) => h.wheel),
    [0, 2]
  );
  assert.ok(Math.abs(hits[0].deltaMm - 3) < 1e-6);
  // Compression and extension both count — a kerb does both.
  assert.equal(detectImpacts(prev, pkt(2, { susp: [0.076, 0.08, 0.085, 0.085] }), 1.5).length, 1);
  // Below threshold stays quiet.
  assert.deepEqual(detectImpacts(prev, pkt(2, { susp: [0.0805, 0.08, 0.085, 0.085] }), 1.5), []);
});

test('realtime tracker ignores ordinary jitter', () => {
  const tracker = createRealtimeTracker();
  // A steady 60Hz stream, with one packet arriving early after a brief stall.
  for (let i = 0; i < 20; i++) assert.equal(tracker.update(16.7, 16.7), false);
  assert.equal(tracker.update(4, 16.7), false, 'a single early packet must not trip it');
  for (let i = 0; i < 5; i++) tracker.update(16.7, 16.7);
  assert.equal(tracker.replaying, false);
});

test('realtime tracker trips while a backlog drains, then recovers', () => {
  const tracker = createRealtimeTracker();
  for (let i = 0; i < 20; i++) tracker.update(16.7, 16.7);

  // A drained backlog: packets 16.7ms apart arriving 0.5ms apart.
  let tripped = false;
  for (let i = 0; i < 20; i++) tripped = tracker.update(0.5, 16.7) || tripped;
  assert.equal(tripped, true, 'must detect that we are replaying history');
  assert.equal(tracker.replaying, true);

  // Once the burst is over it must let effects through again.
  for (let i = 0; i < 30; i++) tracker.update(16.7, 16.7);
  assert.equal(tracker.replaying, false, 'must recover once real time resumes');
});

// -- deceleration, texture and boost ---------------------------------------

/** Roll a tracker forward over a series of packets, returning its last reading. */
function run(tracker, packets) {
  let out = 0;
  for (let i = 1; i < packets.length; i++) out = tracker.update(packets[i - 1], packets[i]);
  return out;
}

/** A run of packets at 60Hz following a speed profile. */
function stream(speeds, over = {}) {
  return speeds.map((speed, i) => pkt(i + 1, { speed, ...over }));
}

test('deceleration is measured in g, and only while slowing', () => {
  const tracker = createDecelTracker();
  // 1g is 9.81 m/s^2, which at 60Hz is 0.1635 m/s per packet.
  const step = 9.80665 / 60;
  const braking = stream(Array.from({ length: 40 }, (_, i) => 50 - i * step));
  const g = run(tracker, braking);
  assert.ok(Math.abs(g - 1) < 0.02, `expected about 1g, got ${g}`);

  // Accelerating is not braking, and must not read as a negative rumble.
  const pulling = stream(Array.from({ length: 40 }, (_, i) => 20 + i * step));
  assert.equal(run(createDecelTracker(), pulling), 0);
});

test('a steady speed reads as no deceleration, rounding and all', () => {
  // Regression: clamping each sample before smoothing let the rounding noise of
  // a constant speed average upward and invent a permanent braking rumble.
  const tracker = createDecelTracker();
  const jittery = stream([40, 40.001, 40, 39.999, 40, 40.001, 40, 39.999, 40, 40]);
  assert.ok(run(tracker, jittery) < 0.02, 'a cruising car is not braking');
});

test('deceleration resets across a gap rather than reading the teleport', () => {
  const tracker = createDecelTracker();
  run(tracker, stream([50, 49.8, 49.6, 49.4]));
  const prev = pkt(1, { speed: 50 });
  const far = { ...pkt(2, { speed: 5 }), t: prev.t + (MAX_PACKET_GAP_MS + 50) / 1000 };
  assert.equal(tracker.update(prev, far), 0, 'a track load is not a 45 m/s stop');
});

test('road texture is the RMS of all four wheels, not the worst one', () => {
  const prev = pkt(1, { susp: [0.08, 0.08, 0.08, 0.08] });
  // One wheel over a kerb: a big peak, but three wheels are still.
  const kerb = pkt(2, { susp: [0.088, 0.08, 0.08, 0.08] });
  // All four over coarse tarmac: a smaller peak, but everything is moving.
  const coarse = pkt(2, { susp: [0.083, 0.077, 0.083, 0.077] });

  assert.ok(Math.abs(suspensionRms(prev, kerb) - 4) < 1e-9, 'sqrt(64/4) = 4');
  assert.ok(Math.abs(suspensionRms(prev, coarse) - 3) < 1e-9, 'sqrt(36/4) = 3');
});

test('texture smooths, so one bump is not a surface', () => {
  const level = (seq, height) => pkt(seq, { susp: [height, height, height, height] });

  // One 10mm jolt out of nowhere: real, but it is an impact, not a surface.
  const single = createTextureTracker().update(level(1, 0.08), level(2, 0.09));
  assert.ok(single < 2, `a single 10mm bump must not read as 10mm of surface: ${single}`);

  // Sustained movement of the same size does build up to it, though — which is
  // exactly the difference between a kerb strike and coarse tarmac.
  const rough = createTextureTracker();
  let last = 0;
  for (let seq = 1; seq <= 60; seq++) {
    last = rough.update(level(seq, seq % 2 ? 0.08 : 0.09), level(seq + 1, seq % 2 ? 0.09 : 0.08));
  }
  assert.ok(last > 8, `sustained movement should approach its real value: ${last}`);
});

test('the turbo dump fires on the lift, sized by the boost that had built', () => {
  const tracker = createBoostTracker();
  const turbo = (throttle, boost, seq) =>
    pkt(seq, { throttle, boost, turbo: true });

  // Idle first, so the car's own off-throttle floor is learned.
  let seq = 1;
  let out = 0;
  out = tracker.update(turbo(0, 1.0, seq), turbo(0, 1.0, ++seq));
  assert.equal(out, 0, 'nothing happens while coasting');

  // On the throttle, boost builds.
  for (const boost of [1.1, 1.4, 1.8, 1.9]) {
    out = tracker.update(turbo(0.9, boost - 0.1, seq), turbo(0.9, boost, ++seq));
    assert.equal(out, 0, 'nothing fires while it is still building');
  }

  // Throttle shuts: the rise above the floor is what dumps.
  out = tracker.update(turbo(0.9, 1.9, seq), turbo(0, 1.2, ++seq));
  assert.ok(Math.abs(out - 0.9) < 1e-9, `expected a 0.9 rise, got ${out}`);

  // And it does not fire twice for one lift.
  assert.equal(tracker.update(turbo(0, 1.2, seq), turbo(0, 1.05, ++seq)), 0);
});

test('a naturally aspirated car never dumps', () => {
  const tracker = createBoostTracker();
  const na = (throttle, seq) => pkt(seq, { throttle, boost: 0, turbo: false });
  tracker.update(na(0.9, 1), na(0.9, 2));
  assert.equal(tracker.update(na(0.9, 2), na(0, 3)), 0, 'no turbo, no wastegate');
});

test('the shared intensity ramp is flat below, linear across, capped above', () => {
  assert.equal(intensity(0.2, 0.5, 1.5), 0);
  assert.equal(intensity(0.5, 0.5, 1.5), 0, 'exactly at the threshold is still silent');
  assert.equal(intensity(1.5, 0.5, 1.5), 1);
  assert.equal(intensity(99, 0.5, 1.5), 1, 'capped');
  assert.ok(Math.abs(intensity(1.0, 0.5, 1.5) - 0.5) < 1e-9);
  // Dragging both ends together must not divide by zero.
  assert.equal(intensity(1, 1, 1), 0);
  assert.equal(intensity(2, 1, 1), 1);
});

// -- crash tracker ----------------------------------------------------------

const G = 9.80665;

/** Drive the tracker through a run of packets; returns every non-zero hit. */
function crashRun(tracker, overs, thresholdG = 2) {
  const hits = [];
  let prev = null;
  overs.forEach((over, i) => {
    const cur = pkt(i + 1, over);
    const hit = tracker.update(prev, cur, thresholdG);
    if (hit > 0) hits.push(hit);
    prev = cur;
  });
  return hits;
}

test('a wall fires one hit, graded by the peak jolt, not the first sample', () => {
  const tracker = createCrashTracker();
  // Cruising, then the accelerometer steps to -3g and on to -7g before the car
  // comes off the wall. One hit, and it must carry the 4g frame, not the 3g one.
  const hits = crashRun(tracker, [
    { surge: 0 },
    { surge: 0 },
    { surge: -3 * G },
    { surge: -7 * G },
    { surge: -1 * G },
    { surge: 0 },
  ]);
  assert.equal(hits.length, 1, `expected one hit, got ${hits.length}`);
  assert.ok(Math.abs(hits[0] - 4) < 0.05, `peak frame was 4g, got ${hits[0]}`);
});

test('contact ending is not a second crash', () => {
  const tracker = createCrashTracker();
  // The step back from -6g to 0 is as sharp as the arrival, but the magnitude
  // is falling — letting go of the wall must not thump again.
  const hits = crashRun(tracker, [
    { surge: 0 },
    { surge: 0 },
    { surge: -6 * G },
    { surge: -6 * G },
    { surge: 0 },
    { surge: 0 },
    { surge: 0 },
  ]);
  assert.equal(hits.length, 1);
});

test('braking and cornering, however hard, never read as a crash', () => {
  const tracker = createCrashTracker();
  // 0 to 2g of braking over ten frames — a full stand-on-the-pedal stop in a
  // downforce car, arriving at 0.2g per frame.
  const ramp = Array.from({ length: 12 }, (_, i) => ({
    surge: -Math.min(2, i * 0.2) * G,
  }));
  // ...then held, then released: nothing anywhere in it.
  const hits = crashRun(tracker, [...ramp, { surge: -2 * G }, { surge: 0 }]);
  assert.deepEqual(hits, []);
});

test('a hit while already cornering at 3g still registers', () => {
  const tracker = createCrashTracker();
  const hits = crashRun(tracker, [
    { surge: 0, sway: 3 * G },
    { surge: 0, sway: 3 * G },
    { surge: -5 * G, sway: 2 * G },
    { surge: -5 * G, sway: 2 * G },
  ]);
  assert.equal(hits.length, 1);
});

test('a second, separate bang fires again', () => {
  const tracker = createCrashTracker();
  const bang = [{ surge: -5 * G }, { surge: -5 * G }, { surge: 0 }, { surge: 0 }];
  const hits = crashRun(tracker, [{ surge: 0 }, { surge: 0 }, ...bang, ...bang]);
  assert.equal(hits.length, 2, 'a bounce into a second wall is a second hit');
});

test('without an accelerometer a crash is read from road speed', () => {
  const tracker = createCrashTracker();
  // Packet A: no surge field at all. 40 m/s into a wall over two frames.
  const hits = crashRun(tracker, [
    { speed: 40 },
    { speed: 40 },
    { speed: 40 },
    { speed: 15 },
    { speed: 2 },
    { speed: 2 },
  ]);
  assert.equal(hits.length, 1);
  assert.ok(hits[0] > 10, `a real shunt reads huge in g, got ${hits[0]}`);
});

test('the crash tracker resets across a stream gap', () => {
  const tracker = createCrashTracker();
  const prev = pkt(1, { surge: 0 });
  tracker.update(null, prev, 2);
  // A teleport-length gap: state is meaningless, nothing may fire off it.
  const cur = { ...pkt(2, { surge: -8 * G }), t: prev.t + (MAX_PACKET_GAP_MS + 50) / 1000 };
  assert.equal(tracker.update(prev, cur, 2), 0);
  assert.equal(tracker.joltG, 0);
});
