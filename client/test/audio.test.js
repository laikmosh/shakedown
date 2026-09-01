/**
 * Audio graph tests against a mock AudioContext.
 *
 * The headline assertion is C2: once the graph is running, no AudioParam may be
 * assigned directly. `gain.value = x` on every WebSocket message is what turns a
 * build that measures fine into one that stutters and buzzes, and it is invisible
 * in any test that only checks the numbers came out right.
 */

import assert from 'node:assert/strict';
import { test, beforeEach } from 'node:test';

let directWrites = [];
const allParams = [];

/**
 * Freeze the current graph: every param that exists now is long-lived and
 * sounding, so assigning it is the C2 violation. Params on nodes created later
 * belong to one-shot effects, where setting a value before the node is started
 * is both normal and unavoidable.
 */
function beginLivePhase() {
  directWrites = [];
  for (const param of allParams) param.longLived = true;
}

class MockParam {
  constructor(name, value = 0) {
    this.name = name;
    this._value = value;
    this.calls = [];
    this.longLived = false;
    allParams.push(this);
  }
  set value(v) {
    if (this.longLived) directWrites.push(this.name);
    this._value = v;
  }
  get value() {
    return this._value;
  }
  setTargetAtTime(v, t, tau) {
    this.calls.push(['setTargetAtTime', v, t, tau]);
    this._value = v;
    return this;
  }
  setValueAtTime(v, t) {
    this.calls.push(['setValueAtTime', v, t]);
    return this;
  }
  cancelScheduledValues(t) {
    this.calls.push(['cancel', undefined, t]);
    return this;
  }
  linearRampToValueAtTime(v, t) {
    this.calls.push(['linearRamp', v, t]);
    return this;
  }
  exponentialRampToValueAtTime(v, t) {
    this.calls.push(['expRamp', v, t]);
    return this;
  }
  last(kind) {
    for (let i = this.calls.length - 1; i >= 0; i--) {
      if (this.calls[i][0] === kind) return this.calls[i];
    }
    return null;
  }
}

class MockNode {
  constructor(kind) {
    this.kind = kind;
    this.outputs = [];
    /** Merger wiring is index-sensitive, so the indices have to be recorded. */
    this.links = [];
  }
  connect(target, output = 0, input = 0) {
    this.outputs.push(target);
    this.links.push({ target, output, input });
    return target;
  }
  disconnect() {}
  setPeriodicWave(wave) {
    this.periodicWave = wave;
    // Counted so a test can tell "applied once" from "rebuilt on every slider".
    this.periodicWaveSets = (this.periodicWaveSets ?? 0) + 1;
    this.type = 'custom'; // what a real OscillatorNode reports afterwards
  }
  start() {
    this.started = true;
  }
  stop() {
    this.stopped = true;
    // Real nodes fire onended once they stop, which is how effects release their
    // concurrency slots. Deferred so a test can still inspect the node it just
    // fired, but settled before the next one runs.
    setTimeout(() => this.onended?.(), 0);
  }
}

class MockContext {
  constructor(options) {
    this.options = options;
    this.state = 'suspended';
    this.currentTime = 0;
    this.sampleRate = 48000; // iOS commonly reports 48k, not 44.1k
    this.outputLatency = 0.012;
    this.destination = new MockNode('destination');
    this.created = [];
  }
  async resume() {
    this.state = 'running';
  }
  #make(kind, params) {
    const node = new MockNode(kind);
    for (const [key, init] of Object.entries(params)) {
      node[key] = new MockParam(`${kind}.${key}`, init);
    }
    this.created.push(node);
    return node;
  }
  createGain() {
    return this.#make('gain', { gain: 1 });
  }
  createOscillator() {
    const node = this.#make('oscillator', { frequency: 440 });
    node.type = 'sine';
    return node;
  }
  createBiquadFilter() {
    const node = this.#make('biquad', { frequency: 350, Q: 1 });
    node.type = 'lowpass';
    return node;
  }
  createDynamicsCompressor() {
    const node = this.#make('compressor', {
      threshold: -24,
      knee: 30,
      ratio: 12,
      attack: 0.003,
      release: 0.25,
    });
    // A read-only reading on the real node, not an AudioParam.
    node.reduction = 0;
    return node;
  }
  createChannelMerger(count) {
    const node = this.#make('merger', {});
    node.numberOfInputs = count;
    return node;
  }
  createPeriodicWave(real, imag) {
    // Not a node: real PeriodicWaves are opaque coefficient holders. Keeping
    // the arrays visible is what lets the phase tests check the actual math.
    return { real, imag };
  }
  createChannelSplitter(count) {
    const node = this.#make('splitter', {});
    node.numberOfOutputs = count;
    return node;
  }
  createAnalyser() {
    const node = this.#make('analyser', {});
    node.fftSize = 2048;
    // Silence by default; a test that cares writes its own samples in.
    node.samples = null;
    node.getFloatTimeDomainData = (array) => {
      for (let i = 0; i < array.length; i++) {
        array[i] = node.samples ? node.samples[i % node.samples.length] : 0;
      }
    };
    return node;
  }
  createBufferSource() {
    const node = this.#make('bufferSource', { playbackRate: 1 });
    node.buffer = null;
    return node;
  }
  createBuffer(channels, length, sampleRate) {
    return {
      sampleRate,
      length,
      duration: length / sampleRate,
      getChannelData: () => new Float32Array(length),
    };
  }
}

globalThis.AudioContext = MockContext;

const graph = await import('../src/lib/audio/graph.js');
const { curve, lastOutput } = await import('../src/lib/audio/engineEffect.js');
const phase = await import('../src/lib/audio/phase.js');
const { DEFAULTS } = await import('../src/lib/defaults.js');

/**
 * The real shipped defaults, with the few overrides these tests need.
 *
 * Built from DEFAULTS rather than hand-written. A hand-written copy drifts the
 * moment a voice is added — every graph test then fails on a missing parameter
 * group, which is noise, and worse, the tests stop exercising the values that
 * actually ship.
 */
function makeParams() {
  const params = structuredClone(DEFAULTS);
  // The engine's automatic rev band follows each car's shift light. Fixed here
  // so the mapping tests can state exactly which revs map where; the auto band
  // has its own test that turns it back on.
  Object.assign(params.engine, { autoBand: false, rpmFloorPct: 0, rpmCeilPct: 1 });
  return params;
}

function packet(over = {}) {
  return { seq: 1, t: 1000, rpm: 4000, rpm_max: 8000, gear: 3, susp: [0.08, 0.08, 0.08, 0.08], ...over };
}

/**
 * Identify the graph structurally rather than by creation order. graph.js owns a
 * single AudioContext for the life of the page, so every test shares one context
 * and `created` accumulates the one-shot nodes of earlier tests.
 *
 * Everything is traced from the two mergers outwards. Only the pairing of sends
 * to voices relies on order — a one-shot voice owns no permanent node to walk
 * back from — and that order is the EFFECTS array, cross-checked below against
 * the engine, which is the one chain that can be followed end to end.
 */
function topology(ctx) {
  const gains = ctx.created.filter((n) => n.kind === 'gain');
  const mergers = ctx.created.filter((n) => n.kind === 'merger');
  const limiter = ctx.created.find((n) => n.kind === 'compressor');
  const master = gains.find((g) => g.outputs.includes(limiter));
  // The gate is the only GAIN feeding master; the tone reaches it via a merger.
  const gate = gains.find((g) => g.outputs.includes(master));
  const merger = mergers.find((m) => m.outputs.includes(gate));
  const toneMerger = mergers.find((m) => m.outputs.includes(master));

  const intoMerger = gains.filter((g) => g.outputs.includes(merger));
  const sends = {};
  const ducks = {};
  const buses = {};
  graph.EFFECTS.forEach((key, index) => {
    const send = { left: intoMerger[index * 2], right: intoMerger[index * 2 + 1] };
    sends[key] = send;
    ducks[key] = gains.find((g) => g.outputs.includes(send.left));
    buses[key] = gains.find((g) => g.outputs.includes(ducks[key]));
  });

  const toneSend = gains.filter((g) => g.outputs.includes(toneMerger));
  const toneGain = gains.find((g) => g.outputs.includes(toneSend[0]));

  // Two oscillators are permanent: the engine's, and the ultrasonic keepalive.
  // The keepalive is created before the graph exists, so picking "the first
  // oscillator" would silently pick the wrong one — identify it the way the
  // rest of this function works, by what it is wired to. It is the only node
  // that reaches the destination without passing through the limiter.
  const isKeepalive = (n) => n.outputs[0]?.outputs?.includes(ctx.destination);
  const oscillators = ctx.created.filter((n) => n.kind === 'oscillator');
  const keepaliveOsc = oscillators.find(isKeepalive);
  const engineOsc = oscillators.find((n) => !isKeepalive(n));
  const engineGain = engineOsc.outputs[0];
  assert.equal(engineGain.outputs[0], buses.engine, 'bus ordering must match EFFECTS');

  return {
    limiter, master, gate, merger, toneMerger, toneGain,
    toneSend: { left: toneSend[0], right: toneSend[1] },
    engineOsc, engineGain,
    keepaliveOsc, keepaliveGain: keepaliveOsc?.outputs[0],
    engineBus: buses.engine,
    impactBus: buses.impact,
    shiftBus: buses.shift,
    screechBus: buses.screech,
    buses, ducks, sends,
  };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let params;
beforeEach(() => {
  params = makeParams();
  directWrites = [];
  // The graph is a module singleton, so hand-driven state has to be cleared.
  graph.setEngineTest(null, params);
  for (const key of graph.HELD_EFFECTS) {
    graph.setVoiceTest(key, null, params);
    graph.updateVoice(key, 0, params);
  }
});

test('graph starts, reaches the destination, and asks for low latency', async () => {
  const ctx = await graph.start(params);
  assert.equal(ctx.state, 'running');
  assert.equal(ctx.options.latencyHint, 'interactive');
  // No sampleRate requested: forcing 44.1k on a 48k device adds a resampler.
  assert.equal(ctx.options.sampleRate, undefined);

  const compressor = ctx.created.find((n) => n.kind === 'compressor');
  assert.ok(compressor.outputs.includes(ctx.destination), 'limiter must feed the output');
  assert.ok(graph.isRunning());
});

/**
 * The keepalive exists so iOS never hands the audio route back to Music while
 * the rig is parked in a menu — see `keepalive.js`. Every assertion here is a
 * way it could stop doing that job while still looking fine.
 */
test('keepalive: sounds, and reaches the output without passing through anything', async () => {
  const ctx = await graph.start(params);
  const { keepaliveOsc, keepaliveGain, gate, master, limiter } = topology(ctx);

  assert.ok(keepaliveOsc, 'there must be a keepalive oscillator');
  assert.ok(keepaliveOsc.started, 'it has to actually be running');

  // The whole point: every stage below can be and routinely is zero. Reaching
  // the destination through any of them would make the tone stop exactly when
  // it is needed, which is whenever the rig is silent.
  assert.deepEqual(
    keepaliveGain.outputs,
    [ctx.destination],
    'the keepalive must go straight to the destination and nowhere else'
  );
  for (const [name, node] of [['gate', gate], ['master', master], ['limiter', limiter]]) {
    assert.ok(!keepaliveGain.outputs.includes(node), `must not pass through ${name}`);
  }
});

test('keepalive: survives a shut gate and a zeroed master', async () => {
  const ctx = await graph.start(params);
  const { keepaliveGain } = topology(ctx);
  const before = keepaliveGain.gain.value;

  // Both of these silence the entire rig. Neither may touch the keepalive.
  graph.setGate(false);
  params.master.volume = 0;
  graph.applyParams(params);

  assert.equal(keepaliveGain.gain.value, before, 'master volume must not reach it');
  assert.ok(before > 0, 'and it must be audible to the sample stream at all');
});

test('keepalive: inaudible, unfeelable, and clear of Nyquist', async () => {
  const ctx = await graph.start(params);
  const { keepaliveOsc, keepaliveGain } = topology(ctx);

  const hz = keepaliveOsc.frequency.value;
  // Above hearing, and far above anything a bass shaker resonating at 40-60Hz
  // can move — that is what makes an ultrasonic keepalive free on this rig.
  assert.ok(hz >= 15000, `keepalive must be ultrasonic, got ${hz}Hz`);
  // Below Nyquist with margin. Fold this down and it becomes an audible whine,
  // which is worse than the problem it solves.
  assert.ok(hz < ctx.sampleRate / 2, `keepalive at ${hz}Hz aliases at ${ctx.sampleRate}Hz`);
  // Quiet enough to be nothing on headphones, loud enough to be unambiguously
  // non-zero in the samples WebKit is watching.
  assert.ok(keepaliveGain.gain.value > 0 && keepaliveGain.gain.value < 0.01);
});

test('keepalive: is not metered, so the routing readouts still say silent', async () => {
  const ctx = await graph.start(params);
  const { keepaliveGain } = topology(ctx);
  const splitter = ctx.created.find((n) => n.kind === 'splitter');

  // Meters tap the limiter. If the keepalive were in front of them the level
  // readouts could never read silent and the "is anything plugged in here?"
  // check the routing panel exists for would be dead.
  assert.ok(splitter, 'the meters must exist for this to mean anything');
  assert.ok(!keepaliveGain.outputs.includes(splitter), 'keepalive must miss the meters');
});

test('C2: nothing assigns a live AudioParam once packets are flowing', async () => {
  await graph.start(params);

  beginLivePhase(); // everything from here mimics the live path
  for (let rpm = 1000; rpm <= 8000; rpm += 250) {
    graph.update(packet({ rpm }), params);
  }
  graph.setGate(true);
  graph.setGate(false);
  params.engine.freqMax = 65;
  params.master.volume = 0.5;
  graph.applyParams(params);
  graph.shift.fire(params);
  graph.impact.fire(3.0, params);

  assert.deepEqual(
    directWrites,
    [],
    `direct AudioParam writes on the live path: ${directWrites.join(', ')}`
  );
});

test('engine gain is scheduled, and rises monotonically to redline', async () => {
  const ctx = await graph.start(params);
  const { engineGain } = topology(ctx);

  const levels = [];
  for (const rpm of [0, 2000, 4000, 6000, 8000]) {
    graph.update(packet({ rpm }), params);
    const call = engineGain.gain.last('setTargetAtTime');
    assert.ok(call, 'engine gain must be ramped, never assigned');
    levels.push(call[1]);
  }

  for (let i = 1; i < levels.length; i++) {
    assert.ok(levels[i] > levels[i - 1], `level must rise: ${levels}`);
  }
  // Idle sits on the floor, redline reaches full level.
  assert.ok(Math.abs(levels[0] - params.engine.floor * params.engine.volume) < 1e-9);
  assert.ok(Math.abs(levels[4] - params.engine.volume) < 1e-9);
});

test('engine pitch sweeps with revs, and holds still when the range is closed', async () => {
  const ctx = await graph.start(params);
  const { engineOsc } = topology(ctx);

  graph.update(packet({ rpm: 0 }), params);
  const atIdle = engineOsc.frequency.last('setTargetAtTime')[1];
  graph.update(packet({ rpm: 8000 }), params);
  const atLimit = engineOsc.frequency.last('setTargetAtTime')[1];

  assert.ok(Math.abs(atIdle - params.engine.freqMin) < 1e-9, 'idle sits at the low end');
  assert.ok(Math.abs(atLimit - params.engine.freqMax) < 1e-9, 'the limit reaches the high end');
  assert.ok(atLimit > atIdle, 'pitch must follow revs');

  // Both ends equal is the original fixed-frequency behaviour.
  params.engine.freqMin = params.engine.freqMax = 42;
  for (const rpm of [0, 4000, 8000]) {
    graph.update(packet({ rpm }), params);
    assert.equal(engineOsc.frequency.last('setTargetAtTime')[1], 42);
  }
});

test('the rev band maps the part of the range actually driven in', async () => {
  const ctx = await graph.start(params);
  const { engineGain } = topology(ctx);
  const REDLINE = 11000;

  const levelAt = (rpm) => {
    graph.update(packet({ rpm, rpm_max: REDLINE }), params);
    return engineGain.gain.last('setTargetAtTime')[1];
  };

  // A Super Formula lives between roughly 8000 and its limit. Across the whole
  // range, that band is squeezed into the top of the curve and barely moves.
  params.engine.rpmFloorPct = 0;
  params.engine.rpmCeilPct = 1;
  const wholeRange = levelAt(REDLINE) - levelAt(8000);

  // Mapped to the band actually used, the same rpm span drives far more of it.
  params.engine.rpmFloorPct = 8000 / REDLINE;
  const banded = levelAt(REDLINE) - levelAt(8000);

  const idle = params.engine.floor * params.engine.volume;
  assert.ok(banded > wholeRange * 2, `band ${banded} should dwarf ${wholeRange}`);
  assert.ok(Math.abs(levelAt(8000) - idle) < 1e-9, 'the band floor reads as idle');
  assert.ok(Math.abs(levelAt(REDLINE) - params.engine.volume) < 1e-9, 'and its top reads as full');

  // Below the band is idle, not negative.
  assert.ok(Math.abs(levelAt(2000) - idle) < 1e-9);
});

test('engine curve is non-linear, so it does not feel flat until redline', () => {
  // A linear curve would put the midpoint halfway; the default must sit lower.
  const mid = curve(0.5, 0.25, 1.5);
  const linearMid = 0.25 + 0.75 * 0.5;
  assert.ok(mid < linearMid, 'default curve must bend below linear');
  assert.equal(curve(0, 0.25, 1.5), 0.25);
  assert.equal(curve(1, 0.25, 1.5), 1);
  // Out-of-range RPM must not produce out-of-range gain.
  assert.equal(curve(1.4, 0.25, 1.5), 1);
  assert.equal(curve(-0.2, 0.25, 1.5), 0.25);
});

test('the auto band follows the car, so a race car actually sweeps', async () => {
  const ctx = await graph.start(params);
  const { engineOsc, engineGain } = topology(ctx);
  // A Super Formula: GT7 reports the shift light at 9000 of an 11000 limit, and
  // it is driven almost entirely between the two.
  const CAR = { rpm_max: 11000, rpm_min: 9000 };

  const sweep = (rpm) => {
    graph.update(packet({ rpm, ...CAR }), params);
    return {
      freq: engineOsc.frequency.last('setTargetAtTime')[1],
      level: engineGain.gain.last('setTargetAtTime')[1],
    };
  };

  // The revs a real lap in this car actually used, measured from telemetry.
  const LAP_LOW = 3474;
  const LAP_HIGH = 9216;

  params.engine.autoBand = false;
  params.engine.rpmFloorPct = 0.25;
  const fixedSwing = sweep(LAP_HIGH).freq - sweep(LAP_LOW).freq;

  params.engine.autoBand = true;
  const autoLow = sweep(LAP_LOW);
  const autoHigh = sweep(LAP_HIGH);
  const autoSwing = autoHigh.freq - autoLow.freq;

  assert.ok(
    autoSwing > fixedSwing,
    `auto must sweep more across the revs actually used: ${autoSwing} vs ${fixedSwing}`
  );
  // The whole point: the lap should span nearly the entire configured range
  // rather than a corner of it.
  const fullRange = params.engine.freqMax - params.engine.freqMin;
  assert.ok(autoSwing > fullRange * 0.9, `expected a near-full sweep, got ${autoSwing}`);
  // Most of the available swing (floor to full, at this volume), whatever the
  // shipped defaults happen to set those to.
  const availableSwing = params.engine.volume * (1 - params.engine.floor);
  assert.ok(
    autoHigh.level - autoLow.level > availableSwing * 0.8,
    'and level should change by a lot, not a little'
  );

  // At the shift light and above, everything reads as flat out.
  assert.ok(Math.abs(sweep(9000).freq - params.engine.freqMax) < 1e-9);
  assert.ok(Math.abs(sweep(11000).freq - params.engine.freqMax) < 1e-9);
  // Crawling below the band is idle, not silence.
  assert.ok(Math.abs(sweep(1000).freq - params.engine.freqMin) < 1e-9);
});

test('the engine test maps through the same band as the game', async () => {
  const ctx = await graph.start(params);
  const { engineOsc } = topology(ctx);
  params.engine.autoBand = true;

  // Drive first so the graph learns the car, exactly as a session would.
  graph.update(packet({ rpm: 9000, rpm_max: 11000, rpm_min: 9000 }), params);
  const live = engineOsc.frequency.last('setTargetAtTime')[1];

  // The hand test at the same RPM must land on the same frequency; a test that
  // sweeps a different range than the game is why the two felt unrelated.
  graph.setEngineTest(9000, params);
  assert.ok(
    Math.abs(engineOsc.frequency.last('setTargetAtTime')[1] - live) < 1e-9,
    'the hold test must match what driving produces'
  );
  graph.setEngineTest(null, params);
});

test('the cluster reads the same numbers the oscillator was given', async () => {
  const ctx = await graph.start(params);
  const { engineOsc, engineGain } = topology(ctx);
  params.engine.autoBand = true;

  graph.update(packet({ rpm: 7000, rpm_max: 11000, rpm_min: 9000 }), params);

  // The waveform is drawn from this, so any drift here is drift on screen.
  const out = lastOutput();
  assert.equal(out.hz, engineOsc.frequency.last('setTargetAtTime')[1], 'frequency must match');
  assert.equal(out.level, engineGain.gain.last('setTargetAtTime')[1], 'level must match');
  // And it reports the band, so the dial can draw the mapped segment.
  assert.ok(Math.abs(out.bandFrom - 3300) < 1, `band from ${out.bandFrom}`);
  assert.ok(Math.abs(out.bandTo - 9000) < 1, `band to ${out.bandTo}`);
  assert.ok(out.norm > 0 && out.norm < 1);
});

test('ducking is reported so the screen can show it', async () => {
  await graph.start(params);
  params.shift.priority = true;

  assert.equal(graph.duckedEffects().size, 0, 'nothing ducked at rest');
  graph.fireShift(params);
  const ducked = graph.duckedEffects();
  assert.ok(ducked.has('engine'), 'the engine is pulled down');
  assert.ok(!ducked.has('shift'), 'the source is not');

  await sleep(220);
  assert.equal(graph.duckedEffects().size, 0, 'and released again');
});

test('screech reports whether it is sounding', async () => {
  await graph.start(params);
  assert.equal(graph.screechActive(), false);
  graph.updateScreech(0.8, params);
  assert.equal(graph.screechActive(), true);
  graph.updateScreech(0, params);
  assert.equal(graph.screechActive(), false);
});

test('gate ramps rather than switching, so mutes cannot click', async () => {
  const ctx = await graph.start(params);
  const { gate } = topology(ctx);
  graph.setGate(true);
  const call = gate.gain.last('setTargetAtTime');
  assert.equal(call[1], 1);
  assert.ok(call[3] > 0, 'must ramp with a time constant');

  graph.setGate(false);
  assert.equal(gate.gain.last('setTargetAtTime')[1], 0);
});

test('solo isolates one effect, mute silences just that one', async () => {
  const ctx = await graph.start(params);
  const { engineBus, impactBus, shiftBus } = topology(ctx);
  const level = (bus) => bus.gain.last('setTargetAtTime')[1];

  params.engine.solo = true;
  graph.applyParams(params);
  assert.equal(level(engineBus), 1, 'soloed effect stays audible');
  assert.equal(level(impactBus), 0, 'others are muted');
  assert.equal(level(shiftBus), 0);

  params.engine.solo = false;
  params.impact.enabled = false;
  graph.applyParams(params);
  assert.equal(level(engineBus), 1);
  assert.equal(level(impactBus), 0, 'muted effect stays silent');
  assert.equal(level(shiftBus), 1, 'unrelated effects come back');
});

test('effectAudible reports what solo and mute actually do', async () => {
  await graph.start(params);
  assert.equal(graph.effectAudible('shift', params), true);

  params.shift.enabled = false;
  assert.equal(graph.effectAudible('shift', params), false, 'muted is inaudible');

  params.shift.enabled = true;
  params.engine.solo = true;
  assert.equal(graph.effectAudible('shift', params), false, 'soloing elsewhere silences it');
  assert.equal(graph.effectAudible('engine', params), true);

  params.shift.solo = true;
  assert.equal(graph.effectAudible('shift', params), true, 'co-soloed is audible again');
});

test('an impact is a tone at the configured frequency, not noise', async () => {
  const ctx = await graph.start(params);
  const before = ctx.created.length;
  params.impact.freq = 47;
  graph.impact.fire(4.5, params);

  const fresh = ctx.created.slice(before);
  // A shaker only moves near resonance, so the energy has to be at one frequency.
  const osc = fresh.find((n) => n.kind === 'oscillator');
  assert.ok(osc, 'must play a tone');
  assert.equal(osc.frequency.value, 47);
  assert.equal(osc.type, params.impact.wave);
  assert.equal(fresh.find((n) => n.kind === 'bufferSource'), undefined, 'no noise');
  assert.equal(fresh.find((n) => n.kind === 'biquad'), undefined, 'no filter needed');
  assert.ok(osc.started && osc.stopped, 'shot must be scheduled and released');
});

test('each voice plays the waveform it was given', async () => {
  const ctx = await graph.start(params);

  // The picker must reach the oscillator, or it is decoration.
  params.impact.wave = 'sawtooth';
  params.shift.wave = 'square';
  let before = ctx.created.length;
  graph.impact.fire(4.5, params);
  assert.equal(ctx.created.slice(before).find((n) => n.kind === 'oscillator').type, 'sawtooth');

  before = ctx.created.length;
  graph.shift.fire(params);
  assert.equal(ctx.created.slice(before).find((n) => n.kind === 'oscillator').type, 'square');

  // Screech holds one oscillator for the life of the page, so its shape has to
  // follow the picker rather than being fixed at construction.
  const { screechBus } = topology(ctx);
  const screechOsc = ctx.created.find(
    (n) => n.kind === 'oscillator' && n.outputs[0]?.outputs?.includes(screechBus)
  );
  params.screech.wave = 'triangle';
  graph.applyParams(params);
  assert.equal(screechOsc.type, 'triangle');
});

test('the impact envelope walks attack, decay, sustain, release in order', async () => {
  const ctx = await graph.start(params);
  Object.assign(params.impact, {
    attackMs: 10, decayMs: 50, sustain: 0.5, holdMs: 40, releaseMs: 100, volume: 1,
  });
  const before = ctx.created.length;
  // 3x threshold is the cap, so this fires at full strength.
  graph.impact.fire(params.impact.thresholdMm * 3, params);

  const shot = ctx.created.slice(before).find((n) => n.kind === 'gain');
  const events = shot.gain.calls.map(([kind, value, time]) => ({ kind, value, time }));
  const [start, attack, decay, holdEnd, release, silence] = events;

  assert.equal(start.value, 0, 'starts from silence');
  assert.equal(attack.kind, 'linearRamp');
  assert.equal(attack.value, 1, 'attack reaches full level');
  assert.equal(decay.kind, 'expRamp');
  assert.ok(Math.abs(decay.value - 0.5) < 1e-9, 'decays to the sustain level');
  assert.equal(holdEnd.value, 0.5, 'sustain is held flat');
  assert.equal(release.kind, 'expRamp');
  assert.ok(release.value > 0, 'exponential ramps cannot reach zero');
  assert.equal(silence.value, 0, 'pinned to silence so nothing lingers');

  // Segment timing must follow the sliders.
  assert.ok(Math.abs(attack.time - start.time - 0.01) < 1e-9, 'attack is 10ms');
  assert.ok(Math.abs(decay.time - attack.time - 0.05) < 1e-9, 'decay is 50ms');
  assert.ok(Math.abs(holdEnd.time - decay.time - 0.04) < 1e-9, 'hold is 40ms');
  assert.ok(Math.abs(release.time - holdEnd.time - 0.1) < 1e-9, 'release is 100ms');
});

test('sustain at zero still produces a valid percussive envelope', async () => {
  const ctx = await graph.start(params);
  params.impact.sustain = 0;
  const before = ctx.created.length;
  graph.impact.fire(9, params);

  const shot = ctx.created.slice(before).find((n) => n.kind === 'gain');
  // Every exponential ramp target must stay positive or Web Audio throws.
  for (const [kind, value] of shot.gain.calls) {
    if (kind === 'expRamp') assert.ok(value > 0, `expRamp to ${value} is invalid`);
  }
});

test('impact strength scales with how hard the wheel was hit', async () => {
  const ctx = await graph.start(params);
  params.impact.volume = 1;

  const peakFor = (deltaMm) => {
    const before = ctx.created.length;
    graph.impact.fire(deltaMm, params);
    const shot = ctx.created.slice(before).find((n) => n.kind === 'gain');
    return shot.gain.last('linearRamp')[1];
  };

  const ripple = peakFor(params.impact.thresholdMm);
  const kerb = peakFor(params.impact.thresholdMm * 3);
  assert.ok(kerb > ripple, 'a kerb must land harder than a ripple');
  assert.ok(Math.abs(kerb - 1) < 1e-9, 'and 3x threshold is full strength');
  assert.ok(Math.abs(peakFor(99) - 1) < 1e-9, 'capped so one hit cannot swamp the mix');
});

test('a gear shift is a short tonal punch at the configured frequency', async () => {
  const ctx = await graph.start(params);
  const before = ctx.created.length;
  params.shift.freq = 42;
  graph.shift.fire(params);

  const fresh = ctx.created.slice(before);
  const osc = fresh.find((n) => n.kind === 'oscillator');
  assert.equal(osc.type, params.shift.wave);
  assert.equal(osc.frequency.value, 42);

  const gain = fresh.find((n) => n.kind === 'gain');
  const attack = gain.gain.last('linearRamp');
  const decay = gain.gain.last('expRamp');
  // Punch, not wobble: the whole event is well under a quarter second.
  assert.ok(decay[2] - attack[2] < 0.25);
});

test('a prioritised event ducks the others, then lets them back', async () => {
  const ctx = await graph.start(params);
  const { ducks } = topology(ctx);

  // Count calls rather than inspecting the last one: the graph is a singleton,
  // so these params carry scheduling history from earlier tests.
  const shiftDuckCalls = ducks.shift.gain.calls.length;
  params.shift.priority = true;
  // Impact ships prioritised too, and peers share the front — force it back to
  // the crowd so this test sees it ducked like the rest.
  params.impact.priority = false;
  graph.fireShift(params);

  assert.equal(ducks.engine.gain.last('setTargetAtTime')[1], params.duck.amount);
  assert.equal(ducks.impact.gain.last('setTargetAtTime')[1], params.duck.amount);
  assert.equal(ducks.shift.gain.calls.length, shiftDuckCalls, 'the source must not duck itself');

  // Shift envelope is ~93ms; the release is scheduled for the end of it.
  await sleep(220);
  assert.equal(ducks.engine.gain.last('setTargetAtTime')[1], 1, 'must recover afterwards');
});

test('without priority nothing ducks', async () => {
  const ctx = await graph.start(params);
  const { ducks } = topology(ctx);
  params.shift.priority = false;
  params.impact.priority = false;
  const before = ducks.engine.gain.calls.length;

  graph.fireShift(params);
  graph.fireImpact(4, params);

  assert.equal(ducks.engine.gain.calls.length, before, 'unprioritised must change nothing');
});

test('two prioritised effects do not duck each other', async () => {
  const ctx = await graph.start(params);
  const { ducks } = topology(ctx);

  const impactDuckCalls = ducks.impact.gain.calls.length;
  params.shift.priority = true;
  params.impact.priority = true;
  graph.fireShift(params);

  assert.equal(ducks.impact.gain.calls.length, impactDuckCalls, 'peers share the front');
  assert.equal(ducks.engine.gain.last('setTargetAtTime')[1], params.duck.amount);

  await sleep(200); // let this shot's release fire before the next test looks
});

test('the engine test holds a chosen RPM and overrides telemetry', async () => {
  const ctx = await graph.start(params);
  const { engineGain, gate } = topology(ctx);

  graph.setEngineTest(4000, params);
  assert.equal(graph.engineTestActive(), true);
  // Must be audible while parked, when the gate would otherwise be shut.
  assert.equal(gate.gain.last('setTargetAtTime')[1], 1, 'test opens the gate');
  const held = engineGain.gain.last('setTargetAtTime')[1];
  assert.ok(held > 0);

  // Telemetry must not fight the hand-driven level.
  graph.update({ rpm: 500, rpm_max: 8000 }, params);
  assert.equal(engineGain.gain.last('setTargetAtTime')[1], held, 'packets are ignored while testing');

  // A higher test RPM must read louder, same as the real curve.
  graph.setEngineTest(7000, params);
  assert.ok(engineGain.gain.last('setTargetAtTime')[1] > held);

  graph.setEngineTest(null, params);
  assert.equal(graph.engineTestActive(), false);
  assert.equal(gate.gain.last('setTargetAtTime')[1], 0, 'gate closes again when parked');
  graph.update({ rpm: 6000, rpm_max: 8000 }, params);
  assert.ok(engineGain.gain.last('setTargetAtTime')[1] > 0, 'telemetry takes back over');
});

test('a test fire takes the real signal path, gate included', async () => {
  const ctx = await graph.start(params);
  const { gate, ducks } = topology(ctx);
  const before = ctx.created.length;

  params.shift.priority = true;
  graph.fireTest('shift', params);

  // Parked, but the shot must still be felt: the gate is held open for it.
  assert.equal(gate.gain.last('setTargetAtTime')[1], 1);
  assert.ok(ctx.created.slice(before).some((n) => n.kind === 'oscillator'), 'fires the real effect');
  // And it ducks exactly like the real event would, so tuning transfers.
  assert.equal(ducks.engine.gain.last('setTargetAtTime')[1], params.duck.amount);

  await sleep(300);
  assert.equal(gate.gain.last('setTargetAtTime')[1], 0, 'gate returns to telemetry control');
});

test('an impact test fires a full-strength hit', async () => {
  const ctx = await graph.start(params);
  const before = ctx.created.length;
  graph.fireTest('impact', params);

  const shotGain = ctx.created.slice(before).find((n) => n.kind === 'gain');
  const peak = shotGain.gain.last('linearRamp')[1];
  // Real hits scale to the cap at 3x threshold; the test should sit there.
  assert.ok(Math.abs(peak - params.impact.volume) < 1e-9, `expected full strength, got ${peak}`);

  // A test fire holds the gate open for the length of the shot, and the graph is
  // a singleton — so wait it out rather than leaking an open gate into whichever
  // test runs next.
  await sleep(params.impact.attackMs + params.impact.decayMs + params.impact.holdMs +
    params.impact.releaseMs + 200);
});

test('screech opens with an ADSR and holds for as long as the slide lasts', async () => {
  const ctx = await graph.start(params);
  const { screechBus } = topology(ctx);
  const screechGain = ctx.created.find((n) => n.outputs.includes(screechBus));

  // Scoped to this note-on: the graph is a singleton and carries the
  // scheduling history of every earlier test.
  const before = screechGain.gain.calls.length;
  graph.updateScreech(1, params);
  const calls = screechGain.gain.calls.slice(before);
  const attack = calls.find(([kind]) => kind === 'linearRamp');
  assert.ok(attack, 'note-on must ramp up');
  assert.equal(attack[1], params.screech.volume, 'attack reaches the full level');
  const decay = calls.filter(([kind]) => kind === 'linearRamp')[1];
  assert.ok(
    Math.abs(decay[1] - params.screech.volume * params.screech.sustain) < 1e-9,
    'then settles to the sustain level'
  );

  // Still sliding: no new note, the envelope is already running.
  const held = screechGain.gain.calls.length;
  graph.updateScreech(1, params);
  assert.equal(screechGain.gain.calls.length, held, 'must not retrigger while held');

  graph.updateScreech(0, params);
  const release = screechGain.gain.last('linearRamp');
  assert.equal(release[1], 0, 'note-off releases to silence');
});

test('screech intensity scales with how hard the car is sliding', async () => {
  const ctx = await graph.start(params);
  const { screechBus } = topology(ctx);
  const screechGain = ctx.created.find((n) => n.outputs.includes(screechBus));

  // Scoped to calls made by this note-on: the graph is a singleton and carries
  // scheduling history from earlier tests.
  const peakFor = (intensity) => {
    graph.updateScreech(0, params);
    const before = screechGain.gain.calls.length;
    graph.updateScreech(intensity, params);
    return screechGain.gain.calls.slice(before).find(([kind]) => kind === 'linearRamp')[1];
  };

  assert.ok(peakFor(1) > peakFor(0.25), 'a big slide must be stronger than a twitch');
});

test('a slide ducks other effects for its whole length, not a fixed time', async () => {
  const ctx = await graph.start(params);
  const { ducks } = topology(ctx);
  params.screech.priority = true;

  graph.updateScreech(1, params);
  assert.equal(ducks.engine.gain.last('setTargetAtTime')[1], params.duck.amount);

  // Well past any one-shot duration; a slide is still a slide.
  await sleep(250);
  assert.equal(
    ducks.engine.gain.last('setTargetAtTime')[1],
    params.duck.amount,
    'must stay ducked while sliding'
  );

  graph.updateScreech(0, params);
  assert.equal(ducks.engine.gain.last('setTargetAtTime')[1], 1, 'released when it grips');
});

test('closing the gate silences a slide in progress', async () => {
  const ctx = await graph.start(params);
  const { screechBus } = topology(ctx);
  const screechGain = ctx.created.find((n) => n.outputs.includes(screechBus));

  graph.setGate(true);
  graph.updateScreech(1, params);
  graph.setGate(false);
  assert.equal(screechGain.gain.last('setTargetAtTime')[1], 0, 'no drone through a load screen');

  // And the next slide must start cleanly rather than thinking it is still held.
  graph.setGate(true);
  graph.updateScreech(1, params);
  assert.ok(screechGain.gain.last('linearRamp'), 'a fresh note-on');
});

test('the test tone bypasses the gate so it works while parked', async () => {
  const ctx = await graph.start(params);
  const { gate, toneGain, toneMerger, master } = topology(ctx);
  assert.ok(!toneGain.outputs.includes(gate), 'tone must not route through the gate');
  // It is routed like every other voice, so it reaches master via its own merger
  // rather than directly — that is what lets it be sent to one side.
  assert.ok(toneMerger.outputs.includes(master), 'tone reaches master past the gate');

  graph.tone.setEnabled(true, params);
  assert.equal(toneGain.gain.last('setTargetAtTime')[1], params.tone.volume);
  graph.tone.setEnabled(false, params);
  assert.equal(toneGain.gain.last('setTargetAtTime')[1], 0);
});

// -- channel routing -------------------------------------------------------

test('every voice reaches both channels by default, at full level', async () => {
  const ctx = await graph.start(params);
  const { sends, merger } = topology(ctx);

  for (const key of graph.EFFECTS) {
    const send = sends[key];
    assert.ok(send.left && send.right, `${key} must have both sends`);
    // A stereo panner would put 0.707 on each side at centre. Two shakers each
    // want the whole signal, and a one-shaker rig wants nothing thrown away.
    assert.equal(send.left.gain.value, 1, `${key} left must be full level`);
    assert.equal(send.right.gain.value, 1, `${key} right must be full level`);
  }

  // The sends must land on opposite halves of the merger, or routing is a no-op.
  const left = sends.engine.left.links.find((l) => l.target === merger);
  const right = sends.engine.right.links.find((l) => l.target === merger);
  assert.equal(left.input, 0, 'left send feeds merger input 0');
  assert.equal(right.input, 1, 'right send feeds merger input 1');
});

test('routing a voice to one side silences the other, and only for that voice', async () => {
  const ctx = await graph.start(params);
  const { sends } = topology(ctx);
  const level = (send) => ({
    left: send.left.gain.last('setTargetAtTime')?.[1] ?? send.left.gain.value,
    right: send.right.gain.last('setTargetAtTime')?.[1] ?? send.right.gain.value,
  });

  params.shift.channel = 'left';
  params.screech.channel = 'right';
  graph.applyParams(params);

  assert.deepEqual(level(sends.shift), { left: 1, right: 0 }, 'shift goes left only');
  assert.deepEqual(level(sends.screech), { left: 0, right: 1 }, 'screech goes right only');
  assert.deepEqual(level(sends.engine), { left: 1, right: 1 }, 'the rest are untouched');

  params.shift.channel = 'both';
  graph.applyParams(params);
  assert.deepEqual(level(sends.shift), { left: 1, right: 1 }, 'and it comes back');
});

test('routing changes are ramped, so moving a voice cannot click', async () => {
  const ctx = await graph.start(params);
  const { sends } = topology(ctx);

  beginLivePhase();
  params.road.channel = 'right';
  graph.applyParams(params);

  assert.ok(sends.road.left.gain.last('setTargetAtTime'), 'must be scheduled');
  assert.deepEqual(directWrites, [], `direct writes: ${directWrites.join(', ')}`);
});

test('the output is metered per channel, after the limiter', async () => {
  const ctx = await graph.start(params);
  const { limiter } = topology(ctx);

  const splitter = ctx.created.find((n) => n.kind === 'splitter');
  assert.ok(limiter.outputs.includes(splitter), 'meters must read the real output');

  const analysers = ctx.created.filter((n) => n.kind === 'analyser');
  assert.equal(analysers.length, 2, 'one per channel');
  assert.deepEqual(graph.channelLevels(), { left: 0, right: 0 }, 'silence reads as silence');

  // A half-scale square on the left only: the question the meters exist to
  // answer is whether a channel is carrying something you cannot feel.
  analysers[0].samples = new Float32Array([0.5, -0.5]);
  const levels = graph.channelLevels();
  assert.ok(Math.abs(levels.left - 0.5) < 1e-6, `expected 0.5, got ${levels.left}`);
  assert.equal(levels.right, 0, 'the unused channel must read empty');
  analysers[0].samples = null;
});

test('limiter gain reduction is reported so a squashed mix is visible', async () => {
  const ctx = await graph.start(params);
  const { limiter } = topology(ctx);
  assert.equal(graph.limiterReduction(), 0);
  limiter.reduction = -8.5;
  assert.equal(graph.limiterReduction(), -8.5);
  limiter.reduction = 0;
});

// -- the voices added after the first four ---------------------------------

test('a downshift is the same thump, softer and lower', async () => {
  const ctx = await graph.start(params);
  params.shift.freq = 50;
  params.shift.volume = 1;
  params.shift.downLevel = 0.5;
  params.shift.downFreqOffset = -10;

  const fire = (direction) => {
    const before = ctx.created.length;
    graph.fireShift(params, direction);
    const fresh = ctx.created.slice(before);
    return {
      freq: fresh.find((n) => n.kind === 'oscillator').frequency.value,
      peak: fresh.find((n) => n.kind === 'gain').gain.last('linearRamp')[1],
    };
  };

  const up = fire('up');
  const down = fire('down');
  assert.equal(up.freq, 50);
  assert.equal(down.freq, 40, 'downshift sits lower');
  assert.ok(Math.abs(up.peak - 1) < 1e-9);
  assert.ok(Math.abs(down.peak - 0.5) < 1e-9, 'and lands softer');

  // Neutral settings must make the two indistinguishable again.
  params.shift.downLevel = 1;
  params.shift.downFreqOffset = 0;
  const evened = fire('down');
  assert.equal(evened.freq, up.freq);
  assert.ok(Math.abs(evened.peak - up.peak) < 1e-9);
});

test('a big boost dump lands harder than a small one, and is capped', async () => {
  const ctx = await graph.start(params);
  params.boost.volume = 1;

  const peakFor = (strength) => {
    const before = ctx.created.length;
    graph.fireBoost(params, strength);
    return ctx.created.slice(before).find((n) => n.kind === 'gain').gain.last('linearRamp')[1];
  };

  assert.ok(peakFor(1) > peakFor(0.3), 'a full dump must outweigh a small one');
  assert.ok(Math.abs(peakFor(1) - 1) < 1e-9);
  assert.ok(Math.abs(peakFor(4) - 1) < 1e-9, 'capped so one lift cannot swamp the mix');
});

test('a pulsed voice chops between silence and unity, and is never assigned', async () => {
  const ctx = await graph.start(params);
  const { buses } = topology(ctx);

  // osc -> chop -> level -> bus. The chop's intrinsic value plus a square LFO of
  // the same depth is what makes the gate full rather than a wobble.
  const level = ctx.created.find((n) => n.kind === 'gain' && n.outputs.includes(buses.revlimit));
  const chop = ctx.created.find((n) => n.kind === 'gain' && n.outputs.includes(level));
  assert.ok(chop, 'must have a chop stage');
  assert.equal(chop.gain.value, 0.5, 'intrinsic sits at half');
  const depth = ctx.created.find((n) => n.kind === 'gain' && n.outputs.includes(chop.gain));
  assert.ok(depth && depth.gain.value === 0.5, 'the LFO swings it the rest of the way');

  beginLivePhase();
  graph.updateVoice('revlimit', 1, params);
  assert.equal(level.gain.last('setTargetAtTime')[1], params.revlimit.volume);
  graph.updateVoice('revlimit', 0, params);
  assert.equal(level.gain.last('setTargetAtTime')[1], 0);
  assert.deepEqual(directWrites, [], `direct writes: ${directWrites.join(', ')}`);
});

test('held voices report themselves, and are dropped when the gate shuts', async () => {
  await graph.start(params);
  graph.setGate(true);

  for (const key of ['road', 'lockup', 'brake', 'screech']) {
    graph.updateVoice(key, 0.8, params);
    assert.equal(graph.voiceHeld(key), true, `${key} must report that it is sounding`);
  }

  graph.setGate(false);
  for (const key of ['road', 'lockup', 'brake', 'screech']) {
    assert.equal(graph.voiceHeld(key), false, `${key} must not drone through a load screen`);
  }
});

test('a hand-held voice test overrides telemetry and opens the gate', async () => {
  const ctx = await graph.start(params);
  const { gate } = topology(ctx);

  graph.setVoiceTest('brake', 1, params);
  assert.equal(graph.voiceTestActive('brake'), true);
  assert.equal(gate.gain.last('setTargetAtTime')[1], 1, 'must be felt while parked');

  // Telemetry must not release a voice the user is holding by hand.
  graph.updateVoice('brake', 0, params);
  assert.equal(graph.voiceHeld('brake'), true, 'packets are ignored while testing');

  graph.setVoiceTest('brake', null, params);
  assert.equal(graph.voiceHeld('brake'), false);
  assert.equal(gate.gain.last('setTargetAtTime')[1], 0, 'gate closes again when parked');
});

test('solo and mute cover every voice, not just the original four', async () => {
  await graph.start(params);
  // A muted solo is the degenerate case: a solo on something that cannot sound
  // silences everything, which is correct and worth pinning down since it
  // looks like a bug from the driver's seat.
  params.road.enabled = false;
  params.road.solo = true;
  for (const key of graph.EFFECTS) {
    assert.equal(graph.effectAudible(key, params), false, `${key} with a muted solo`);
  }

  params.road.enabled = true;
  for (const key of graph.EFFECTS) {
    assert.equal(
      graph.effectAudible(key, params),
      key === 'road',
      `${key} must respect a solo elsewhere`
    );
  }
});

test('a voice assigned to another device is silent here, and does not solo-lock', async () => {
  await graph.start(params);
  graph.setDeviceZone('A');
  params.engine.zone = 'B';

  assert.equal(graph.effectAudible('engine', params), false, 'the other phone plays it');
  assert.equal(graph.effectAudible('shift', params), true, 'this one still plays its own');

  // Soloing a voice that belongs to the other device must not silence this one
  // completely — that reads as a dead rig rather than as a routing choice.
  params.engine.solo = true;
  assert.equal(graph.effectAudible('shift', params), true, 'solo elsewhere is not our solo');

  params.engine.solo = false;
  params.engine.zone = 'all';
  graph.setDeviceZone('all');
  assert.equal(graph.effectAudible('engine', params), true, 'and it comes back');
});

// -- phase -----------------------------------------------------------------

test('phase zero stays on the native oscillator; off zero swaps in a rotated wave', async () => {
  const ctx = await graph.start(params);
  // Shots read phase at fire time, so a fresh node shows the whole path.
  let before = ctx.created.length;
  graph.shift.fire(params); // phaseDeg ships at 0
  let osc = ctx.created.slice(before).find((n) => n.kind === 'oscillator');
  assert.equal(osc.type, params.shift.wave, 'the default sound must be the native one, bit for bit');
  assert.equal(osc.periodicWave, undefined);

  params.shift.phaseDeg = 90;
  before = ctx.created.length;
  graph.shift.fire(params);
  osc = ctx.created.slice(before).find((n) => n.kind === 'oscillator');
  assert.equal(osc.type, 'custom');
  assert.ok(osc.periodicWave, 'a shifted shot must carry the rotated wave');
});

test('the rotation is the textbook one, and the knob cannot change the level', async () => {
  const ctx = await graph.start(params);
  const sine90 = phase.phasedWave(ctx, 'sine', 90);
  assert.ok(Math.abs(sine90.real[1] - 1) < 1e-6, '90 degrees turns sine into cosine');
  assert.ok(Math.abs(sine90.imag[1]) < 1e-6);
  const sine180 = phase.phasedWave(ctx, 'sine', 180);
  assert.ok(Math.abs(sine180.imag[1] + 1) < 1e-6, '180 degrees is a polarity inversion');
  // Each harmonic keeps its energy whatever the angle — a phase shift is a pure
  // time shift, which is what stops this slider doubling as a volume control.
  const square = phase.phasedWave(ctx, 'square', 45);
  for (const n of [1, 3, 5]) {
    const magnitude = Math.hypot(square.real[n], square.imag[n]);
    assert.ok(Math.abs(magnitude - 4 / (n * Math.PI)) < 1e-6, `harmonic ${n} lost energy`);
  }
  assert.equal(square.real[2], 0, 'a square has no even harmonics to rotate');
  // And the same angle on the same context is the same object, not a rebuild.
  assert.equal(phase.phasedWave(ctx, 'triangle', 45), phase.phasedWave(ctx, 'triangle', 45));
});

test('a held voice re-applies its wave only when the waveform actually changes', async () => {
  const ctx = await graph.start(params);
  // Tag the screech oscillator with a sentinel frequency so it can be found
  // among the graph's other persistent oscillators.
  params.screech.freq = 61.5;
  graph.applyParams(params);
  const osc = ctx.created.find(
    (n) => n.kind === 'oscillator' && !n.stopped && n.frequency.value === 61.5
  );
  assert.ok(osc, 'could not locate the screech oscillator');

  params.screech.phaseDeg = 90;
  graph.applyParams(params);
  assert.equal(osc.periodicWaveSets, 1);
  graph.applyParams(params); // an unrelated slider move re-applies everything
  assert.equal(osc.periodicWaveSets, 1, 'same waveform must not be rebuilt per slider move');

  params.screech.phaseDeg = 180;
  graph.applyParams(params);
  assert.equal(osc.periodicWaveSets, 2, 'a new angle is a new waveform');

  params.screech.phaseDeg = 0;
  graph.applyParams(params);
  assert.equal(osc.type, params.screech.wave, 'back at zero the native type returns');
});
