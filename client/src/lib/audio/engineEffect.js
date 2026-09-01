/**
 * Engine roar — the primary effect.
 *
 * RPM drives gain, and optionally pitch as well.
 *
 * The original design fixed the frequency deliberately: a shaker has a
 * pronounced resonance peak, so sweeping pitch means output rises and falls with
 * the transducer's response curve rather than with engine load. That tradeoff is
 * real, but a fixed tone does not read as an engine — the ear expects pitch to
 * follow revs. So the frequency is a range: set the two ends apart to sweep,
 * set them equal to get the original fixed-frequency behaviour back. Narrow the
 * range to keep more of the sweep near resonance if the level feels uneven.
 *
 * ## The usable rev band
 *
 * Mapping rpm/rpm_max straight to level wastes most of the curve. A Super Formula
 * idles around 4000 and lives between 8000 and its 11000 limit, so the band you
 * actually drive in occupies the top third of the range — and once the floor is
 * added the level barely moves across it, which feels constant no matter how
 * hard the engine is working. `rpmFloorPct`/`rpmCeilPct` set which slice of the
 * rev range maps to the full output range. They are fractions of rpm_max rather
 * than absolute values so they carry across cars with different redlines.
 */

import { applyWave, waveKey } from './phase.js';
import { ramp, TAU_FAST } from './scheduling.js';

/** Used when a car reports no rev limit, so the ratio never divides by zero. */
export const RPM_MAX_FALLBACK = 8000;

let audioCtx = null;
let osc = null;
let gain = null;
let currentWave = null;

export function init(ctx, destination, params) {
  audioCtx = ctx;
  osc = ctx.createOscillator();
  currentWave = waveKey(params.engine.wave, params.engine.phaseDeg);
  applyWave(ctx, osc, params.engine.wave, params.engine.phaseDeg);
  osc.frequency.value = params.engine.freqMin;

  gain = ctx.createGain();
  gain.gain.value = 0;

  osc.connect(gain).connect(destination);
  osc.start();
}

export function applyParams(params) {
  if (!osc) return;
  // Frequency now follows RPM, so it is set by update() rather than here.
  // Waveform is not an AudioParam and cannot be ramped. Switching it can click,
  // which is acceptable: it happens while tuning, never while driving.
  const key = waveKey(params.engine.wave, params.engine.phaseDeg);
  if (key !== currentWave) {
    currentWave = key;
    applyWave(audioCtx, osc, params.engine.wave, params.engine.phaseDeg);
  }
}

/**
 * Position within the usable rev band, 0..1.
 *
 * Below the floor the engine is idling and reads as 0; above the ceiling it is
 * on the limiter and reads as 1.
 */
export function bandPosition(rpm, rpmMax, floorPct, ceilPct) {
  const ratio = rpm / (rpmMax || RPM_MAX_FALLBACK);
  const span = Math.max(ceilPct - floorPct, 0.01);
  return Math.min(Math.max((ratio - floorPct) / span, 0), 1);
}

/**
 * The shift light is the TOP of the band, not the middle.
 *
 * GT7 reports where the shift light comes on, and that is the point you upshift
 * at — so it is the ceiling of the range a car is actually driven in, and the
 * rev limit above it is somewhere you only visit by accident. Measured on a real
 * Super Formula lap: shift light 9000 of an 11000 limit, and the revs used were
 * 3474-9216. Anchoring the band at the light and running up to the limit put 27%
 * of that lap pinned at the floor with the top third never reached — pitch moved
 * 13Hz. Running from low revs UP TO the light covers the same lap end to end:
 * 36-60Hz and a four-fold change in level.
 *
 * The floor is a plain fraction of the limit: below it everything is "idling",
 * which is all that part of the rev range needs to convey.
 */
const AUTO_FLOOR_OF_LIMIT = 0.3;
const MIN_BAND_WIDTH = 0.1;

/** The band actually in force, as {floorPct, ceilPct}. */
export function activeBand(packet, params) {
  const { autoBand, rpmFloorPct, rpmCeilPct } = params.engine;
  const rpmMax = packet?.rpm_max || RPM_MAX_FALLBACK;
  if (autoBand && packet?.rpm_min) {
    const ceilPct = Math.min(1, packet.rpm_min / rpmMax);
    // Guard the degenerate case of a car whose light comes on very low.
    const floorPct = Math.max(0, Math.min(AUTO_FLOOR_OF_LIMIT, ceilPct - MIN_BAND_WIDTH));
    return { floorPct, ceilPct };
  }
  return { floorPct: rpmFloorPct, ceilPct: rpmCeilPct };
}

/**
 * Perceived vibration intensity is roughly logarithmic, so a linear ramp feels
 * flat until redline. floor lifts idle off the ground, exp bends the middle.
 */
export function curve(norm, floor, exp) {
  const clamped = Math.min(Math.max(norm, 0), 1);
  return floor + (1 - floor) * Math.pow(clamped, exp);
}

/**
 * What the oscillator was last told to do. The cluster draws its waveform from
 * this rather than recomputing the mapping, so what you see cannot drift from
 * what the shaker is being fed.
 */
let output = { norm: 0, hz: 0, level: 0, bandFrom: 0, bandTo: 0 };

export function lastOutput() {
  return output;
}

export function update(packet, params) {
  if (!gain) return;
  const { floor, exp, volume, freqMin, freqMax } = params.engine;

  const { floorPct, ceilPct } = activeBand(packet, params);
  const norm = bandPosition(packet.rpm, packet.rpm_max, floorPct, ceilPct);
  const level = volume * curve(norm, floor, exp);
  const hz = freqMin + (freqMax - freqMin) * norm;

  // Level takes the shaped curve; pitch tracks revs linearly, because that is
  // what makes it read as the engine you can hear.
  ramp(gain.gain, level, TAU_FAST);
  ramp(osc.frequency, hz, TAU_FAST);

  const rpmMax = packet.rpm_max || RPM_MAX_FALLBACK;
  output = { norm, hz, level, bandFrom: floorPct * rpmMax, bandTo: ceilPct * rpmMax };
}
