/**
 * Waveform shapes, as pure functions.
 *
 * Shared by the oscillators (which only need the name) and the scopes (which
 * need the actual curve). Drawing the same maths the synth uses is the point:
 * the trace on screen is the signal, not an illustration of one.
 *
 * Each takes a phase in cycles and returns -1..1, starting at zero and rising,
 * which is how Web Audio's own oscillators begin.
 */

export const SHAPES = ['sine', 'triangle', 'sawtooth', 'square'];

/** How each shape reads through a transducer, in a few words. */
export const SHAPE_NOTES = {
  sine: 'pure and smooth — all the energy at one frequency',
  triangle: 'a little edge, still mostly fundamental',
  sawtooth: 'buzzy and mechanical, rich in harmonics',
  square: 'hardest of the four — hollow and aggressive',
};

const wrap = (phase) => phase - Math.floor(phase);

export function waveSample(shape, phase) {
  const t = wrap(phase);
  switch (shape) {
    case 'triangle':
      return 1 - 4 * Math.abs(wrap(t + 0.25) - 0.5);
    case 'sawtooth':
      return 2 * wrap(t + 0.5) - 1;
    case 'square':
      return t < 0.5 ? 1 : -1;
    case 'sine':
    default:
      return Math.sin(2 * Math.PI * t);
  }
}

/**
 * ADSR level at `ms` into the shot, 0..1.
 *
 * `hold` is how long the sustain is held. For the screech, which lasts as long
 * as the tyres are sliding, the caller passes a nominal hold so the stage is
 * still visible.
 */
export function envelopeAt(ms, { attackMs, decayMs, sustain, holdMs, releaseMs }) {
  if (ms <= 0) return 0;
  if (ms < attackMs) return ms / attackMs;

  const afterAttack = ms - attackMs;
  if (afterAttack < decayMs) {
    return 1 - (1 - sustain) * (afterAttack / decayMs);
  }

  const afterDecay = afterAttack - decayMs;
  if (afterDecay < holdMs) return sustain;

  const afterHold = afterDecay - holdMs;
  if (afterHold < releaseMs) return sustain * (1 - afterHold / releaseMs);
  return 0;
}

export function envelopeLength({ attackMs, decayMs, holdMs, releaseMs }) {
  return attackMs + decayMs + holdMs + releaseMs;
}
