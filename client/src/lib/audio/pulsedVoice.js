/**
 * A tone chopped at a fixed rate — the shape of an intervention.
 *
 * The rev limiter and a traction-control cut are not textures and not strikes:
 * they are something repeatedly interrupting the drivetrain, several times a
 * second, for as long as the condition lasts. A held tone cannot say that and a
 * one-shot cannot either. Chopping is what makes it read as machinery fighting
 * you rather than as another drone.
 *
 *   osc ──► chop ──► level ──► destination
 *              ▲
 *            lfo (square) via depth
 *
 * The chop is done with an LFO summed into a gain's AudioParam rather than by
 * scheduling envelopes per pulse. Scheduled pulses would mean writing automation
 * on every telemetry packet for as long as the limiter is held, which is the one
 * thing this project's scheduling rule exists to prevent; an LFO runs in the
 * audio thread and costs nothing per packet.
 *
 * A square LFO swings ±1, so a depth of 0.5 against an intrinsic 0.5 lands the
 * chop exactly between silence and unity — full gate, no residual drone between
 * pulses.
 */

import { applyWave, waveKey } from './phase.js';
import { ramp, TAU_FAST, TAU_SLIDER } from './scheduling.js';

const DEPTH = 0.5;

/**
 * @param name the params group this voice reads — `params[name]` must carry
 *   wave, phaseDeg, freq, rateHz and volume.
 */
export function createPulsedVoice(name) {
  let audioCtx = null;
  let osc = null;
  let lfo = null;
  let level = null;
  let active = false;
  let appliedWave = null;

  return {
    name,

    init(ctx, destination, params) {
      const settings = params[name];
      audioCtx = ctx;

      osc = ctx.createOscillator();
      appliedWave = waveKey(settings.wave ?? 'square', settings.phaseDeg);
      applyWave(ctx, osc, settings.wave ?? 'square', settings.phaseDeg);
      osc.frequency.value = settings.freq;

      const chop = ctx.createGain();
      chop.gain.value = DEPTH;

      lfo = ctx.createOscillator();
      lfo.type = 'square';
      lfo.frequency.value = settings.rateHz;

      const depth = ctx.createGain();
      depth.gain.value = DEPTH;
      lfo.connect(depth).connect(chop.gain);

      level = ctx.createGain();
      level.gain.value = 0;

      osc.connect(chop).connect(level).connect(destination);
      osc.start();
      lfo.start();
      active = false;
    },

    applyParams(params) {
      if (!osc) return;
      const settings = params[name];
      ramp(osc.frequency, settings.freq, TAU_SLIDER);
      ramp(lfo.frequency, settings.rateHz, TAU_SLIDER);
      const key = waveKey(settings.wave ?? 'square', settings.phaseDeg);
      if (key !== appliedWave) {
        appliedWave = key;
        applyWave(audioCtx, osc, settings.wave ?? 'square', settings.phaseDeg);
      }
    },

    /**
     * Drive from intensity, 0 (not intervening) to 1 (full).
     *
     * @returns {'on'|'off'|null} transitions, so the caller can duck for exactly
     *   as long as the intervention lasts.
     */
    update(intensity, params) {
      if (!level) return null;
      ramp(level.gain, params[name].volume * intensity, TAU_FAST);

      const next = intensity > 0;
      if (next === active) return null;
      active = next;
      return active ? 'on' : 'off';
    },

    isHeld() {
      return active;
    },

    silence() {
      if (!level || !active) return;
      active = false;
      ramp(level.gain, 0, TAU_FAST);
    },
  };
}
