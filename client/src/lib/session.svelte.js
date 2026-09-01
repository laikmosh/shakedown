/**
 * Wires telemetry to audio: transport in, detectors and effects out.
 *
 * This is the only place the three concerns meet, and it is deliberately the
 * whole of the hot path — one function per packet, no queues, no timers.
 */

import * as graph from './audio/graph.js';
import {
  createBoostTracker,
  createCrashTracker,
  createDecelTracker,
  createRealtimeTracker,
  createTextureTracker,
  detectImpacts,
  detectShift,
  driving,
  GRAVITY,
  intensity,
} from './detect.js';
import {
  balanceRatio,
  balanceSplit,
  createBalanceCalibrator,
  balanceAvailable,
} from './balance.js';
import * as calibrate from './calibrate.svelte.js';
import { noteCar, params } from './params.svelte.js';
import {
  createCalibrator,
  FACTORS,
  MIN_SPEED_MPS,
  slipIntensity,
  slipSplitRatio,
  slipPerWheel,
} from './slip.js';
import * as stats from './stats.svelte.js';
import * as wakelock from './wakelock.js';
import * as ws from './ws.svelte.js';

export const session = $state({
  started: false,
  /** True while a buffered backlog is draining — one-shots stay silent. */
  replaying: false,
  gateOpen: false,
  wakeLock: 'none',
});

let prev = null;
let lastArrival = 0;
const realtime = createRealtimeTracker();

/**
 * Rolling peak of per-wheel suspension movement, in millimetres.
 *
 * Measured on every packet — the real 16ms delta the detector sees, not the
 * throttled one the UI renders — so the Data tab can show what a kerb actually
 * reads and the impact threshold can be set from numbers instead of guesswork.
 * Kept out of reactive state: writing this at 60Hz would re-render on every packet.
 */
const PEAK_WINDOW_MS = 1000;
const suspPeak = [0, 0, 0, 0];
let suspPeakAt = 0;
let slipRatio = [0, 0, 0, 0];

export function suspPeaks() {
  return suspPeak.slice();
}

/**
 * Wheel slip, kept out of reactive state for the same reason as the suspension
 * peaks: it updates 60 times a second and only the Data tab ever reads it.
 */
const calibrator = createCalibrator();
let slip = [0, 0, 0, 0];
let split = { spin: 0, lock: 0 };

export function slipState() {
  return {
    perWheel: slip.slice(),
    ratioPerWheel: slipRatio.slice(),
    peakRatio: Math.max(split.spin, split.lock),
    spinRatio: split.spin,
    lockRatio: split.lock,
    factor: slipFactor(),
    unit: params.screech.unit === 'auto' ? calibrator.unit : params.screech.unit,
    calibrated: params.screech.unit !== 'auto' || calibrator.confident,
    progress: calibrator.progress,
  };
}

/**
 * The signals the voices added after the first four are driven by, none of which
 * appear in the packet as such — they are differentiated, smoothed or decoded
 * from it. Held here so the Data tab can show the same number the effect is
 * acting on, which is the only way a threshold can be set honestly.
 */
const decel = createDecelTracker();
const texture = createTextureTracker();
const boost = createBoostTracker();
const crash = createCrashTracker();
/**
 * Rolling 1s peak of the crash jolt, same shape as the suspension peaks and for
 * the same reason: the Data tab has to show what a shunt actually reads or the
 * crash threshold can only ever be guessed at.
 */
let joltPeakG = 0;
let joltPeakAt = 0;
/**
 * A graze at exactly the threshold still gets a solid knock: crossing crashG is
 * itself the event — nothing in ordinary driving does — and a crash the seat
 * reports at whisper level reads as a miss, which is the original complaint.
 */
const CRASH_FLOOR = 0.4;
const balance = createBalanceCalibrator();
const flags = { onLimiter: false, tcs: false, asm: false, turbo: false, car: 0 };
let lastBoostDump = 0;
/** The source's own format tag (GT7's packet letter), for the Data tab. */
let format = 'A';
/** Whether the stream carries a steering angle. Capability is judged by field
 * presence, not by the format tag — a non-GT7 source has no packet letters,
 * and the wire protocol's rule is that a game omits what it cannot measure. */
let hasSteer = false;
let surge = null;
let balanceState = { ratio: null, understeer: 0, oversteer: 0 };
let surfaces = null;
let lastCar = 0;

export function derivedState() {
  return {
    decelG: decel.g,
    textureMm: texture.mm,
    joltG: joltPeakG,
    boostFloor: boost.floor,
    lastBoostDump,
    format,
    surge,
    surfaces,
    balance: {
      ...balanceState,
      axis: balanceAxis(),
      calibrated: balance.confident,
      progress: balance.progress,
      available: hasSteer,
    },
    ...flags,
  };
}

function balanceAxis() {
  return params.balance.axis === 'auto' ? balance.axis : params.balance.axis;
}

/**
 * How hard the road voice should play, given what each tyre is standing on.
 *
 * Only packet C carries this. Without it the weight is 1 and the voice is driven
 * purely by suspension movement, exactly as before — which is the fallback that
 * lets the same tuning work on a console that cannot say what the surface is.
 */
function surfaceWeight(packet) {
  if (!packet.surface) return 1;
  let total = 0;
  for (const char of packet.surface) {
    if (char === 'T') total += params.road.surfTarmac;
    else if (char === 'C') total += params.road.surfKerb;
    else total += params.road.surfOff;
  }
  return total / packet.surface.length;
}

/**
 * When the one-shot effects last fired, so the cluster can draw the envelope it
 * is feeling. Non-reactive for the same reason as the peaks: this changes at
 * telemetry rate and only one screen reads it.
 */
const firedAt = { shift: 0, impact: 0, boost: 0 };

export function eventState() {
  const now = performance.now();
  return {
    shiftAgoMs: now - firedAt.shift,
    impactAgoMs: now - firedAt.impact,
    boostAgoMs: now - firedAt.boost,
  };
}

function slipFactor() {
  const chosen = params.screech.unit;
  if (chosen === 'rad') return FACTORS.rad;
  if (chosen === 'rev') return FACTORS.rev;
  return calibrator.factor;
}

function resetStream() {
  // Nothing may fire against a packet from before the gap: after a reconnect the
  // car could be anywhere, and the first comparison would be meaningless.
  prev = null;
  lastArrival = 0;
  realtime.reset();
  decel.reset();
  texture.reset();
  boost.reset();
  crash.reset();
  // Balance deliberately survives a reconnect: what neutral looks like belongs
  // to the car, not to the WebSocket, and relearning it after every WiFi hiccup
  // would leave the two voices silent for most of a session.
  session.replaying = false;
}

/** Whether the rev limiter is being hit, by whichever reading is configured. */
function onLimiter(packet) {
  if (params.revlimit.source === 'flag') return Boolean(packet.on_limiter);
  const limit = packet.rpm_max || 0;
  return limit > 0 && packet.rpm >= limit * params.revlimit.thresholdPct;
}

/** Whether the configured driver aid is intervening. */
function assisting(packet) {
  if (params.assist.source === 'asm') return Boolean(packet.asm);
  if (params.assist.source === 'any') return Boolean(packet.tcs || packet.asm);
  return Boolean(packet.tcs);
}

function onPacket(packet, arrivalMs) {
  stats.record(packet, arrivalMs);

  const arrivalDt = lastArrival ? arrivalMs - lastArrival : 0;
  const packetDt = prev ? (packet.t - prev.t) * 1000 : 0;
  lastArrival = arrivalMs;

  const replaying = realtime.update(arrivalDt, packetDt);
  if (replaying !== session.replaying) session.replaying = replaying;

  let worstDeltaMm = 0;
  if (prev) {
    if (arrivalMs - suspPeakAt > PEAK_WINDOW_MS) {
      suspPeak.fill(0);
      suspPeakAt = arrivalMs;
    }
    for (let wheel = 0; wheel < packet.susp.length; wheel++) {
      const deltaMm = Math.abs(packet.susp[wheel] - prev.susp[wheel]) * 1000;
      if (deltaMm > suspPeak[wheel]) suspPeak[wheel] = deltaMm;
      if (deltaMm > worstDeltaMm) worstDeltaMm = deltaMm;
    }
  }

  // Continuous state tracks every packet, backlog or not: the engine should
  // always end up reflecting the newest RPM it has been told about.
  graph.update(packet, params);

  const open = driving(packet);
  if (open !== session.gateOpen) {
    session.gateOpen = open;
    graph.setGate(open);
  }

  flags.onLimiter = Boolean(packet.on_limiter);
  flags.tcs = Boolean(packet.tcs);
  flags.asm = Boolean(packet.asm);
  flags.turbo = Boolean(packet.turbo);
  flags.car = packet.car ?? 0;
  format = packet.pkt ?? 'A';
  hasSteer = packet.steer !== undefined;
  surfaces = packet.surface ?? null;
  // Selecting a different car is what swaps the tuning it was set up with. It
  // refuses to discard unsaved work; see noteCar.
  if (packet.car && packet.car !== lastCar) {
    lastCar = packet.car;
    // Neutral is a property of the car — its steering ratio, its balance, its
    // tyres. Carrying one car's reference into another would report a permanent
    // push or slide in whichever of the two is less eager to rotate.
    balance.reset();
    noteCar(packet.car);
  }

  calibrator.observe(packet);
  const factor = slipFactor();
  slip = slipPerWheel(packet, factor);
  const ground = Math.abs(packet.speed);
  slipRatio =
    ground >= MIN_SPEED_MPS ? slip.map((v) => v / ground) : [0, 0, 0, 0];
  split = slipSplitRatio(packet, factor);

  // Every derived signal advances on every packet, backlog included, so the
  // smoothed ones cannot be left holding a stale value when the burst ends.
  // Deceleration, measured if the console will say and differentiated from road
  // speed if it will not. `surge` is the real longitudinal acceleration, so it
  // does not lag behind a smoothing filter and does not have to throw away the
  // sign changes that rounding noise puts into a differentiated speed.
  const differentiated = decel.update(prev, packet);
  surge = packet.surge ?? null;
  const decelG = surge === null ? differentiated : Math.max(0, -surge / GRAVITY);
  const textureMm = texture.update(prev, packet);
  const boostDump = boost.update(prev, packet);
  if (boostDump > 0) lastBoostDump = boostDump;
  const crashHitG = crash.update(prev, packet, params.impact.crashG);
  if (arrivalMs - joltPeakAt > PEAK_WINDOW_MS) {
    joltPeakG = 0;
    joltPeakAt = arrivalMs;
  }
  if (crash.joltG > joltPeakG) joltPeakG = crash.joltG;

  if (calibrate.running()) {
    calibrate.observe({
      rpm: packet.rpm,
      rpmMax: packet.rpm_max,
      suspDeltaMm: worstDeltaMm,
      textureMm,
      slipRatio: split.spin,
      lockRatio: split.lock,
      braking: packet.brake > 0.05,
      driving: open && Boolean(prev),
      moving: ground >= MIN_SPEED_MPS,
    });
  }

  // Balance is calibrated against cornering that is NOT a slide, so it is fed
  // the slip figure and refuses any packet where the tyres are already going.
  balance.observe(packet, Math.max(split.spin, split.lock));
  const ratio = balanceRatio(
    packet,
    balanceAxis(),
    balance.confident ? balance.k : 0,
    params.balance.minSpeed
  );
  balanceState = { ratio, ...balanceSplit(ratio) };

  // Stay silent until the wheel-speed unit is known. Reading it wrong is not a
  // small error: the computed slip sits 6x off, saturates, and screeches
  // permanently. Silence while calibrating is the safe way to be wrong.
  const trustworthy = params.screech.unit !== 'auto' || calibrator.confident;
  const slipReadable = open && trustworthy;

  // Continuous voices keep tracking while a backlog drains — unlike a thump,
  // there is nothing stale about "still sliding" or "still braking".
  graph.updateVoice(
    'screech',
    params.screech.enabled && slipReadable
      ? slipIntensity(split.spin, params.screech.thresholdPct, params.screech.fullPct)
      : 0,
    params
  );
  graph.updateVoice(
    'lockup',
    params.lockup.enabled && slipReadable
      ? slipIntensity(split.lock, params.lockup.thresholdPct, params.lockup.fullPct)
      : 0,
    params
  );
  graph.updateVoice(
    'road',
    params.road.enabled && open
      ? Math.min(
          1,
          intensity(textureMm, params.road.thresholdMm, params.road.fullMm) *
            surfaceWeight(packet)
        )
      : 0,
    params
  );
  graph.updateVoice(
    'brake',
    params.brake.enabled &&
      open &&
      (!params.brake.requireBrake || packet.brake > 0.05)
      ? intensity(decelG, params.brake.thresholdG, params.brake.fullG)
      : 0,
    params
  );
  // Silent until the car's own neutral has been measured — and forever on a
  // console that sends no steering angle, where `ratio` is null. Firing these
  // on an unmeasured reference is the one way they could be worse than absent.
  graph.updateVoice(
    'understeer',
    params.understeer.enabled && open
      ? intensity(balanceState.understeer, params.understeer.threshold, params.understeer.full)
      : 0,
    params
  );
  graph.updateVoice(
    'oversteer',
    params.oversteer.enabled && open
      ? intensity(balanceState.oversteer, params.oversteer.threshold, params.oversteer.full)
      : 0,
    params
  );
  graph.updateVoice(
    'revlimit',
    params.revlimit.enabled && open && onLimiter(packet) ? 1 : 0,
    params
  );
  graph.updateVoice(
    'assist',
    params.assist.enabled && open && assisting(packet) ? 1 : 0,
    params
  );

  // One-shots are the part that can be wrong in a way you feel. A thump from
  // three seconds ago is worse than no thump.
  if (!replaying) {
    const direction = detectShift(prev, packet);
    if (params.shift.enabled && direction) {
      graph.fireShift(params, direction);
      firedAt.shift = arrivalMs;
    }
    if (params.impact.enabled) {
      for (const hit of detectImpacts(prev, packet, params.impact.thresholdMm)) {
        graph.fireImpact(hit.deltaMm, params);
        firedAt.impact = arrivalMs;
      }
      if (crashHitG > 0) {
        graph.fireCrash(
          CRASH_FLOOR +
            (1 - CRASH_FLOOR) *
              intensity(crashHitG, params.impact.crashG, params.impact.crashFullG),
          params
        );
        firedAt.impact = arrivalMs;
      }
    }
    if (params.boost.enabled && boostDump >= params.boost.dropThreshold) {
      graph.fireBoost(params, boostDump / (params.boost.dropThreshold * 2));
      firedAt.boost = arrivalMs;
    }
  }

  prev = packet;
}

/** Must be called from a user gesture: iOS starts no audio without one. */
export async function start() {
  if (session.started) return;

  await graph.start(params);
  session.wakeLock = await wakelock.acquire();
  wakelock.watch();
  stats.reset();
  resetStream();

  ws.connect({
    onOpen: resetStream,
    onPacket,
    onClose: () => {
      resetStream();
      session.gateOpen = false;
      graph.setGate(false);
    },
  });

  session.started = true;
}
