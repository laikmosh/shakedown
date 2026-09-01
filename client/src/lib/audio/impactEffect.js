/**
 * Kerb and bump impacts: a tuned oscillator shaped by an ADSR envelope.
 *
 * This started as a lowpass-filtered noise burst, which is the textbook way to
 * make an impact sound — and it was the one effect that could not be felt. A
 * shaker is not a speaker: it has a pronounced resonance peak and very little
 * output away from it, so noise spreads its energy across a band the transducer
 * mostly cannot move. A sine at the resonance frequency puts every watt where
 * the coil actually travels, which is why the engine and shift effects — both
 * fixed-frequency oscillators — were felt from the start.
 *
 * So impacts are tonal too, and the character comes from the envelope instead of
 * the spectrum: a fast attack reads as a strike, a long release as a rumble.
 * `deltaMm` scales the peak, so a kerb still lands harder than a ripple.
 */

import { applyWave } from './phase.js';
import { context } from './scheduling.js';

/** Enough headroom for rumble-strip machine-gunning without pathological pileup. */
const MAX_CONCURRENT = 8;

/** Envelopes ramp toward this rather than zero: exponential ramps cannot reach 0. */
const MIN_LEVEL = 1e-4;

/** Scheduling lookahead, so the envelope starts cleanly. */
const LOOKAHEAD = 0.005;

let destination = null;
let live = 0;

export function init(ctx, target) {
  destination = target;
  live = 0;
}

/**
 * Fire one impact from suspension movement.
 *
 * @param deltaMm suspension movement that triggered it, for strength scaling
 * @returns {number} how long the shot sounds, in seconds — ducking needs it.
 */
export function fire(deltaMm, params) {
  // Scale towards full strength at 3x the threshold, then cap so one enormous
  // hit cannot swamp everything else.
  return fireAt(Math.min(1, deltaMm / (params.impact.thresholdMm * 3)), params);
}

/**
 * Fire one impact at a strength already decided (0..1). Crashes come in here:
 * their severity is measured in g, not millimetres, so the caller owns the
 * mapping and the shot itself is identical either way.
 */
export function fireAt(strength, params) {
  const ctx = context();
  if (!ctx || !destination || live >= MAX_CONCURRENT) return 0;

  const { freq, wave, phaseDeg, attackMs, decayMs, sustain, holdMs, releaseMs, volume } =
    params.impact;

  const peak = volume * strength;
  if (peak <= 0) return 0;

  const attack = attackMs / 1000;
  const decay = decayMs / 1000;
  const hold = holdMs / 1000;
  const release = releaseMs / 1000;

  const osc = ctx.createOscillator();
  applyWave(ctx, osc, wave ?? 'sine', phaseDeg);
  osc.frequency.value = freq;

  const gain = ctx.createGain();
  gain.gain.value = 0;
  osc.connect(gain);
  gain.connect(destination);

  const t0 = ctx.currentTime + LOOKAHEAD;
  const sustainLevel = Math.max(peak * sustain, MIN_LEVEL);
  const releaseAt = t0 + attack + decay + hold;
  const endAt = releaseAt + release;

  // A: linear up to the peak — a strike has no curve to it.
  gain.gain.setValueAtTime(0, t0);
  gain.gain.linearRampToValueAtTime(peak, t0 + attack);
  // D: exponential down to the sustain level, which is how things actually decay.
  gain.gain.exponentialRampToValueAtTime(sustainLevel, t0 + attack + decay);
  // S: held flat. At sustain 0 this sits at silence and the hit is pure percussion.
  gain.gain.setValueAtTime(sustainLevel, releaseAt);
  // R: exponential tail, then pinned to zero so nothing lingers.
  gain.gain.exponentialRampToValueAtTime(MIN_LEVEL, endAt);
  gain.gain.setValueAtTime(0, endAt);

  osc.start(t0);
  osc.stop(endAt + 0.02);

  live++;
  osc.onended = () => {
    live--;
    osc.disconnect();
    gain.disconnect();
  };

  return attack + decay + hold + release;
}
