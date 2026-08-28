/**
 * Parameter scheduling primitives, shared by the graph and every effect.
 *
 * Lives apart from graph.js so effects can schedule without importing the module
 * that imports them.
 *
 * THE RULE: never assign an AudioParam on message arrival. WebSocket messages
 * arrive with jitter, and `gain.value = x` per message produces stutter and
 * zipper noise. Schedule a target instead and let Web Audio interpolate — a late
 * packet then simply leaves the last target standing, which is exactly the
 * "hold the last value" degradation we want.
 */

/** Seconds. Roughly 3x tau to converge, so 0.02 lands within ~3 packets. */
export const TAU_FAST = 0.02; // engine gain, gate
export const TAU_SLIDER = 0.05; // user-facing knobs, frequency

/** One-shots are scheduled slightly ahead so the envelope start is never missed. */
export const LOOKAHEAD = 0.005;

/** exponentialRampToValueAtTime cannot reach zero; this is our audible floor. */
export const SILENCE = 0.0001;

let ctx = null;

export function setContext(next) {
  ctx = next;
}

export function context() {
  return ctx;
}

export function now() {
  return ctx ? ctx.currentTime : 0;
}

/** Schedule a smooth approach to `value`. The only way continuous params change. */
export function ramp(param, value, tau = TAU_SLIDER) {
  if (!ctx) return;
  param.setTargetAtTime(value, ctx.currentTime, tau);
}

/**
 * Percussive envelope shared by impacts and gear shifts: fast linear attack,
 * exponential decay. Returns when the shot is finished, so the caller can stop
 * its source node.
 */
export function shot(param, peak, attackSec, decaySec, startAt = now() + LOOKAHEAD) {
  param.setValueAtTime(SILENCE, startAt);
  param.linearRampToValueAtTime(Math.max(peak, SILENCE), startAt + attackSec);
  param.exponentialRampToValueAtTime(SILENCE, startAt + attackSec + decaySec);
  return startAt + attackSec + decaySec;
}
