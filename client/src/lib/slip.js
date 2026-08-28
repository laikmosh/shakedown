/**
 * Wheel slip, derived from telemetry: how fast the contact patch is sliding
 * across the road, per wheel.
 *
 *     sliding speed = wheel surface speed - ground speed
 *
 * Positive means the wheel is outrunning the car (wheelspin), negative means the
 * car is outrunning the wheel (lockup). Both scrub rubber, so the effect uses the
 * magnitude; the sign is shown in the Data tab because it tells you which one.
 *
 * ## The units problem
 *
 * Surface speed is `rps * radius`, but only if `wheel_rps` is radians per second.
 * gt-telem's docstring calls it "revolutions per second", in which case the real
 * figure is `rps * 2pi * radius` — a factor of 6.28 out. The GT7 field is widely
 * reverse-engineered as radians despite its name, and a docstring that just
 * restates a misleading field name is not evidence either way.
 *
 * Guessing wrong is not subtle: too small and the effect never fires, too large
 * and it screeches constantly. So rather than pick, this calibrates against
 * reality — during steady cruising a wheel is barely slipping, so ground speed
 * over raw wheel speed lands near 1.0 or near 6.28, and nothing in between. That
 * ratio identifies the unit outright, and the result is shown in the UI.
 */

import { intensity } from './detect.js';

export const REV_TO_RAD = 2 * Math.PI;

/** The only two physically plausible readings of the field. */
export const FACTORS = { rad: 1, rev: REV_TO_RAD };

/** Wheel surface speed in m/s, per wheel. */
export function wheelSpeeds(packet, factor) {
  return packet.wheel_rps.map(
    (rps, wheel) => Math.abs(rps) * packet.tire_radius[wheel] * factor
  );
}

/** Signed sliding speed in m/s, per wheel: + is spinning up, - is locking. */
export function slipPerWheel(packet, factor) {
  const ground = Math.abs(packet.speed);
  return wheelSpeeds(packet, factor).map((surface) => surface - ground);
}

/** The worst sliding magnitude across the four wheels, in m/s. */
export function peakSlip(packet, factor) {
  return slipPerWheel(packet, factor).reduce(
    (worst, slip) => Math.max(worst, Math.abs(slip)),
    0
  );
}

/**
 * Below this the car is manoeuvring, not driving. Slip ratio is meaningless as
 * ground speed approaches zero — a rolling stop produced ratios over 1000% in
 * real telemetry — and tyre scrub at walking pace is not something the seat
 * should report anyway.
 */
export const MIN_SPEED_MPS = 5;

/**
 * Slip as a FRACTION of road speed, which is how slip is actually defined.
 *
 * Absolute m/s cannot work as a threshold: driven wheels always turn a little
 * faster than the car under power, and that margin grows with speed. Measured
 * over a real lap, the baseline sat at a constant 4.0% of road speed while the
 * same figure in m/s ranged from under 1 to over 5 — so a fixed 1.2 m/s
 * threshold was below the noise floor at speed and screeched for 84% of a lap.
 * As a ratio the baseline is flat, so one threshold holds everywhere.
 */
export function peakSlipRatio(packet, factor) {
  const ground = Math.abs(packet.speed);
  if (ground < MIN_SPEED_MPS) return 0;
  return peakSlip(packet, factor) / ground;
}

/**
 * Spin and lockup as separate ratios, because they are separate events.
 *
 * `peakSlipRatio` takes the magnitude, which is right for one tyre-noise voice
 * and wrong for two: a wheel outrunning the car and a wheel the car is
 * outrunning arrive at opposite ends of a corner and mean opposite things to
 * the driver. Kept apart, wheelspin can be tuned as a throttle cue and lockup
 * as a braking one — and either can be muted without losing the other.
 *
 * @returns {{spin: number, lock: number}} each a fraction of road speed.
 */
export function slipSplitRatio(packet, factor) {
  const ground = Math.abs(packet.speed);
  if (ground < MIN_SPEED_MPS) return { spin: 0, lock: 0 };

  let spin = 0;
  let lock = 0;
  for (const slip of slipPerWheel(packet, factor)) {
    if (slip > spin) spin = slip;
    else if (-slip > lock) lock = -slip;
  }
  return { spin: spin / ground, lock: lock / ground };
}

/**
 * How hard to drive the effect, 0..1, from sliding speed. Below `threshold`
 * nothing happens — every wheel slips slightly under power, and tyre noise
 * should not be a permanent drone.
 */
export function slipIntensity(slipMps, threshold, full) {
  // The shared ramp, with a wide minimum span: dragging the two ends of a slip
  // range together should soften the effect, not turn tyre noise into a switch.
  return intensity(slipMps, threshold, full, 0.1);
}

const MIN_SAMPLES = 30;
const MAX_SAMPLES = 120;

/**
 * Works out which unit the telemetry is using, from packets where the car is
 * plainly not sliding: on track, up to speed, off the brakes, not flooring it,
 * and with all four wheels turning at the same rate.
 */
export function createCalibrator() {
  const samples = [];
  let factor = FACTORS.rad; // until the data says otherwise
  let confident = false;

  return {
    get factor() {
      return factor;
    },
    get confident() {
      return confident;
    },
    get unit() {
      return factor === FACTORS.rad ? 'rad/s' : 'rev/s';
    },
    get progress() {
      return Math.min(1, samples.length / MIN_SAMPLES);
    },

    observe(packet) {
      if (!packet.on_track || packet.paused) return;
      if (packet.speed < 8) return; // too slow to measure cleanly
      // Braking is excluded because all four wheels can lock together, which
      // would look like agreement. Throttle is not: a hot lap is mostly full
      // throttle, and requiring a lift would leave this uncalibrated for
      // minutes. Sustained equal spin on all four wheels above 8 m/s is not a
      // thing, and anything less is caught by the agreement check below.
      if (packet.brake > 0.02) return;

      const raw = packet.wheel_rps.map(
        (rps, wheel) => Math.abs(rps) * packet.tire_radius[wheel]
      );
      const low = Math.min(...raw);
      const high = Math.max(...raw);
      // Disagreement between wheels means something is already slipping.
      if (low <= 0 || (high - low) / high > 0.05) return;

      samples.push(packet.speed / ((low + high) / 2));
      if (samples.length > MAX_SAMPLES) samples.shift();
      if (samples.length < MIN_SAMPLES) return;

      // Median, so one odd packet cannot swing the verdict.
      const sorted = [...samples].sort((a, b) => a - b);
      const ratio = sorted[sorted.length >> 1];
      factor =
        Math.abs(ratio - FACTORS.rad) < Math.abs(ratio - FACTORS.rev)
          ? FACTORS.rad
          : FACTORS.rev;
      confident = true;
    },

    reset() {
      samples.length = 0;
      confident = false;
    },
  };
}
