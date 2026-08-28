/**
 * Audio-session ownership.
 *
 * These cover the failure that looks like a dead app rather than a bug: iOS
 * interrupts the AudioContext, nothing puts it back, and every voice and every
 * test button goes on silently scheduling into a context that will never make
 * another sound. It is invisible to any test that only checks the graph was
 * wired correctly, because the graph *is* wired correctly.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';

class Emitter {
  constructor() {
    this.handlers = {};
  }
  addEventListener(type, fn) {
    (this.handlers[type] ??= []).push(fn);
  }
  fire(type) {
    for (const fn of this.handlers[type] ?? []) fn();
  }
}

class FakeCtx extends Emitter {
  constructor(state = 'running') {
    super();
    this.state = state;
    this.sampleRate = 48000;
    this.destination = { kind: 'destination' };
    this.resumes = 0;
  }
  createGain() {
    return { gain: { value: 1 }, connect() {} };
  }
  createOscillator() {
    return { type: '', frequency: { value: 0 }, connect() {}, start() {} };
  }
  async resume() {
    this.resumes++;
    this.state = 'running';
  }
}

/** The module reads `document` and `navigator` at hold() time, so stub first. */
function stubEnvironment() {
  const doc = new Emitter();
  doc.visibilityState = 'visible';
  doc.created = [];
  // `muted` starts true so that a version which forgets to clear it fails here
  // rather than shipping and being inaudible on a phone.
  doc.createElement = (tag) => {
    const el = {
      tag,
      muted: true,
      loop: false,
      playsInline: false,
      paused: true,
      attrs: {},
      setAttribute(key, value) {
        this.attrs[key] = value;
      },
      play() {
        this.paused = false;
        return Promise.resolve();
      },
    };
    doc.created.push(el);
    return el;
  };
  doc.body = { appendChild() {} };
  const actions = {};
  const nav = {
    mediaSession: {
      playbackState: '',
      metadata: null,
      setActionHandler(action, fn) {
        actions[action] = fn;
      },
    },
  };
  globalThis.document = doc;
  Object.defineProperty(globalThis, 'navigator', {
    value: nav,
    configurable: true,
    writable: true,
  });
  globalThis.MediaMetadata = class {
    constructor(init) {
      Object.assign(this, init);
    }
  };
  return { doc, nav, actions };
}

/** The module holds per-context state, so each test needs its own copy. */
let seq = 0;
const freshModule = () => import(`../src/lib/audio/keepalive.js?t=${seq++}`);
const settle = () => new Promise((r) => setImmediate(r));

test('a tap revives an interrupted context', async () => {
  const { doc } = stubEnvironment();
  const keepalive = await freshModule();
  const ctx = new FakeCtx('running');
  keepalive.hold(ctx);

  // iOS hands the route to Music; everything the rig plays now goes nowhere.
  ctx.state = 'interrupted';
  assert.equal(keepalive.state(), 'interrupted');

  // Reaching for a test button is itself the gesture that takes it back — which
  // is why this is a pointer listener and not a button handler.
  doc.fire('pointerdown');
  await settle();

  assert.equal(ctx.resumes, 1, 'a gesture must attempt a resume');
  assert.equal(keepalive.state(), 'running');
});

test('the context reporting its own interruption triggers a resume', async () => {
  stubEnvironment();
  const keepalive = await freshModule();
  const ctx = new FakeCtx('running');
  keepalive.hold(ctx);

  ctx.state = 'interrupted';
  ctx.fire('statechange');
  await settle();

  assert.equal(ctx.resumes, 1);
});

test('coming back to the foreground revives it', async () => {
  const { doc } = stubEnvironment();
  const keepalive = await freshModule();
  const ctx = new FakeCtx('running');
  keepalive.hold(ctx);

  ctx.state = 'suspended';
  doc.visibilityState = 'visible';
  doc.fire('visibilitychange');
  await settle();

  assert.equal(ctx.resumes, 1);
});

test('a running context is left alone, and a closed one is not fought', async () => {
  const { doc } = stubEnvironment();
  const keepalive = await freshModule();
  const ctx = new FakeCtx('running');
  keepalive.hold(ctx);

  doc.fire('pointerdown');
  await settle();
  assert.equal(ctx.resumes, 0, 'nothing to do while it is already running');

  // A closed context never reopens; retrying it on every tap is pure noise.
  ctx.state = 'closed';
  doc.fire('pointerdown');
  await settle();
  assert.equal(ctx.resumes, 0, 'a closed context must not be retried');
});

test('transport commands are claimed and swallowed', async () => {
  const { nav, actions } = stubEnvironment();
  const keepalive = await freshModule();
  keepalive.hold(new FakeCtx('running'));

  // Unclaimed, a DAC's spurious Play on connect goes to whatever iOS considers
  // the now-playing app, which is Music. Claiming it is the whole fix.
  for (const action of ['play', 'pause', 'stop', 'nexttrack', 'previoustrack']) {
    assert.equal(typeof actions[action], 'function', `${action} must be claimed`);
    assert.doesNotThrow(() => actions[action](), `${action} must do nothing`);
  }
  assert.equal(nav.mediaSession.playbackState, 'playing');
});

test('a browser with no mediaSession still gets the rest', async () => {
  const doc = new Emitter();
  globalThis.document = doc;
  Object.defineProperty(globalThis, 'navigator', {
    value: {},
    configurable: true,
    writable: true,
  });
  const keepalive = await freshModule();
  const ctx = new FakeCtx('running');

  assert.doesNotThrow(() => keepalive.hold(ctx));
  assert.ok(keepalive.running(), 'the keepalive tone must still be sounding');

  ctx.state = 'interrupted';
  doc.fire('pointerdown');
  await settle();
  assert.equal(ctx.resumes, 1, 'revival must not depend on mediaSession');
});

test('the route holder plays unmuted, which is the whole point', async () => {
  const { doc } = stubEnvironment();
  const keepalive = await freshModule();
  keepalive.hold(new FakeCtx('running'));

  const el = doc.created.find((e) => e.tag === 'audio');
  assert.ok(el, 'there must be an audio element holding the route');
  // Muted media, or Web Audio alone, gets the ambient category: silenced by the
  // hardware Ring/Silent switch and yielded to any app that asks. Unmuted media
  // with a real track gets playback, which is audible and interrupts Music.
  assert.equal(el.muted, false, 'muted media would leave the page in ambient');
  assert.equal(el.loop, true, 'the route has to be held for the whole session');
  assert.equal(el.attrs.playsinline, '', 'iOS refuses to play it inline otherwise');
  assert.equal(el.paused, false, 'and it has to actually be playing');
  assert.ok(keepalive.holdingRoute());
});

test('the route track is a real signal, and an inaudible one', async () => {
  const { doc } = stubEnvironment();
  const keepalive = await freshModule();
  keepalive.hold(new FakeCtx('running'));
  const el = doc.created.find((e) => e.tag === 'audio');

  const [meta, base64] = el.src.split(',');
  assert.equal(meta, 'data:audio/wav;base64');
  const bytes = Buffer.from(base64, 'base64');
  assert.equal(bytes.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(bytes.subarray(8, 12).toString('ascii'), 'WAVE');

  const samples = new Int16Array(
    bytes.buffer,
    bytes.byteOffset + 44,
    (bytes.length - 44) / 2
  );
  // An all-zero track is something WebKit may discard as silence, which would
  // put us straight back in ambient with no way to tell from the outside.
  assert.ok(
    samples.some((v) => v !== 0),
    'a track of digital zero may be treated as no track at all'
  );
  let peak = 0;
  for (const v of samples) peak = Math.max(peak, Math.abs(v));
  assert.equal(peak, 1, 'one LSB: about -90dBFS, inaudible on anything');
});

test('a gesture takes back a route that was lost', async () => {
  const { doc } = stubEnvironment();
  const keepalive = await freshModule();
  keepalive.hold(new FakeCtx('running'));
  const el = doc.created.find((e) => e.tag === 'audio');

  el.paused = true; // iOS handed the output to Music
  assert.equal(keepalive.holdingRoute(), false);

  doc.fire('pointerdown');
  await settle();

  assert.equal(el.paused, false, 'a tap must reclaim the route');
  assert.ok(keepalive.holdingRoute());
});
