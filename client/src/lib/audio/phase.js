/**
 * Oscillator starting phase, which Web Audio does not offer directly.
 *
 * An OscillatorNode always begins its waveform at phase zero — there is no
 * phase AudioParam and no offset argument. The one back door is
 * `setPeriodicWave`: a custom wave is defined by its Fourier coefficients, and
 * shifting a waveform by φ is the same as rotating each harmonic by n·φ —
 *
 *     bₙ·sin(nx + nφ) = bₙ·sin(nφ)·cos(nx) + bₙ·cos(nφ)·sin(nx)
 *
 * so a phase-shifted copy of any of the four standard waves is just the
 * standard series with real[n] = bₙ·sin(nφ), imag[n] = bₙ·cos(nφ). The series
 * used here are the Web Audio spec's own definitions of its ideal oscillators,
 * which is what keeps a phase-shifted square recognisably the same square.
 *
 * Why anyone wants this on a shaker: phase is inaudible on a voice alone, but
 * two voices near the same frequency SUM at the transducer — in step they
 * reinforce, half a cycle apart they thin each other out — and several of the
 * shipped voices deliberately share the resonance region. The knob makes that
 * interference tunable by feel instead of an accident of when each oscillator
 * started. On the one-shots it does one more thing: the starting phase decides
 * what the first millisecond looks like, and a sine begun at its crest (90°)
 * lands a harder leading edge than one easing up from zero.
 *
 * Two implementation decisions worth keeping:
 *
 * - **Phase 0 stays on the native oscillator type.** The browser's own
 *   oscillators are band-limited with far more harmonics than any finite
 *   series, so the default sound is exactly the shipped sound, bit for bit.
 *   The truncated series only takes over when the knob leaves zero — with
 *   128 harmonics on a 20–80 Hz fundamental that reaches past 2.5 kHz, well
 *   beyond anything a bass transducer reproduces.
 * - **Level does not change with the knob.** PeriodicWave normalisation scales
 *   the waveform's peak to 1, and a phase shift is a pure time shift of the
 *   same waveform — same peak, same normalisation, whatever the angle.
 *
 * Waves are cached per context and angle: the tune screen re-applies params on
 * every slider move, and shots build a fresh oscillator per event, so the same
 * PeriodicWave gets asked for constantly.
 */

/** Harmonics in the truncated series — see the band-limit note above. */
export const HARMONICS = 128;

/**
 * The spec's Fourier series for each ideal oscillator type: imag[n] terms
 * (sine components), n = 1..HARMONICS. All four are odd or sine-only series,
 * so the unshifted real parts are all zero.
 */
function coefficients(wave) {
  const b = new Float32Array(HARMONICS + 1);
  if (wave === 'sine') {
    b[1] = 1;
    return b;
  }
  for (let n = 1; n <= HARMONICS; n++) {
    if (wave === 'square') {
      b[n] = n % 2 ? 4 / (n * Math.PI) : 0;
    } else if (wave === 'sawtooth') {
      b[n] = ((n % 2 ? 1 : -1) * 2) / (n * Math.PI);
    } else if (wave === 'triangle') {
      b[n] = n % 2 ? (8 * Math.sin((n * Math.PI) / 2)) / (n * Math.PI) ** 2 : 0;
    }
  }
  return b;
}

/** Clamp any input to a whole degree in [0, 360). */
export function normalizeDeg(value) {
  const deg = Math.round(Number(value) || 0) % 360;
  return deg < 0 ? deg + 360 : deg;
}

/**
 * One string per distinct waveform, so a voice can tell "the sliders moved"
 * from "the waveform changed" and only rebuild on the latter.
 */
export function waveKey(wave, phaseDeg) {
  return `${wave}:${normalizeDeg(phaseDeg)}`;
}

/** PeriodicWaves are immutable and context-bound, so cache per context. */
const cache = new WeakMap();

/** The phase-rotated PeriodicWave for (wave, deg), built once per context. */
export function phasedWave(ctx, wave, deg) {
  let waves = cache.get(ctx);
  if (!waves) cache.set(ctx, (waves = new Map()));
  const key = `${wave}:${deg}`;
  let periodic = waves.get(key);
  if (!periodic) {
    const phi = (deg * Math.PI) / 180;
    const b = coefficients(wave);
    const real = new Float32Array(b.length);
    const imag = new Float32Array(b.length);
    for (let n = 1; n < b.length; n++) {
      real[n] = b[n] * Math.sin(n * phi);
      imag[n] = b[n] * Math.cos(n * phi);
    }
    periodic = ctx.createPeriodicWave(real, imag);
    waves.set(key, periodic);
  }
  return periodic;
}

/**
 * Point an oscillator at (wave, phaseDeg). The one entry point voices use —
 * native type at zero, phased PeriodicWave otherwise.
 */
export function applyWave(ctx, osc, wave = 'sine', phaseDeg = 0) {
  const deg = normalizeDeg(phaseDeg);
  if (deg === 0) {
    osc.type = wave;
    return;
  }
  osc.setPeriodicWave(phasedWave(ctx, wave, deg));
}
