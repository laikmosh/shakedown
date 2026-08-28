/**
 * The voices as the screens present them: order, display name, meter scale.
 *
 * Kept apart from `audio/graph.js`, which owns the same list for a different
 * reason — there it is the order buses are built in, an audio-graph invariant
 * the tests depend on. Here it is what a person reads down. They happen to
 * match today; nothing should force them to.
 *
 * `meterMax` is the full-scale value of the Play screen's bar for that voice,
 * in whatever unit the reading is measured in.
 *
 * `needs` names a wire field the voice cannot work without. It exists so the UI
 * can say "your console does not send this" rather than leaving a voice that is
 * switched on, correctly configured, and permanently silent — which is
 * indistinguishable from a bug.
 */
export const VOICES = [
  { key: 'engine', name: 'Engine' },
  { key: 'road', name: 'Road', meterMax: 3 },
  { key: 'impact', name: 'Impacts', meterMax: 6 },
  { key: 'shift', name: 'Shift', meterMax: 1 },
  { key: 'screech', name: 'Screech', meterMax: 0.6 },
  { key: 'lockup', name: 'Lockup', meterMax: 0.4 },
  { key: 'understeer', name: 'Push', meterMax: 1, needs: 'steer' },
  { key: 'oversteer', name: 'Slide', meterMax: 1, needs: 'steer' },
  { key: 'brake', name: 'Brake', meterMax: 1.5 },
  { key: 'revlimit', name: 'Limiter', meterMax: 1 },
  { key: 'assist', name: 'Assist', meterMax: 1 },
  { key: 'boost', name: 'Turbo', meterMax: 1 },
];

/** Everything the Play screen meters. The engine is the dial, not a bar. */
export const METERED = VOICES.filter((voice) => voice.meterMax !== undefined);

/**
 * Whether the packet format currently arriving can drive `voice`.
 *
 * Packet A carries no steering, so the two balance voices cannot work on a
 * console running a GT7 older than 1.42 — see server/gt7_packet.py.
 */
export function voiceSupported(voice, format) {
  if (voice.needs !== 'steer') return true;
  return format !== 'A';
}
