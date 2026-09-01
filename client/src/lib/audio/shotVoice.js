/**
 * A single percussive burst — the gear-shift thump and the turbo dump.
 *
 * A sine with a very short attack and an exponential decay: a punch, not a
 * wobble. No noise and no filter, so it reads as one clean mechanical event
 * rather than the broadband texture of a kerb strike.
 *
 * A fresh oscillator per shot, unlike the held voices. These are rare and short,
 * so the node churn is nothing, and a shot that overlaps its predecessor has to
 * be able to sound alongside it rather than steal its envelope.
 *
 * `level` and `freqOffset` exist so one voice can have more than one character
 * without a second set of sliders. A downshift is the same event as an upshift
 * arriving softer and lower, and that is exactly what those two express — set
 * them to 1 and 0 and the two become indistinguishable again, which is the same
 * idiom as closing the engine's frequency range to get a fixed tone back.
 */

import { applyWave } from './phase.js';
import { context, now, shot, LOOKAHEAD } from './scheduling.js';

const ATTACK = 0.003;

/** Below this a shaker does nothing at all, so a big negative offset cannot mute it. */
const MIN_FREQ = 15;

/**
 * @param name the params group this voice reads — `params[name]` must carry
 *   wave, freq, decayMs and volume.
 */
export function createShotVoice(name) {
  let destination = null;

  return {
    name,

    init(ctx, dest) {
      destination = dest;
    },

    /**
     * @param opts.level scales the peak, for a softer variant of the same event
     * @param opts.freqOffset Hz added to the tuned frequency, for a lower one
     * @returns {number} how long the shot sounds, in seconds — ducking needs it.
     */
    fire(params, { level = 1, freqOffset = 0 } = {}) {
      const ctx = context();
      if (!ctx || !destination) return 0;

      const { freq, wave, phaseDeg, decayMs, volume } = params[name];
      const peak = volume * level;
      if (peak <= 0) return 0;
      const decay = decayMs / 1000;

      const osc = ctx.createOscillator();
      // A fresh oscillator starts its waveform at the wave's own zero, so on a
      // shot the phase is literally the shape of the first millisecond: 90°
      // begins a sine at its crest, a harder leading edge than easing up.
      applyWave(ctx, osc, wave ?? 'sine', phaseDeg);
      osc.frequency.value = Math.max(MIN_FREQ, freq + freqOffset);

      const gain = ctx.createGain();
      const startAt = now() + LOOKAHEAD;
      const endAt = shot(gain.gain, peak, ATTACK, decay, startAt);

      osc.connect(gain).connect(destination);
      osc.start(startAt);
      osc.stop(endAt + 0.02);
      osc.onended = () => {
        osc.disconnect();
        gain.disconnect();
      };

      return ATTACK + decay;
    },
  };
}
