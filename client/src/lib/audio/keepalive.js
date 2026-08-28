/**
 * Own the iOS audio output, and keep owning it.
 *
 * Three separate things can take the route away from this page, and the rig is
 * silent — not degraded, silent — for as long as any of them holds. They need
 * three different answers, so all three live here.
 *
 * ## 1. Going quiet loses the session
 *
 * The rig's output is silent most of the time by design: the gate is shut
 * whenever you are not driving, so the graph renders digital zeroes through
 * every menu, replay and pause. WebKit reads that as the page having nothing
 * to say and lets the session lapse. So the page stops being silent — a
 * continuous tone above hearing keeps real samples flowing.
 *
 * A bass shaker resonating at 40-60Hz has no output whatsoever at 20kHz, so
 * the tone is not merely inaudible, it is physically absent. This is the one
 * rig where an ultrasonic keepalive is free.
 *
 * ## 2. An interruption is permanent unless something undoes it
 *
 * When another app takes the session — Music starting itself when a USB-C DAC
 * is plugged in is the case that prompted all this — iOS interrupts our
 * AudioContext. It does not come back on its own. `graph.start()` resumes the
 * context exactly once, at Start, and `session.start()` refuses to run twice,
 * so before this existed an interruption killed audio for the life of the page:
 * every voice and every test button silently scheduling into a dead context.
 *
 * Recovering needs a user gesture on iOS, which is why the pointer listener
 * matters more than the others — tapping a test button is itself the gesture
 * that takes the route back. The visibility and statechange hooks catch the
 * cases where iOS hands it back without one.
 *
 * ## 3. The audio session category decides whether we are audible at all
 *
 * This is the one that matters most, and it is not obvious. iOS does not give
 * a page the output because it asked; it picks a session *category* from what
 * the page is actually playing, and the two categories behave completely
 * differently:
 *
 * - **ambient** — what a page gets for Web Audio on its own, or for muted
 *   media. It is silenced outright by the hardware Ring/Silent switch, and it
 *   yields the route to any app that wants it.
 * - **playback** — what a page gets for an *unmuted* HTMLMediaElement with a
 *   real audio track. It ignores the mute switch and interrupts other apps.
 *
 * Nothing here ever asked for the second one. The wake-lock video is muted and
 * `silent.mp4` carries no audio track at all, so every voice this rig has ever
 * played went out in ambient — inaudible with the switch flicked, and unable to
 * take the route back from Music once Music had it. No amount of resuming the
 * context fixes that, because the context was never the thing that was wrong.
 *
 * So a real audio element plays, unmuted, for the life of the session. Its
 * track is a genuine signal rather than digital zero — WebKit is entitled to
 * treat an all-zero track as silence — but at +/-1 LSB, about -90dBFS, which is
 * inaudible on anything and completely absent on a bass shaker.
 *
 * ## 4. Transport commands go to whoever claims them
 *
 * A DAC that enumerates a HID consumer-control interface can emit a Play on
 * connect, and iOS routes it to the now-playing app. With no MediaSession
 * declared, that is Music, every time. Claiming the session with handlers that
 * do nothing makes the command arrive here and stop.
 *
 * This one is conditional on something the rig does not have: MediaSession
 * requires a secure context, and the page is served over plain http:// on the
 * LAN. It is wired up for the day that changes and does nothing today, which is
 * worth knowing before reaching for it as an explanation.
 *
 * Everything below is defensive about its environment: the graph tests run in
 * node against a mock context, with no DOM and no navigator.
 */

//: Above hearing, and far above anything the transducer can move.
const FREQ_HZ = 20000;

//: About -52dBFS. Low enough to be inaudible if headphones ever end up on this
//: output, high enough to be unambiguously non-zero in the sample stream —
//: the thing WebKit is actually looking at.
const LEVEL = 0.0025;

let osc = null;
let held = null;
let listening = false;
let route = null;

/**
 * Everything needed to keep the output ours. Idempotent.
 *
 * Must be called from inside a user gesture — `graph.start()` is, which is why
 * this lives there. Both the context and the route element need one.
 */
export function hold(ctx) {
  held = ctx;
  startTone(ctx);
  claimRoute();
  watchForInterruption(ctx);
  claimTransport();
}

/**
 * A one-second mono WAV at +/-1 LSB, as a data URI.
 *
 * Not silence: a track of pure zeroes is something WebKit may reasonably
 * discard as nothing, and the entire job of this file is to be a track that
 * exists. One LSB of a 16-bit sample is about -90dBFS.
 */
function tinyWavDataUri(rate = 8000) {
  const frames = rate;
  const size = 44 + frames * 2;
  const view = new DataView(new ArrayBuffer(size));
  const ascii = (at, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i));
  };
  ascii(0, 'RIFF');
  view.setUint32(4, size - 8, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, frames * 2, true);
  for (let i = 0; i < frames; i++) view.setInt16(44 + i * 2, i % 2 ? 1 : -1, true);

  const bytes = new Uint8Array(view.buffer);
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  const base64 =
    typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
  return `data:audio/wav;base64,${base64}`;
}

/** Take the output route, and the playback category that comes with it. */
function claimRoute() {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return;
  if (route) {
    play(route);
    return;
  }

  route = document.createElement('audio');
  route.src = tinyWavDataUri();
  route.loop = true;
  // Explicitly NOT muted, and iOS ignores `volume` on media elements entirely —
  // which is exactly why the quiet has to be baked into the samples instead.
  route.muted = false;
  route.playsInline = true;
  route.setAttribute('playsinline', '');
  route.setAttribute('aria-hidden', 'true');
  document.body?.appendChild?.(route);
  play(route);
}

function play(el) {
  try {
    el.play?.()?.catch?.(() => {});
  } catch {
    // Refused outside a gesture. The pointer hook retries on the next tap.
  }
}

function startTone(ctx) {
  if (osc) return;

  const gain = ctx.createGain();
  gain.gain.value = LEVEL;
  // Straight to the destination: not through the gate, which is shut precisely
  // when the session would otherwise lapse; not through master, which the user
  // can set to zero; not through the limiter, which has nothing to do here.
  // Anything able to silence it would defeat the point. It misses the meters
  // too — those tap the limiter — so the routing readouts still read silent
  // when the rig genuinely is.
  gain.connect(ctx.destination);

  osc = ctx.createOscillator();
  osc.type = 'sine';
  // Guard the Nyquist edge. iOS runs 48k and a fixed 20kHz is fine there, but a
  // device below ~44.1k would fold that straight back down into hearing — an
  // audible whine is considerably worse than the problem being solved.
  osc.frequency.value = Math.min(FREQ_HZ, ctx.sampleRate * 0.45);
  osc.connect(gain);
  osc.start();
}

/**
 * Try to get the context running again. Safe to call as often as you like, and
 * worth calling from inside any gesture: iOS grants the audio session to a page
 * that asks for it while the user is touching it, and frequently not otherwise.
 */
export async function revive() {
  if (!held || held.state === 'running' || held.state === 'closed') return;
  try {
    await held.resume();
  } catch {
    // Refused — almost always "not from a gesture". The pointer hook will get
    // the next one; there is nothing useful to do or report here.
  }
}

function watchForInterruption(ctx) {
  if (listening) return;
  listening = true;

  // WebKit reports an interruption as a state change, and reports the end of
  // one the same way. Both are worth a resume attempt.
  if (typeof ctx.addEventListener === 'function') {
    ctx.addEventListener('statechange', () => {
      if (ctx.state !== 'running') revive();
    });
  }

  if (typeof document === 'undefined') return;

  // The one that actually works on iOS. Capture, so it runs before the button
  // handler that is about to schedule audio, and pointerdown rather than click
  // so the resume has the rest of the gesture to complete in.
  const onGesture = () => {
    revive();
    // The route matters as much as the context, and losing it is the quieter
    // failure: a running context in the ambient category makes no sound at all.
    if (route?.paused) play(route);
  };
  document.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
  document.addEventListener('keydown', onGesture, { capture: true });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') revive();
  });
}

function claimTransport() {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;

  const session = navigator.mediaSession;
  try {
    if (typeof MediaMetadata === 'function') {
      session.metadata = new MediaMetadata({ title: 'Shakedown', artist: 'Telemetry' });
    }
    session.playbackState = 'playing';
  } catch {
    // Metadata is cosmetic; the handlers below are the part that matters.
  }

  // Swallow every transport command rather than letting it fall through to
  // whatever iOS would otherwise consider the now-playing app. A handler that
  // does nothing is the entire point: there is nothing here to pause.
  for (const action of [
    'play', 'pause', 'stop',
    'previoustrack', 'nexttrack',
    'seekbackward', 'seekforward', 'seekto',
  ]) {
    try {
      session.setActionHandler(action, () => {});
    } catch {
      // Unsupported action on this browser; the rest still register.
    }
  }
}

/** Whether the keepalive tone is sounding. */
export function running() {
  return osc !== null;
}

/** Whether the page currently holds the output route. */
export function holdingRoute() {
  return route !== null && route.paused === false;
}

/** The context's own view of itself, for the instrumentation readout. */
export function state() {
  return held?.state ?? 'none';
}
