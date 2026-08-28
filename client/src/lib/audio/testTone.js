/**
 * Test-tone generator for finding the shaker's resonance peak by feel.
 *
 * Connected downstream of the gate, so it works while parked in a menu — which is
 * when you'll actually be sweeping it, seated in the rig with the car stopped.
 *
 * It takes a list of destinations rather than one because it is routed like
 * every other voice: sending it to a single channel is how you find out which
 * transducer is on which side, and whether one of them is wired at all.
 */

import { ramp, TAU_SLIDER } from './scheduling.js';

let osc = null;
let gain = null;
let running = false;

export function init(ctx, destinations, params) {
  osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.value = params.tone.freq;

  gain = ctx.createGain();
  gain.gain.value = 0;

  osc.connect(gain);
  for (const destination of [].concat(destinations)) gain.connect(destination);
  osc.start();
  running = false;
}

export function applyParams(params) {
  if (!osc) return;
  ramp(osc.frequency, params.tone.freq, TAU_SLIDER);
  ramp(gain.gain, running ? params.tone.volume : 0, TAU_SLIDER);
}

export function setEnabled(enabled, params) {
  running = enabled;
  applyParams(params);
}

export function isEnabled() {
  return running;
}
