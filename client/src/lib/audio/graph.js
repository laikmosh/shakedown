/**
 * The audio graph: context, effect buses, ducking, channel routing, auto-mute
 * gate, master, limiter, metering.
 *
 *   engineOsc ──► engineGain ─► engineBus ─► engineDuck ─► sendL ─┐
 *   impact shots ─────────────► impactBus ─► impactDuck ─► sendR ─┤
 *   ... one bus/duck/send trio per voice ...                      │
 *                                                                 ▼
 *                                            merger(L,R) ─► gate ─► master ─► limiter ─► out
 *   testTone ──► toneGain ─► toneL/toneR ──► toneMerger ──────────────► master     └─► splitter ─► meters
 *   keepalive ─► kaGain ────────────────────────────────────────────────────────────────────────► out
 *
 * Three independent level stages per voice, because they answer three different
 * questions: the BUS is the user's solo/mute switch, the DUCK is automatic
 * priority — a prioritised event pulls everything else down while it sounds, so
 * a thump can punch through the engine drone instead of blending into it — and
 * the SENDS are which transducer it goes to.
 *
 * ## Channel routing
 *
 * Routing is a pair of plain gains into a ChannelMerger, not a StereoPanner.
 * That matters: a panner uses an equal-power law, so "centre" is -3dB on each
 * side. For two shakers that is a quiet lie — each one should get the whole
 * signal, not 71% of it — and for the common one-shaker rig it would throw away
 * half the power for nothing. Here `both` is exactly 1.0 into each side, `left`
 * and `right` are exactly 1 and 0. No hidden law.
 *
 * A mono chain feeding a stereo output is up-mixed by the spec — copied to both
 * channels at full level — so a rig with one transducer on the left already
 * heard everything before routing existed, and still does while every voice is
 * set to `both`. Routing adds the ability to split, and the meters below add the
 * ability to see whether anything is being sent somewhere nothing is plugged in.
 *
 * The test tone bypasses the gate on purpose: finding a shaker's resonance
 * happens while parked in a menu, which is exactly when the gate is shut. It is
 * routed like everything else, so it can be sent to one side to identify which
 * transducer is which.
 *
 * The keepalive bypasses everything, which is a stronger claim and a deliberate
 * one — see `keepalive.js`. It is the only node wired straight to the
 * destination, because every stage it could pass through is one that can and
 * does go to zero.
 */

import * as keepalive from './keepalive.js';
import * as engineVoice from './engineEffect.js';
import * as impactVoice from './impactEffect.js';
import * as tone from './testTone.js';
import { createPulsedVoice } from './pulsedVoice.js';
import { createShotVoice } from './shotVoice.js';
import { createSustainedVoice } from './sustainedVoice.js';
import { ramp, setContext, TAU_FAST } from './scheduling.js';

const screech = createSustainedVoice('screech');
const lockup = createSustainedVoice('lockup');
const understeer = createSustainedVoice('understeer');
const oversteer = createSustainedVoice('oversteer');
const road = createSustainedVoice('road');
const brake = createSustainedVoice('brake');
const revlimit = createPulsedVoice('revlimit');
const assist = createPulsedVoice('assist');
const shift = createShotVoice('shift');
const boost = createShotVoice('boost');

/**
 * Every voice, in the order their buses are created.
 *
 * That order is load-bearing for the tests, which cannot find a one-shot voice's
 * bus any other way — one-shots own no permanent node to trace back from.
 *
 * `held` voices track a continuous condition and are driven by `updateVoice`;
 * `shot` voices fire discrete events. The engine and impacts are neither: they
 * predate the factories and keep their own bespoke modules.
 */
const VOICES = [
  { key: 'engine', voice: engineVoice, kind: 'engine' },
  { key: 'road', voice: road, kind: 'held' },
  { key: 'impact', voice: impactVoice, kind: 'impact' },
  { key: 'shift', voice: shift, kind: 'shot' },
  { key: 'screech', voice: screech, kind: 'held' },
  { key: 'lockup', voice: lockup, kind: 'held' },
  { key: 'understeer', voice: understeer, kind: 'held' },
  { key: 'oversteer', voice: oversteer, kind: 'held' },
  { key: 'brake', voice: brake, kind: 'held' },
  { key: 'revlimit', voice: revlimit, kind: 'held' },
  { key: 'assist', voice: assist, kind: 'held' },
  { key: 'boost', voice: boost, kind: 'shot' },
];

export const EFFECTS = VOICES.map((v) => v.key);

/** The voices driven by a continuous 0..1 intensity, for tests and holds. */
export const HELD_EFFECTS = VOICES.filter((v) => v.kind === 'held').map((v) => v.key);

const BY_KEY = Object.fromEntries(VOICES.map((v) => [v.key, v]));

/** Upper end of the engine test slider — high enough for a Super Formula. */
export const TEST_RPM_MAX = 12000;

/**
 * The most recent rev limit telemetry reported, so the hand-driven engine test
 * maps through the same rev band as the car actually being driven.
 */
let lastRpmMax = 0;
/** Paired with it, so the hand test maps through the same band as the game. */
let lastRpmMin = 0;

/** Ducking should grab fast enough to clear the way for the transient. */
const TAU_DUCK = 0.008;

let ctx = null;
let nodes = null;

// Gate inputs. The gate opens if telemetry says we're driving OR a test needs
// to be heard while parked.
let drivingNow = false;
let engineTestRpm = null;
/** Held voice tests, keyed by voice: an intensity that overrides telemetry. */
const heldTests = new Map();
let testHolds = 0;
const duckTimers = {};
/** Effects currently pulled down by a prioritised one. */
const ducked = new Set();

export function context() {
  return ctx;
}

export function isRunning() {
  return ctx?.state === 'running';
}

/** Output latency in ms, for the instrumentation view. 0 when unsupported. */
export function outputLatencyMs() {
  if (!ctx) return 0;
  const latency = ctx.outputLatency ?? ctx.baseLatency ?? 0;
  return Math.round(latency * 1000);
}

/**
 * Build the graph. Must be called from a user gesture — iOS will not start an
 * AudioContext otherwise.
 */
export async function start(params) {
  if (ctx) {
    await ctx.resume();
    return ctx;
  }

  // latencyHint 'interactive' asks for the smallest output buffer the device
  // will give us. Sample rate is deliberately not requested: iOS commonly runs
  // at 48kHz and forcing 44.1k would add a resampler to the output path.
  ctx = new AudioContext({ latencyHint: 'interactive' });
  setContext(ctx);
  await ctx.resume();

  // First thing on the new context, before any of the graph exists: the point
  // is to be holding the audio session from the earliest possible moment.
  keepalive.hold(ctx);

  const limiter = ctx.createDynamicsCompressor();
  // Protect the shaker and the amp: effects sum, and a bass transducer fed a
  // clipped signal is both unpleasant and avoidable. With ten voices able to
  // sound at once this does real work, so its gain reduction is metered rather
  // than left invisible — see `limiterReduction`.
  limiter.threshold.value = -3;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.1;
  limiter.connect(ctx.destination);

  const meters = buildMeters(limiter);

  const master = ctx.createGain();
  master.gain.value = params.master.volume;
  master.connect(limiter);

  const gate = ctx.createGain();
  gate.gain.value = 0; // opens once telemetry says we're driving
  gate.connect(master);

  // One merger for everything that passes through the gate. Two mono inputs in,
  // one stereo signal out; the gate, master and limiter are stereo from here on.
  const merger = ctx.createChannelMerger(2);
  merger.connect(gate);

  const buses = {};
  const ducks = {};
  const sends = {};
  for (const { key } of VOICES) {
    const send = makeSend(merger, params[key]?.channel);
    sends[key] = send;

    const duck = ctx.createGain();
    duck.gain.value = 1;
    duck.connect(send.left);
    duck.connect(send.right);
    ducks[key] = duck;

    const bus = ctx.createGain();
    bus.gain.value = 1;
    bus.connect(duck);
    buses[key] = bus;
  }

  // The tone needs its own merger because it is the one thing that must reach
  // the output while the gate is shut.
  const toneMerger = ctx.createChannelMerger(2);
  toneMerger.connect(master);
  const toneSend = makeSend(toneMerger, params.tone?.channel);

  nodes = { limiter, master, gate, merger, buses, ducks, sends, toneSend, meters };

  engineVoice.init(ctx, buses.engine, params);
  impactVoice.init(ctx, buses.impact);
  for (const { key, voice, kind } of VOICES) {
    if (kind === 'engine' || kind === 'impact') continue;
    voice.init(ctx, buses[key], params);
  }
  tone.init(ctx, [toneSend.left, toneSend.right], params);

  applyParams(params);
  return ctx;
}

/** A pair of gains feeding the two halves of a merger. */
function makeSend(merger, channel) {
  const left = ctx.createGain();
  const right = ctx.createGain();
  const levels = sendLevels(channel);
  left.gain.value = levels.left;
  right.gain.value = levels.right;
  left.connect(merger, 0, 0);
  right.connect(merger, 0, 1);
  return { left, right };
}

/**
 * Full level to each side it is routed to — never an equal-power compromise.
 * See the channel-routing note at the top of this file.
 */
function sendLevels(channel) {
  return {
    left: channel === 'right' ? 0 : 1,
    right: channel === 'left' ? 0 : 1,
  };
}

/** Post-limiter per-channel analysers: what actually leaves the device. */
function buildMeters(source) {
  if (
    typeof ctx.createChannelSplitter !== 'function' ||
    typeof ctx.createAnalyser !== 'function'
  ) {
    return null;
  }
  const splitter = ctx.createChannelSplitter(2);
  source.connect(splitter);

  const make = (index) => {
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    splitter.connect(analyser, index);
    return analyser;
  };
  return { left: make(0), right: make(1), scratch: new Float32Array(256) };
}

// -- metering --------------------------------------------------------------

function rms(analyser, scratch) {
  analyser.getFloatTimeDomainData(scratch);
  let sum = 0;
  for (let i = 0; i < scratch.length; i++) sum += scratch[i] * scratch[i];
  return Math.sqrt(sum / scratch.length);
}

/**
 * What is actually reaching each output channel, 0..1.
 *
 * Measured from the signal rather than predicted from the routing table, so it
 * answers the question the table cannot: is anything being sent to a channel
 * with nothing plugged into it?
 */
export function channelLevels() {
  if (!nodes?.meters) return { left: 0, right: 0 };
  const { left, right, scratch } = nodes.meters;
  return { left: rms(left, scratch), right: rms(right, scratch) };
}

/**
 * How hard the master limiter is working, in dB (0 is not at all).
 *
 * Ten voices can sound at once, and the point at which they stop fitting is
 * otherwise completely invisible — the rig just goes dull. Not every runtime
 * exposes it; 0 is the honest answer when it does not.
 */
export function limiterReduction() {
  return nodes?.limiter?.reduction ?? 0;
}

// -- gate ------------------------------------------------------------------

function applyGate() {
  if (!nodes) return;
  const open =
    drivingNow || engineTestRpm !== null || heldTests.size > 0 || testHolds > 0;
  ramp(nodes.gate.gain, open ? 1 : 0, TAU_FAST);
}

/**
 * Open or close the automatic mute.
 *
 * Closed on WebSocket disconnect, while paused, and whenever the car is not on
 * track. A drone during a loading screen or a WiFi roam is worse than silence.
 */
export function setGate(open) {
  drivingNow = open;
  // Nothing continuous can be "in progress" through a loading screen or a
  // dropped link, so every held voice is dropped rather than left hanging.
  if (!open) {
    for (const key of HELD_EFFECTS) {
      if (!heldTests.has(key)) BY_KEY[key].voice.silence();
    }
  }
  applyGate();
}

// -- ducking ---------------------------------------------------------------

/**
 * Pull down every effect that is not prioritised, for as long as `seconds`.
 * Overlapping events push the release out rather than cutting it short.
 */
export function duckFor(sourceName, seconds, params) {
  if (!nodes || !params[sourceName]?.priority) return;
  const release = params.duck.releaseMs / 1000;

  for (const name of EFFECTS) {
    // A prioritised effect never ducks for another one; they share the front.
    if (name === sourceName || params[name].priority) continue;
    ramp(nodes.ducks[name].gain, params.duck.amount, TAU_DUCK);
    ducked.add(name);
    clearTimeout(duckTimers[name]);
    duckTimers[name] = setTimeout(() => {
      ramp(nodes.ducks[name].gain, 1, release);
      ducked.delete(name);
    }, seconds * 1000);
  }
}

/**
 * Duck for something with no known duration — a slide lasts as long as it lasts,
 * so it is held down on note-on and let back up on note-off.
 */
export function duckSustain(sourceName, held, params) {
  if (!nodes || !params[sourceName]?.priority) return;
  const release = params.duck.releaseMs / 1000;

  for (const name of EFFECTS) {
    if (name === sourceName || params[name].priority) continue;
    clearTimeout(duckTimers[name]);
    ramp(
      nodes.ducks[name].gain,
      held ? params.duck.amount : 1,
      held ? TAU_DUCK : release
    );
    if (held) ducked.add(name);
    else ducked.delete(name);
  }
}

/** Which effects are being held down right now, for the cluster to dim. */
export function duckedEffects() {
  return ducked;
}

/** Whether a given held voice is sounding. */
export function voiceHeld(name) {
  return BY_KEY[name]?.voice.isHeld?.() ?? false;
}

/** Whether a slide is currently sounding. */
export function screechActive() {
  return screech.isHeld();
}

// -- firing effects --------------------------------------------------------

/**
 * Fire the gear-shift thump, ducking others if it has priority.
 *
 * A downshift is the same event played softer and lower; set the two downshift
 * params to 1 and 0 to make the directions indistinguishable again.
 */
export function fireShift(params, direction = 'up') {
  const options =
    direction === 'down'
      ? { level: params.shift.downLevel, freqOffset: params.shift.downFreqOffset }
      : {};
  const seconds = shift.fire(params, options);
  duckFor('shift', seconds, params);
  return seconds;
}

/** Fire one impact, ducking others if impacts have priority. */
export function fireImpact(deltaMm, params) {
  const seconds = impactVoice.fire(deltaMm, params);
  duckFor('impact', seconds, params);
  return seconds;
}

/**
 * Fire a crash through the impact voice at a strength the caller has already
 * mapped from g (see session.svelte.js). Same shot, same ducking — a wall and
 * a kerb should differ in size, not in character.
 */
export function fireCrash(strength, params) {
  const seconds = impactVoice.fireAt(Math.min(1, Math.max(0, strength)), params);
  duckFor('impact', seconds, params);
  return seconds;
}

/** Fire the turbo dump, scaled by how much boost was standing when it shut. */
export function fireBoost(params, strength = 1) {
  const seconds = boost.fire(params, { level: Math.min(1, Math.max(0, strength)) });
  duckFor('boost', seconds, params);
  return seconds;
}

/**
 * Fire an effect from a test button. Holds the gate open so it can be felt while
 * parked, and otherwise takes exactly the same path as the real event — solo,
 * mute, routing and ducking all apply, so what you tune is what you get.
 */
export function fireTest(name, params) {
  testHolds += 1;
  applyGate();

  let seconds = 0;
  if (name === 'shift') seconds = fireShift(params, 'up');
  else if (name === 'shift-down') seconds = fireShift(params, 'down');
  else if (name === 'boost') seconds = fireBoost(params, 1);
  // Full-strength hit: the cap the real detector scales towards.
  else seconds = fireImpact(params.impact.thresholdMm * 3, params);

  setTimeout(
    () => {
      testHolds = Math.max(0, testHolds - 1);
      applyGate();
    },
    seconds * 1000 + 120
  );
  return seconds;
}

/**
 * Drive the engine by hand at a fixed RPM, for tuning while parked. Pass null to
 * hand control back to telemetry.
 */
export function setEngineTest(rpm, params) {
  engineTestRpm = rpm;
  applyGate();
  if (!nodes) return;
  if (rpm !== null) {
    engineVoice.update(testPacket(rpm), params);
  } else if (!drivingNow) {
    // Nothing is feeding it any more; wind it down rather than leaving it held.
    engineVoice.update(testPacket(0), params);
  }
}

export function engineTestActive() {
  return engineTestRpm !== null;
}

// -- parameters ------------------------------------------------------------

/**
 * Which device this browser is, for the zone rule below. Not part of the tuning:
 * two phones sharing one profile have to be able to disagree about this and only
 * this, so it is stored per device and never travels with a profile.
 */
let deviceZone = 'all';

export function setDeviceZone(zone) {
  deviceZone = zone || 'all';
}

export function zone() {
  return deviceZone;
}

/**
 * Whether this device is the one that plays `name`.
 *
 * Zones are what make a second phone a second shaker. Each device is told which
 * zone it is, each voice is assigned to a zone, and a device simply does not
 * play the voices that are not its own — so two phones fed the identical
 * telemetry produce two different, complementary tactile channels with no
 * cabling, no sound card and no channel limit between them.
 *
 * `all` on either side means "no opinion", which is why a single phone that has
 * never been told about zones plays everything.
 */
function inZone(name, params) {
  const assigned = params[name].zone ?? 'all';
  return assigned === 'all' || deviceZone === 'all' || assigned === deviceZone;
}

/** Per-effect solo/mute, and whether this device plays it at all. */
function busGain(name, params) {
  if (!params[name].enabled) return 0;
  if (!inZone(name, params)) return 0;
  // Solo is scoped to what this device can play. Soloing a voice that lives on
  // the other phone would otherwise silence this one completely, which reads as
  // a bug rather than as a rule.
  const anySolo = EFFECTS.some((key) => params[key].solo && inZone(key, params));
  if (anySolo) return params[name].solo ? 1 : 0;
  return 1;
}

/**
 * Whether an effect would currently be heard, given solo and mute. Exported so
 * the UI can say why a test fired but nothing moved, without restating the rule.
 */
export function effectAudible(name, params) {
  return busGain(name, params) > 0;
}

/** Push the whole tuning state into the graph. Safe to call on every change. */
export function applyParams(params) {
  if (!nodes) return;
  ramp(nodes.master.gain, params.master.volume);

  for (const { key, voice, kind } of VOICES) {
    ramp(nodes.buses[key].gain, busGain(key, params));
    const levels = sendLevels(params[key].channel);
    ramp(nodes.sends[key].left.gain, levels.left);
    ramp(nodes.sends[key].right.gain, levels.right);
    // Impacts have no persistent nodes to update — each shot reads the params it
    // needs when it fires, so a slider moved mid-session applies to the next hit.
    if (kind === 'engine' || kind === 'held') voice.applyParams(params);
  }

  const toneLevels = sendLevels(params.tone.channel);
  ramp(nodes.toneSend.left.gain, toneLevels.left);
  ramp(nodes.toneSend.right.gain, toneLevels.right);
  tone.applyParams(params);

  // Keep any hand-held voice in step while its sliders move.
  for (const [key, intensity] of heldTests) {
    BY_KEY[key].voice.update(intensity, params);
  }
  if (engineTestRpm !== null) {
    engineVoice.update(testPacket(engineTestRpm), params);
  }
}

/** Continuous per-packet update. Called at telemetry rate. */
export function update(packet, params) {
  if (packet.rpm_max) lastRpmMax = packet.rpm_max;
  if (packet.rpm_min) lastRpmMin = packet.rpm_min;
  // While the engine is being driven by hand, telemetry must not fight it.
  if (engineTestRpm !== null) return;
  engineVoice.update(packet, params);
}

/** The rev limit the engine test maps against: the real car's, when known. */
export function testRpmMax() {
  return lastRpmMax || TEST_RPM_MAX;
}

/**
 * A packet as the engine effect would see it while driving. The test has to go
 * through the identical mapping, band included — a test that sweeps a different
 * rev range than the game is exactly how the two end up feeling nothing alike.
 */
function testPacket(rpm) {
  return { rpm, rpm_max: testRpmMax(), rpm_min: lastRpmMin };
}

/**
 * Drive a held voice from its intensity (0..1), ducking other effects for as
 * long as it sounds if it has priority.
 */
export function updateVoice(name, intensity, params) {
  if (heldTests.has(name)) return;
  // Only held voices take an intensity. The engine reads a packet and the
  // one-shots take no continuous input at all, so a mistyped key has to be a
  // no-op rather than a TypeError on the hot path.
  if (!heldVoice(name)) return;
  const transition = BY_KEY[name].voice.update(intensity, params);
  if (transition) duckSustain(name, transition === 'on', params);
}

function heldVoice(name) {
  return BY_KEY[name]?.kind === 'held';
}

/** Hold a voice by hand at a chosen intensity. Pass null to release it. */
export function setVoiceTest(name, intensity, params) {
  if (!heldVoice(name)) return;
  const entry = BY_KEY[name];
  if (intensity === null) heldTests.delete(name);
  else heldTests.set(name, intensity);
  applyGate();
  if (!nodes) return;
  const transition = entry.voice.update(intensity ?? 0, params);
  if (transition) duckSustain(name, transition === 'on', params);
}

export function voiceTestActive(name) {
  return heldTests.has(name);
}

// The screech keeps named wrappers: it is the one held voice with callers that
// predate the generic ones, including the tests that pin its envelope down.
export function updateScreech(intensity, params) {
  updateVoice('screech', intensity, params);
}

export function setScreechTest(intensity, params) {
  setVoiceTest('screech', intensity, params);
}

export function screechTestActive() {
  return voiceTestActive('screech');
}

export {
  assist,
  boost,
  brake,
  understeer,
  oversteer,
  engineVoice as engine,
  impactVoice as impact,
  lockup,
  revlimit,
  road,
  screech,
  shift,
  tone,
};
