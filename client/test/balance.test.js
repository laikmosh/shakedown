/**
 * Cornering balance tests.
 *
 * The failure this guards against is the one the tyre screech already had once:
 * a reference that every real car sits permanently on the wrong side of, so the
 * effect never stops. Balance is measured against the car's own neutral rather
 * than a textbook, and these pin that down — including that a car which
 * understeers steadily reads as NEUTRAL, because steady understeer is what
 * every car does and is not something to feel.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  balanceAvailable,
  balanceRatio,
  balanceSplit,
  createBalanceCalibrator,
  steering,
} from '../src/lib/balance.js';

const WHEELBASE = 2.6;

/**
 * A cornering packet. `grip` is how closely the car follows the steering: 1 is
 * the kinematic ideal, and a real car sits below it.
 */
function corner({
  steer = 0.05,
  speed = 40,
  grip = 0.8,
  yaw = null,
  axis = 1,
  brake = 0,
} = {}) {
  const angvel = [0, 0, 0];
  // A little unrelated motion on the other axes, so picking yaw is a real choice.
  angvel[(axis + 1) % 3] = 0.03;
  angvel[(axis + 2) % 3] = -0.02;
  angvel[axis] = yaw ?? (steer * speed * grip) / WHEELBASE;
  return {
    on_track: true,
    paused: false,
    speed,
    brake,
    steer,
    angvel,
  };
}

function calibrate(cal, packets, slip = 0) {
  for (const p of packets) cal.observe(p, slip);
  return cal;
}

/** A steady lap of left and right corners at one balance. */
function lap({ grip = 0.8, axis = 1, count = 140 } = {}) {
  return Array.from({ length: count }, (_, i) =>
    corner({ steer: i % 2 ? 0.05 : -0.04, grip, axis })
  );
}

test('steering comes from the front wheels when the packet has them', () => {
  assert.equal(steering({ steer: 0.9, wheel_angle: [0.06, 0.04] }), 0.05);
  assert.equal(steering({ steer: 0.9 }), 0.9, 'otherwise the wheel rotation');
  assert.equal(steering({}), null, 'and packet A carries neither');
});

test('balance needs steering and yaw, and says so rather than guessing', () => {
  assert.equal(balanceAvailable({ steer: 0.1, angvel: [0, 0, 0] }), true);
  assert.equal(balanceAvailable({ angvel: [0, 0, 0] }), false, 'no steering');
  assert.equal(balanceAvailable({ steer: 0.1 }), false, 'no yaw');
  // Which is what packet A is, and it must produce no reading at all.
  assert.equal(balanceRatio({ speed: 40 }, 'y', 0.3, 15), null);
});

test('the calibrator finds which axis is yaw', () => {
  for (const axis of [0, 1, 2]) {
    const cal = calibrate(createBalanceCalibrator(), lap({ axis }));
    assert.equal(cal.confident, true, `axis ${axis} should calibrate`);
    assert.equal(cal.axis, ['x', 'y', 'z'][axis], 'must track the steering');
  }
});

test('steady understeer calibrates as neutral, and stays silent', () => {
  // The whole point. A car that always turns 20% less than the ideal is just a
  // car; if that read as understeer the effect would run for the entire lap.
  const cal = calibrate(createBalanceCalibrator(), lap({ grip: 0.8 }));
  const ratio = balanceRatio(corner({ grip: 0.8 }), cal.axis, cal.k, 15);
  assert.ok(Math.abs(ratio - 1) < 0.02, `expected neutral, got ${ratio}`);
  const split = balanceSplit(ratio);
  assert.ok(split.understeer < 0.03 && split.oversteer < 0.03);
});

test('losing the front reads as understeer, gaining the rear as oversteer', () => {
  const cal = calibrate(createBalanceCalibrator(), lap({ grip: 0.8 }));

  // Same steering, same speed, but the car has stopped following: understeer.
  const push = balanceSplit(balanceRatio(corner({ grip: 0.4 }), cal.axis, cal.k, 15));
  assert.ok(push.understeer > 0.4, `expected understeer, got ${push.understeer}`);
  assert.equal(push.oversteer, 0);

  // Rotating faster than asked: oversteer.
  const slide = balanceSplit(balanceRatio(corner({ grip: 1.3 }), cal.axis, cal.k, 15));
  assert.ok(slide.oversteer > 0.5, `expected oversteer, got ${slide.oversteer}`);
  assert.equal(slide.understeer, 0);
});

test('a spin rotates against the steering and saturates understeer, not oversteer', () => {
  const cal = calibrate(createBalanceCalibrator(), lap({ grip: 0.8 }));
  // Steering left while yawing right: the ratio goes negative, which must not
  // be read as "turning a lot" by a comparison that took the magnitude.
  const ratio = balanceRatio(corner({ steer: 0.05, yaw: -0.4 }), cal.axis, cal.k, 15);
  assert.ok(ratio < 0, `opposite rotation must be signed, got ${ratio}`);
  const split = balanceSplit(ratio);
  assert.equal(split.understeer, 1, 'saturated');
  assert.equal(split.oversteer, 0);
});

test('the steering unit cancels out, so packet B and packet C agree', () => {
  // Packet C reports front wheel angle; packet B reports the steering wheel,
  // about fifteen times bigger. Calibration absorbs the ratio — without that,
  // one of the two would be permanently and wildly wrong.
  const RATIO = 15;
  const asWheel = (p) => ({ ...p, steer: p.steer * RATIO });

  const calC = calibrate(createBalanceCalibrator(), lap({ grip: 0.8 }));
  const calB = calibrate(createBalanceCalibrator(), lap({ grip: 0.8 }).map(asWheel));

  const push = corner({ grip: 0.4 });
  const fromC = balanceRatio(push, calC.axis, calC.k, 15);
  const fromB = balanceRatio(asWheel(push), calB.axis, calB.k, 15);
  assert.ok(Math.abs(fromC - fromB) < 1e-6, `${fromC} vs ${fromB}`);
});

test('nothing is read where the question is meaningless', () => {
  const cal = calibrate(createBalanceCalibrator(), lap());
  const read = (p) => balanceRatio(p, cal.axis, cal.k, 15);

  assert.equal(read(corner({ speed: 3 })), null, 'parked');
  assert.equal(read(corner({ steer: 0 })), null, 'dead straight');
  // Barely turning at low speed: the reference yaw is tiny and the ratio would
  // explode, which is the same trap slip ratio falls into at a rolling stop.
  assert.equal(read(corner({ steer: 0.001, speed: 16 })), null);
  assert.equal(balanceRatio(corner(), 'y', 0, 15), null, 'uncalibrated');
});

test('the calibrator refuses evidence that is not steady cornering', () => {
  const reject = [
    lap({ count: 200 }).map((p) => ({ ...p, on_track: false })),
    lap({ count: 200 }).map((p) => ({ ...p, paused: true })),
    lap({ count: 200 }).map((p) => ({ ...p, speed: 4 })),
    lap({ count: 200 }).map((p) => ({ ...p, brake: 0.5 })),
    Array.from({ length: 200 }, () => corner({ steer: 0 })),
  ];
  for (const packets of reject) {
    assert.equal(calibrate(createBalanceCalibrator(), packets).confident, false);
  }
  // And a lap spent sliding teaches it nothing, because a slide is the thing
  // this is supposed to be measuring the departure from.
  assert.equal(calibrate(createBalanceCalibrator(), lap({ count: 200 }), 0.5).confident, false);
});

test('one twitch of the wheel cannot redefine neutral', () => {
  const cal = createBalanceCalibrator();
  const packets = lap({ grip: 0.8, count: 200 });
  packets[100] = corner({ grip: 4 }); // a single wild frame
  calibrate(cal, packets);
  const ratio = balanceRatio(corner({ grip: 0.8 }), cal.axis, cal.k, 15);
  assert.ok(Math.abs(ratio - 1) < 0.05, `median must absorb it, got ${ratio}`);
});
