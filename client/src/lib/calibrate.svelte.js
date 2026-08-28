/**
 * Set thresholds from the car's own signal instead of from a guess.
 *
 * Every default in this project that was picked by reasoning rather than
 * measurement turned out wrong on contact with a real lap. The screech
 * threshold fired for 84% of one; the impact threshold, measured afterwards,
 * fires on 26% of packets — about sixteen kerb strikes a second. The signal
 * varies per car, per track and per driver, so the honest fix is to watch it and
 * pick from what is actually there.
 *
 * Each voice collects a window of real driving, then sets its threshold from the
 * distribution. The rules below are stated in terms of what should fire, which
 * is the thing you can actually judge.
 */

import { params } from './params.svelte.js';

/** Packets of genuine driving needed before a verdict. 60Hz, so ~15 seconds. */
const TARGET = 900;

export const calibration = $state({
  /** Voice being calibrated, or null. */
  voice: null,
  samples: 0,
  target: TARGET,
  /** Human-readable outcome of the last run. */
  result: null,
  /**
   * Whether the drive has actually contained the thing being measured. A lap
   * with no kerbs teaches the impact threshold nothing, and the driver is the
   * only one who can fix that — so say so while there is still time.
   */
  seen: '',
  ready: false,
});

let bucket = [];
let peak = 0;
let low = Infinity;

export function begin(voice) {
  calibration.voice = voice;
  calibration.samples = 0;
  calibration.result = null;
  calibration.seen = '';
  calibration.ready = false;
  bucket = [];
  peak = 0;
  // Infinity, not 1: the road voice measures millimetres, which routinely
  // exceed the 0..1 range every other voice happens to work in.
  low = Infinity;
}

export function cancel() {
  calibration.voice = null;
  bucket = [];
}

export function running() {
  return calibration.voice !== null;
}

function percentile(values, q) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))];
}

/**
 * Feed one packet's worth of signal. Called from the session on every packet;
 * it returns immediately unless a run is in progress.
 *
 * @param sample {{ rpm: number, rpmMax: number, suspDeltaMm: number,
 *                  textureMm: number, slipRatio: number, lockRatio: number,
 *                  braking: boolean, driving: boolean, moving: boolean }}
 */
export function observe(sample) {
  const voice = calibration.voice;
  if (!voice || !sample.driving) return;

  // Each voice only counts the packets that mean something to it: slip is
  // meaningless parked, and rev range is meaningless with the engine off.
  if (voice === 'impact') bucket.push(sample.suspDeltaMm);
  else if (voice === 'road') {
    if (!sample.moving) return;
    bucket.push(sample.textureMm);
  } else if (voice === 'screech') {
    if (!sample.moving) return;
    bucket.push(sample.slipRatio);
  } else if (voice === 'lockup') {
    // Only while braking. Across a whole lap a locked wheel is rare enough that
    // the distribution would be almost entirely zeros, and a threshold picked
    // from that sits under the noise of every corner entry.
    if (!sample.moving || !sample.braking) return;
    bucket.push(sample.lockRatio);
  } else if (voice === 'engine') {
    if (!sample.rpm) return;
    bucket.push(sample.rpm / (sample.rpmMax || 11000));
  } else return;

  const latest = bucket[bucket.length - 1];
  if (latest > peak) peak = latest;
  if (latest < low) low = latest;

  calibration.samples = bucket.length;
  // Refreshed a couple of times a second: often enough to guide the driver,
  // rarely enough not to re-render the panel on every packet.
  if (bucket.length % 30 === 0) report(voice);
  if (bucket.length >= TARGET) finish(voice);
}

/** Live coverage, phrased as what is still missing. */
function report(voice) {
  if (voice === 'impact') {
    calibration.ready = peak >= 6;
    calibration.seen = calibration.ready
      ? `Biggest strike so far ${peak.toFixed(1)} mm — that is what it needs.`
      : `Nothing harder than ${peak.toFixed(1)} mm yet. Put a wheel over a kerb.`;
  } else if (voice === 'screech') {
    calibration.ready = peak >= 0.15;
    calibration.seen = calibration.ready
      ? `Slip peaked at ${Math.round(peak * 100)}% — it has seen a real slide.`
      : `Only ${Math.round(peak * 100)}% slip so far, which is just grip. Get the wheels spinning.`;
  } else if (voice === 'road') {
    // Both ends matter here, unlike the others: a threshold placed from rough
    // ground alone would never be quiet, and from smooth ground alone never stop.
    calibration.ready = peak >= 1 && low < peak * 0.4;
    calibration.seen = calibration.ready
      ? `Surface ran ${low.toFixed(2)}–${peak.toFixed(2)} mm — smooth and rough both seen.`
      : peak < 1
        ? `Nothing rougher than ${peak.toFixed(2)} mm yet. Find some coarse surface.`
        : `Only rough ground so far. Include a smooth stretch so it has a quiet end.`;
  } else if (voice === 'lockup') {
    calibration.ready = peak >= 0.1;
    calibration.seen = calibration.ready
      ? `Wheels locked up to ${Math.round(peak * 100)}% under braking.`
      : `Only ${Math.round(peak * 100)}% so far. Brake hard enough to lock a wheel.`;
  } else if (voice === 'engine') {
    const span = peak - low;
    calibration.ready = span >= 0.35;
    calibration.seen = calibration.ready
      ? `Covered ${Math.round(low * 100)}–${Math.round(peak * 100)}% of the rev range.`
      : `Only ${Math.round(span * 100)}% of the range so far. Use more of the gears.`;
  }
}

function finish(voice) {
  const values = bucket;
  calibration.voice = null;
  bucket = [];

  if (voice === 'impact') {
    // Fire on roughly the top 3% of bumps — the strikes that stand out from a
    // surface that is never actually still.
    const was = params.impact.thresholdMm;
    const now = Math.max(0.2, Number(percentile(values, 0.97).toFixed(2)));
    params.impact.thresholdMm = now;
    calibration.result =
      `Sensitivity ${was.toFixed(1)} → ${now.toFixed(1)} mm. ` +
      `Typical bump ${percentile(values, 0.5).toFixed(1)} mm, worst ` +
      `${Math.max(...values).toFixed(1)} mm; this fires on the top 3%.`;
    return;
  }

  if (voice === 'screech') {
    // Driven wheels always slip a little, and that baseline is what a fixed
    // threshold keeps landing under. Sit well clear of the median.
    const median = percentile(values, 0.5);
    const wasT = params.screech.thresholdPct;
    const threshold = Math.min(0.6, Math.max(0.08, median * 3, percentile(values, 0.9)));
    params.screech.thresholdPct = Number(threshold.toFixed(2));
    params.screech.fullPct = Number(
      Math.min(2, Math.max(threshold * 4, percentile(values, 0.99))).toFixed(2)
    );
    calibration.result =
      `Threshold ${Math.round(wasT * 100)}% → ${Math.round(threshold * 100)}%. ` +
      `Your wheels sit at ${Math.round(median * 100)}% under power, so anything ` +
      `below that would never stop.`;
    return;
  }

  if (voice === 'road') {
    // A bed, not an event: quiet over the smoothest ground you covered and
    // rising with the surface from there. Placed at the 40th percentile rather
    // than clear of the median, because a texture that only appears on the worst
    // few percent of a lap is an impact effect with extra steps.
    const threshold = Number(Math.max(0.02, percentile(values, 0.4)).toFixed(3));
    params.road.thresholdMm = threshold;
    params.road.fullMm = Number(
      Math.max(threshold * 3, percentile(values, 0.98)).toFixed(3)
    );
    params.road.enabled = true;
    calibration.result =
      `Texture set to ${threshold.toFixed(2)}–${params.road.fullMm.toFixed(2)} mm and ` +
      `switched on. Your smoothest ground read ${percentile(values, 0.05).toFixed(2)} mm ` +
      `and your roughest ${Math.max(...values).toFixed(2)} mm.`;
    return;
  }

  if (voice === 'lockup') {
    const threshold = Number(Math.max(0.04, percentile(values, 0.85)).toFixed(2));
    params.lockup.thresholdPct = threshold;
    params.lockup.fullPct = Number(
      Math.min(1.5, Math.max(threshold * 3, percentile(values, 0.99))).toFixed(2)
    );
    calibration.result =
      `Threshold set to ${Math.round(threshold * 100)}% of road speed. Under braking ` +
      `your wheels typically ran ${Math.round(percentile(values, 0.5) * 100)}% slower ` +
      `than the car, so this fires on the hardest 15% of stops.`;
    return;
  }

  if (voice === 'engine') {
    // The band the car is actually driven in, trimmed at both ends so one
    // coasting moment or one bounce off the limiter cannot define it.
    const lo = percentile(values, 0.05);
    const hi = percentile(values, 0.95);
    params.engine.autoBand = false;
    params.engine.rpmFloorPct = Number(Math.max(0, lo).toFixed(2));
    params.engine.rpmCeilPct = Number(Math.min(1, Math.max(lo + 0.1, hi)).toFixed(2));
    calibration.result =
      `Band set to ${Math.round(lo * 100)}–${Math.round(hi * 100)}% of the limit, ` +
      `which is where you actually drove. Switch back to auto any time.`;
  }
}
