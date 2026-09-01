/**
 * A held tone gated by an intensity, 0 (nothing happening) to 1 (flat out).
 *
 * This started as the tyre screech and is now the shape four voices share, because
 * they are the same instrument played from different signals: a slide, a lockup,
 * a road surface and a braking load all last as long as they last. Unlike an
 * impact or a shift there is no fixed duration to schedule, so the envelope is a
 * true ADSR with a note-on and a note-off — crossing the threshold attacks up to
 * the peak and decays to the sustain level, which is then held and tracked for as
 * long as the condition continues; dropping back below releases to silence.
 *
 * Tonal for the same reason as everything else here — a shaker only really moves
 * near its resonance, so a broadband hiss would not be felt. These are things you
 * feel through the seat, not sounds you hear.
 *
 * One oscillator per voice, held for the life of the page. Retriggering a fresh
 * oscillator on every note-on would click, and these notes start while the car is
 * already moving.
 */

import { applyWave, waveKey } from './phase.js';
import { LOOKAHEAD, ramp, TAU_FAST, TAU_SLIDER } from './scheduling.js';

/**
 * @param name the params group this voice reads — `params[name]` must carry
 *   wave, phaseDeg, freq, attackMs, decayMs, sustain, releaseMs and volume.
 */
export function createSustainedVoice(name) {
  let ctx = null;
  let osc = null;
  let gain = null;
  let appliedWave = null;

  /** True while the note is held, i.e. while the condition is happening. */
  let held = false;
  /** Context time at which the attack and decay have finished. */
  let envelopeUntil = 0;

  /**
   * Cancel any scheduled automation and carry on from wherever the value is now.
   * Reading `.value` mid-ramp gives the current computed level — a read, not the
   * per-message assignment that causes zipper noise.
   */
  function cancelHold(param, at) {
    param.cancelScheduledValues(at);
    param.setValueAtTime(param.value, at);
  }

  return {
    name,

    init(context, destination, params) {
      ctx = context;

      osc = ctx.createOscillator();
      appliedWave = waveKey(params[name].wave ?? 'sine', params[name].phaseDeg);
      applyWave(ctx, osc, params[name].wave ?? 'sine', params[name].phaseDeg);
      osc.frequency.value = params[name].freq;

      gain = ctx.createGain();
      gain.gain.value = 0;

      osc.connect(gain);
      gain.connect(destination);
      osc.start();

      held = false;
      envelopeUntil = 0;
    },

    applyParams(params) {
      if (!osc) return;
      ramp(osc.frequency, params[name].freq, TAU_SLIDER);
      // Not an AudioParam, so it cannot be ramped; switching can click, which is
      // acceptable while tuning and never happens mid-note. Keyed so a slider
      // moving elsewhere does not re-apply the same waveform on every change.
      const key = waveKey(params[name].wave ?? 'sine', params[name].phaseDeg);
      if (key !== appliedWave) {
        appliedWave = key;
        applyWave(ctx, osc, params[name].wave ?? 'sine', params[name].phaseDeg);
      }
    },

    /**
     * Drive the voice from its intensity, 0 (idle) to 1 (full).
     *
     * @returns {'on'|'off'|null} note transitions, so the caller can duck other
     *   effects for exactly as long as this one sounds.
     */
    update(intensity, params) {
      if (!ctx || !gain) return null;

      const { attackMs, decayMs, sustain, releaseMs, volume } = params[name];
      const peak = volume * intensity;

      if (intensity > 0) {
        if (!held) {
          held = true;
          const t0 = ctx.currentTime + LOOKAHEAD;
          const attack = attackMs / 1000;
          const decay = decayMs / 1000;
          cancelHold(gain.gain, t0);
          gain.gain.linearRampToValueAtTime(peak, t0 + attack);
          gain.gain.linearRampToValueAtTime(peak * sustain, t0 + attack + decay);
          envelopeUntil = t0 + attack + decay;
          return 'on';
        }
        // Past the attack and decay, follow how hard it is going. Scheduled,
        // never assigned, so a jittery stream of packets cannot make it stutter.
        if (ctx.currentTime >= envelopeUntil) {
          ramp(gain.gain, peak * sustain, TAU_FAST);
        }
        return null;
      }

      if (held) {
        held = false;
        const t0 = ctx.currentTime + LOOKAHEAD;
        cancelHold(gain.gain, t0);
        gain.gain.linearRampToValueAtTime(0, t0 + releaseMs / 1000);
        return 'off';
      }
      return null;
    },

    /** Whether the note is currently held, for the cluster to show. */
    isHeld() {
      return held;
    },

    /** Drop straight to silence — used when the gate closes mid-note. */
    silence() {
      if (!gain || !held) return;
      held = false;
      ramp(gain.gain, 0, TAU_FAST);
    },
  };
}
