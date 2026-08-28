/**
 * Cornering balance: is the car turning less than you asked, or more?
 *
 * This is the effect SimHub's community rates highest and the one this project
 * could not build, because packet A carries no steering input at all. Packet B
 * does, so it is buildable now — and the point of this module is that it is
 * *measured* rather than invented, which is the only reason it is here.
 *
 * ## The reference
 *
 *     yaw_reference = steering * speed / wheelbase
 *
 * is the bicycle model: how fast a car should rotate for a given steering angle
 * at a given speed. Comparing real yaw against it gives balance directly —
 * except that the model is kinematic, so it assumes no slip anywhere, and every
 * real car understeers to some degree at every speed. Used raw it reports
 * permanent understeer, which is the same failure the tyre screech had when its
 * threshold sat under the 4% slip a driven wheel always carries.
 *
 * So the reference is not a formula, it is a measurement:
 *
 *     k = yaw / (steering * speed)
 *
 * is a constant for a given car while it is behaving neutrally, and it quietly
 * absorbs both the steering ratio and that car's own understeer gradient.
 * Calibrating `k` against real cornering and then reporting deviation from it
 * means the effect fires on *this car being unlike itself*, which is what a
 * driver actually feels, rather than on it being unlike a textbook.
 *
 * A useful consequence: because `k` absorbs the steering ratio, the steering
 * figure does not have to be in any particular unit. Packet C reports the front
 * wheel angle in radians and packet B reports the steering wheel rotation —
 * roughly fifteen times larger — and calibration makes the two equivalent
 * without ever knowing which one it was given.
 *
 * ## Which axis is yaw
 *
 * GT7 ships three angular velocities and does not say which is which. Rather
 * than guess, the calibrator picks the axis whose rotation tracks the steering:
 * turn the wheel one way and exactly one of the three consistently changes sign
 * with it. That is decided from the same window of driving as `k`.
 */

/** Below this the reference yaw is too small for the ratio to mean anything. */
const MIN_REFERENCE = 0.05; // rad/s

/** Samples of genuine cornering needed before a verdict. */
const MIN_SAMPLES = 90;
const MAX_SAMPLES = 400;

export const AXES = ['x', 'y', 'z'];

/** Steering, in whatever unit the packet carries it. Null when it carries none. */
export function steering(packet) {
  // Front wheel angle when the console sends it — the physically right figure,
  // and already an average of left and right. Otherwise the steering wheel's
  // own rotation, which differs by the steering ratio and is made equivalent by
  // calibration.
  if (packet.wheel_angle) {
    return (packet.wheel_angle[0] + packet.wheel_angle[1]) / 2;
  }
  return packet.steer ?? null;
}

/** Whether this packet carries enough for balance to be computed at all. */
export function balanceAvailable(packet) {
  return steering(packet) !== null && Array.isArray(packet.angvel);
}

/**
 * How far from neutral the car is, as a signed ratio.
 *
 * 1 is neutral, below 1 is understeer, above 1 is oversteer. Returns null
 * whenever the question is meaningless — parked, straight, or uncalibrated —
 * rather than a number the caller would have to know to ignore.
 */
export function balanceRatio(packet, axis, k, minSpeed) {
  if (!k || !balanceAvailable(packet)) return null;
  const speed = Math.abs(packet.speed);
  if (speed < minSpeed) return null;

  const steer = steering(packet);
  const reference = steer * speed * k;
  if (Math.abs(reference) < MIN_REFERENCE) return null;

  const yaw = packet.angvel[AXES.indexOf(axis)] ?? 0;
  // Signed division, so a car rotating the *opposite* way to the steering —
  // a spin — comes out negative rather than looking like heavy understeer.
  return yaw / reference;
}

/**
 * Split a balance ratio into the two things it can mean.
 *
 * Understeer saturates at 1 (no rotation at all, or rotating the wrong way);
 * oversteer is open-ended and left for the caller's range to cap.
 */
export function balanceSplit(ratio) {
  if (ratio === null) return { understeer: 0, oversteer: 0 };
  if (ratio < 1) return { understeer: Math.min(1, 1 - ratio), oversteer: 0 };
  return { understeer: 0, oversteer: ratio - 1 };
}

/**
 * Works out which axis is yaw, and what neutral looks like for this car.
 *
 * Both come from the same evidence: packets where the car is plainly cornering
 * under control — up to speed, steering meaningfully, not braking, and not
 * already sliding. What it must never learn from is a slide, because the whole
 * point is to have a reference that a slide departs from.
 */
export function createBalanceCalibrator({
  minSpeed = 15,
  minSteer = 0.01,
  maxSlip = 0.12,
} = {}) {
  /** Running correlation of each axis against the steering command. */
  const correlation = [0, 0, 0];
  let samples = [];
  let axis = 'y'; // the usual convention, until the data says otherwise
  let k = 0;
  let confident = false;

  return {
    get axis() {
      return axis;
    },
    get k() {
      return k;
    },
    get confident() {
      return confident;
    },
    get progress() {
      return Math.min(1, samples.length / MIN_SAMPLES);
    },

    /**
     * @param packet the wire packet
     * @param slipRatio worst wheel slip right now, so slides are excluded
     */
    observe(packet, slipRatio) {
      if (!packet.on_track || packet.paused) return;
      if (!balanceAvailable(packet)) return;
      const speed = Math.abs(packet.speed);
      if (speed < minSpeed) return;
      if (packet.brake > 0.05) return; // weight transfer, not steady cornering
      if (slipRatio > maxSlip) return; // already sliding; nothing to learn here

      const steer = steering(packet);
      if (Math.abs(steer) < minSteer) return; // going straight teaches nothing

      // Which axis is yaw: the one that consistently rotates with the steering.
      // Summed as a signed product, so an axis that merely wobbles averages to
      // nothing while the real one accumulates.
      for (let i = 0; i < 3; i++) {
        correlation[i] += (packet.angvel[i] ?? 0) * steer;
      }
      let best = 0;
      for (let i = 1; i < 3; i++) {
        if (Math.abs(correlation[i]) > Math.abs(correlation[best])) best = i;
      }
      axis = AXES[best];

      const yaw = packet.angvel[best] ?? 0;
      samples.push(yaw / (steer * speed));
      if (samples.length > MAX_SAMPLES) samples.shift();
      if (samples.length < MIN_SAMPLES) return;

      // Median, so one twitch of the wheel cannot define neutral.
      const sorted = [...samples].sort((a, b) => a - b);
      k = sorted[sorted.length >> 1];
      confident = k !== 0;
    },

    reset() {
      samples = [];
      correlation.fill(0);
      confident = false;
      k = 0;
    },
  };
}
