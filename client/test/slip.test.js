import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  createCalibrator,
  FACTORS,
  peakSlip,
  peakSlipRatio,
  slipIntensity,
  slipPerWheel,
  wheelSpeeds,
} from '../src/lib/slip.js';

/**
 * Build a packet whose wheels turn at exactly the rate that matches `speed`
 * under the given unit, then optionally add slip to specific wheels.
 */
function packetAt(speed, { unit = 'rad', slipMps = [0, 0, 0, 0], radius = 0.32 } = {}) {
  const factor = FACTORS[unit];
  return {
    speed,
    on_track: true,
    paused: false,
    throttle: 0.3,
    brake: 0,
    tire_radius: [radius, radius, radius, radius],
    wheel_rps: slipMps.map((extra) => (speed + extra) / (radius * factor)),
  };
}

test('surface speed matches ground speed when nothing is slipping', () => {
  const packet = packetAt(50);
  for (const speed of wheelSpeeds(packet, FACTORS.rad)) {
    assert.ok(Math.abs(speed - 50) < 1e-9);
  }
  assert.ok(peakSlip(packet, FACTORS.rad) < 1e-9);
});

test('slip is signed: spinning up is positive, locking is negative', () => {
  const packet = packetAt(30, { slipMps: [0, 0, 4, 4] });
  const slip = slipPerWheel(packet, FACTORS.rad);
  assert.ok(Math.abs(slip[0]) < 1e-9, 'front wheels are gripping');
  assert.ok(Math.abs(slip[2] - 4) < 1e-9, 'rear wheels are outrunning the car');

  const locked = packetAt(30, { slipMps: [-25, -25, 0, 0] });
  assert.ok(slipPerWheel(locked, FACTORS.rad)[0] < 0, 'braking reads negative');
  // Magnitude is what matters to the effect: both scrub rubber.
  assert.ok(Math.abs(peakSlip(locked, FACTORS.rad) - 25) < 1e-9);
});

test('reading the wrong unit is off by 2pi, which is why it must be detected', () => {
  const packet = packetAt(50, { unit: 'rev' });
  const correct = wheelSpeeds(packet, FACTORS.rev)[0];
  const wrong = wheelSpeeds(packet, FACTORS.rad)[0];
  assert.ok(Math.abs(correct - 50) < 1e-9);
  assert.ok(Math.abs(wrong * 2 * Math.PI - 50) < 1e-6, 'the error is a clean factor');
});

test('normal driven-wheel slip does not count as sliding', () => {
  // Measured from a real Super Formula lap: at 60.35 m/s the fronts read 60.3
  // and the driven rears 62.6 — a permanent ~4% margin under power. An absolute
  // threshold below that screeches for the whole lap, which is what happened.
  const cruising = {
    speed: 60.35,
    tire_radius: [0.31, 0.31, 0.31, 0.31],
    // Surface speeds straight off the capture, converted back to rad/s.
    wheel_rps: [60.3, 60.4, 62.6, 62.6].map((surface) => surface / 0.31),
  };
  const ratio = peakSlipRatio(cruising, FACTORS.rad);
  assert.ok(ratio < 0.05, `baseline should read ~4%, got ${(ratio * 100).toFixed(1)}%`);
  assert.equal(slipIntensity(ratio, 0.15, 0.6), 0, 'and must be silent at the default');
});

test('genuine wheelspin still fires', () => {
  const spinning = {
    speed: 20,
    tire_radius: [0.31, 0.31, 0.31, 0.31],
    // Rears turning at twice road speed — unambiguous wheelspin.
    wheel_rps: [20, 20, 40, 40].map((v) => v / 0.31),
  };
  const ratio = peakSlipRatio(spinning, FACTORS.rad);
  assert.ok(Math.abs(ratio - 1) < 1e-6, `expected 100%, got ${ratio}`);
  assert.ok(slipIntensity(ratio, 0.15, 0.6) > 0.9, 'and should be near full strength');
});

test('slip is ignored below walking pace, where the ratio explodes', () => {
  // A rolling stop produced ratios over 1000% in real telemetry.
  const rollingStop = {
    speed: 0.3,
    tire_radius: [0.31, 0.31, 0.31, 0.31],
    wheel_rps: [16, 16, 16, 16].map((v) => v / 0.31),
  };
  assert.equal(peakSlipRatio(rollingStop, FACTORS.rad), 0, 'must not scream at a standstill');
});

test('intensity is zero below the threshold and saturates at a full slide', () => {
  assert.equal(slipIntensity(0.5, 1.2, 6), 0, 'a little slip is normal under power');
  assert.equal(slipIntensity(1.2, 1.2, 6), 0, 'exactly at the threshold is still silent');
  assert.equal(slipIntensity(6, 1.2, 6), 1);
  assert.equal(slipIntensity(50, 1.2, 6), 1, 'capped');
  const mid = slipIntensity(3.6, 1.2, 6);
  assert.ok(mid > 0.4 && mid < 0.6, `expected roughly half, got ${mid}`);
});

test('the calibrator identifies radians from steady cruising', () => {
  const cal = createCalibrator();
  for (let i = 0; i < 40; i++) cal.observe(packetAt(40, { unit: 'rad' }));
  assert.equal(cal.confident, true);
  assert.equal(cal.factor, FACTORS.rad);
  assert.equal(cal.unit, 'rad/s');
});

test('the calibrator identifies revolutions from the same evidence', () => {
  const cal = createCalibrator();
  for (let i = 0; i < 40; i++) cal.observe(packetAt(40, { unit: 'rev' }));
  assert.equal(cal.confident, true);
  assert.equal(cal.factor, FACTORS.rev);
  assert.equal(cal.unit, 'rev/s');
});

test('the calibrator refuses evidence that is not steady cruising', () => {
  const cal = createCalibrator();
  const reject = [
    { ...packetAt(40), on_track: false },
    { ...packetAt(40), paused: true },
    packetAt(3), // too slow to measure
    { ...packetAt(40), brake: 0.5 }, // all four can lock together
    packetAt(40, { slipMps: [0, 0, 6, 6] }), // wheels disagree, already sliding
  ];
  for (const packet of reject) {
    for (let i = 0; i < 40; i++) cal.observe(packet);
  }
  assert.equal(cal.confident, false, 'none of that is proof of anything');
  assert.equal(cal.factor, FACTORS.rad, 'and it stays on its default until it knows');
});

test('calibration works at full throttle, which is most of a lap', () => {
  // Regression: an earlier throttle ceiling rejected every sample from a car
  // that was actually accelerating, so the unit was never determined and the
  // effect fell back to the wrong factor — which saturates and screeches non-stop.
  const cal = createCalibrator();
  for (let i = 0; i < 40; i++) {
    cal.observe({ ...packetAt(40, { unit: 'rev' }), throttle: 0.85 });
  }
  assert.equal(cal.confident, true, 'a car at full throttle is still measurable');
  assert.equal(cal.factor, FACTORS.rev);
});

test('one odd packet cannot swing the verdict', () => {
  const cal = createCalibrator();
  for (let i = 0; i < 40; i++) {
    // A single wild reading among clean ones, which the median must absorb.
    cal.observe(i === 20 ? packetAt(40, { unit: 'rev' }) : packetAt(40, { unit: 'rad' }));
  }
  assert.equal(cal.factor, FACTORS.rad);
});
