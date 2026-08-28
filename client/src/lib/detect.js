/**
 * Transition detectors and stale-stream guards. Pure functions, no audio imports,
 * so they can be reasoned about (and tested) on their own.
 *
 * The server never sends "a shift happened" events — every packet is full state,
 * and transitions are found here by comparing consecutive packets. A dropped
 * packet therefore costs ~16ms of detection delay instead of a missed thump.
 *
 * Validity is judged on the SERVER's `t` stamps, not local arrival time. Both
 * stamps come from the same clock, so the comparison is immune to clock skew,
 * and it answers the question that actually matters: how much real time passed
 * between the two states being compared?
 */

/** Consecutive packets are ~16.7ms apart; allow for a few dropped in a row. */
export const MAX_PACKET_GAP_MS = 150;

/** GT7 gear encoding after server normalisation: -1 reverse, 0 neutral. */
const NEUTRAL = 0;

/**
 * True when `cur` can be meaningfully compared against `prev`.
 * Rejects the first packet after a (re)connect and any jump long enough that
 * suspension travel and gear selection may have teleported (track load, roam,
 * tab resume).
 */
export function comparable(prev, cur) {
  if (!prev || !cur) return false;
  if (cur.seq <= prev.seq) return false;
  const gapMs = (cur.t - prev.t) * 1000;
  return gapMs > 0 && gapMs <= MAX_PACKET_GAP_MS;
}

/** Effects stay silent in menus, on loading screens, and while paused. */
export function driving(packet) {
  return Boolean(packet?.on_track) && !packet?.paused;
}

/**
 * Gear engagement change. Dropping into neutral is silent — there is no clunk to
 * feel — but engaging any gear, reverse included, gets a thump.
 *
 * The direction is reported because the two do not feel alike: an upshift is a
 * clean engagement, a downshift arrives with a blip and settles softer. Callers
 * treat the result as a truthy event, so `null` still reads as "nothing".
 *
 * @returns {'up'|'down'|null}
 */
export function detectShift(prev, cur) {
  if (!comparable(prev, cur) || !driving(cur)) return null;
  if (cur.gear === prev.gear) return null;
  if (cur.gear === NEUTRAL) return null;
  // Engaging from neutral has no previous ratio to compare against, so it is
  // taken as an upshift — pulling away is the overwhelmingly common case, and
  // selecting reverse still reads as "down" by the same number comparison.
  return cur.gear > prev.gear ? 'up' : 'down';
}

/**
 * Per-wheel suspension deltas above threshold, as [{wheel, deltaMm}].
 * Suspension arrives in metres; thresholds are in millimetres because that is
 * the scale a kerb strike actually lives at.
 */
export function detectImpacts(prev, cur, thresholdMm) {
  if (!comparable(prev, cur) || !driving(cur)) return [];
  const hits = [];
  for (let wheel = 0; wheel < cur.susp.length; wheel++) {
    const deltaMm = Math.abs(cur.susp[wheel] - prev.susp[wheel]) * 1000;
    if (deltaMm >= thresholdMm) hits.push({ wheel, deltaMm });
  }
  return hits;
}

/**
 * Linear 0..1 ramp between a threshold and a full-scale value.
 *
 * Every continuous voice needs the same shape — nothing below the threshold,
 * proportional above it, capped at the top — over units that have nothing to do
 * with each other: millimetres of suspension travel, g of deceleration,
 * fractions of road speed. `minSpan` guards the degenerate case where the two
 * ends have been dragged together, which otherwise divides by zero and makes the
 * voice a switch.
 */
export function intensity(value, threshold, full, minSpan = 1e-6) {
  const span = Math.max(full - threshold, minSpan);
  return Math.min(1, Math.max(0, (value - threshold) / span));
}

/** m/s². Deceleration is reported in g so one threshold reads the same in any car. */
export const GRAVITY = 9.80665;

/**
 * Longitudinal deceleration in g, smoothed.
 *
 * GT7 sends no accelerometer, so this is differentiated from road speed. That is
 * fine at 60Hz — speed carries millimetre-per-second resolution, so one frame
 * resolves about 0.006g — but it does mean the raw figure is a difference of two
 * rounded numbers and has to be smoothed before it drives anything.
 *
 * Smoothing runs on the SIGNED value and clamps only on the way out. Clamping
 * first would let an alternating signal average upward, inventing a brake
 * rumble out of the rounding noise of a car holding a steady speed.
 */
export function createDecelTracker({ smoothing = 0.2 } = {}) {
  let g = 0;

  return {
    /** @returns {number} deceleration in g; 0 while accelerating. */
    update(prev, cur) {
      if (!comparable(prev, cur) || !driving(cur)) {
        g = 0;
        return 0;
      }
      const sample = (prev.speed - cur.speed) / (cur.t - prev.t) / GRAVITY;
      g += (sample - g) * smoothing;
      return Math.max(0, g);
    },
    reset() {
      g = 0;
    },
    get g() {
      return Math.max(0, g);
    },
  };
}

/** RMS of the four wheels' suspension movement between two packets, in mm. */
export function suspensionRms(prev, cur) {
  let sum = 0;
  for (let wheel = 0; wheel < cur.susp.length; wheel++) {
    const deltaMm = (cur.susp[wheel] - prev.susp[wheel]) * 1000;
    sum += deltaMm * deltaMm;
  }
  return Math.sqrt(sum / cur.susp.length);
}

/**
 * Road texture: the continuous counterpart of an impact.
 *
 * Impacts fire on the single worst wheel crossing a threshold, which is the
 * right shape for a kerb and the wrong one for a surface. Coarse tarmac never
 * produces a strike; it produces all four wheels moving a little, all the time.
 * So this takes the RMS across the four rather than the peak, and smooths it
 * into a level instead of an event.
 *
 * It is derived from real suspension travel, not synthesised from speed — a
 * texture invented from road speed would feel identical on glass and on gravel.
 */
export function createTextureTracker({ smoothing = 0.15 } = {}) {
  let mm = 0;

  return {
    /** @returns {number} smoothed suspension movement in mm per packet. */
    update(prev, cur) {
      if (!comparable(prev, cur) || !driving(cur)) {
        mm = 0;
        return 0;
      }
      mm += (suspensionRms(prev, cur) - mm) * smoothing;
      return mm;
    },
    reset() {
      mm = 0;
    },
    get mm() {
      return mm;
    },
  };
}

/**
 * The turbo dump: boost built under load, released when the throttle shuts.
 *
 * The boost field's units are undocumented and differ by reading — absolute bar
 * or bar over atmospheric — so nothing here treats its value as meaning
 * anything. What is measured is a RISE above the lowest figure this car reports
 * off-throttle, which is its own zero whatever the scale, and the event is the
 * throttle closing while that rise is standing. That is unit-agnostic by
 * construction; the caller still owns the threshold, set against the live
 * number in the Data tab.
 */
export function createBoostTracker({ liftThrottle = 0.2 } = {}) {
  let floor = Infinity;
  let peak = 0;
  let open = false;

  return {
    /** @returns {number} the boost rise that just dumped, in raw units; else 0. */
    update(prev, cur) {
      if (!comparable(prev, cur) || !driving(cur) || !cur.turbo) {
        open = false;
        return 0;
      }
      const boost = cur.boost ?? 0;

      if (cur.throttle >= liftThrottle) {
        if (!open) {
          open = true;
          peak = boost;
        }
        if (boost > peak) peak = boost;
        return 0;
      }

      if (boost < floor) floor = boost;
      if (!open) return 0;
      open = false;
      return Math.max(0, peak - (floor === Infinity ? boost : floor));
    },
    reset() {
      floor = Infinity;
      peak = 0;
      open = false;
    },
    /** This car's off-throttle baseline, for the Data tab to show. */
    get floor() {
      return floor === Infinity ? 0 : floor;
    },
  };
}

/**
 * Tracks whether we are consuming telemetry faster than real time.
 *
 * A stalled connection buffers frames downstream of the server (measured: ~600
 * during a 10s stall), and they then arrive in a burst. Those packets are
 * individually well-formed and 16.7ms apart, so `comparable()` accepts them —
 * replaying every shift and kerb from seconds ago.
 *
 * Packet time advancing much faster than the wall clock is the signal that we
 * are replaying history. It is smoothed, so ordinary jitter (one packet arriving
 * early after a brief stall) cannot trip it, and it has hysteresis so it doesn't
 * chatter at the boundary. While tripped, state still updates — the engine keeps
 * tracking RPM — but one-shot effects stay silent.
 */
export function createRealtimeTracker({
  trip = 0.4,
  clear = 0.6,
  smoothing = 0.25,
} = {}) {
  let ratio = 1;
  let replaying = false;

  return {
    /** @returns {boolean} true while the stream is being replayed faster than real time */
    update(arrivalDtMs, packetDtMs) {
      if (!(arrivalDtMs > 0) || !(packetDtMs > 0)) return replaying;
      const sample = Math.min(arrivalDtMs / packetDtMs, 4);
      ratio += (sample - ratio) * smoothing;
      if (replaying ? ratio > clear : ratio < trip) replaying = !replaying;
      return replaying;
    },
    reset() {
      ratio = 1;
      replaying = false;
    },
    get ratio() {
      return ratio;
    },
    get replaying() {
      return replaying;
    },
  };
}
