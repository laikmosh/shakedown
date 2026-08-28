/**
 * The tuning parameters themselves: every value that shapes how the rig feels.
 *
 * Adjustable live from the phone while seated — no reload, and never a server
 * redeploy, because the server ships telemetry rather than effect parameters.
 *
 * Plain JavaScript, deliberately apart from `params.svelte.js`: that module is
 * reactive state and cannot be imported outside a Svelte build, which would put
 * these values out of reach of the tests. The audio graph's list of voices and
 * this list of parameter groups have to agree exactly, and that is worth a test
 * rather than a convention.
 *
 * ## Which voices start switched on
 *
 * Not all of them, and the split is not arbitrary. A voice is on by default only
 * when its trigger is unambiguous from the telemetry alone: a gear change is
 * exact, deceleration in g is physics, wheel slip has a measurable baseline. A
 * voice stays off when its threshold depends on a number nobody can know in
 * advance — how much your suspension moves on your surfaces, what this car's
 * boost field reads at atmospheric — or when the meaning of a flag is itself in
 * doubt. Those ship silent, with the Data tab showing the raw figure and a
 * calibration to set the threshold from real driving.
 *
 * That rule is not caution for its own sake. Every default in this project
 * picked by reasoning rather than measurement turned out wrong on contact with a
 * real lap, and a haptic effect that fires constantly is worse than one that
 * never fires: it is felt as noise, and it drowns the ones that are right.
 */

/** Where a voice is sent. `both` is full level to each side, never -3dB. */
export const CHANNELS = ['both', 'left', 'right'];

/**
 * Which device plays a voice.
 *
 * A zone is a phone. Each device is told which zone it is, each voice is
 * assigned to one, and a device plays only its own — so a second phone with a
 * second amp becomes a second tactile channel with no cabling and no sound card
 * between them. `all` on either side means "no opinion", which is why a single
 * phone that has never heard of zones plays everything.
 */
export const ZONES = ['all', 'A', 'B', 'C', 'D'];

export const DEFAULTS = {
  master: { volume: 0.8 },
  engine: {
    enabled: true,
    solo: false,
    channel: 'both',
    zone: 'all',
    // Pitch sweeps across this range with revs. Set both ends to the same value
    // for the original fixed-frequency behaviour, parked on the shaker's
    // measured resonance — use the test-tone sweep to find it.
    freqMin: 35,
    freqMax: 60,
    wave: 'sine',
    floor: 0.25,
    exp: 1.5,
    volume: 0.8,
    // Which slice of the rev range maps to the full output range. With autoBand
    // on it follows each car's own shift-light point, which is the only hint the
    // stream gives about where a car is actually driven — a fixed percentage
    // that suits a road car leaves a race car pinned near the top, where pitch
    // and level barely move. The manual pair is the override.
    autoBand: true,
    rpmFloorPct: 0.25,
    rpmCeilPct: 1.0,
  },
  /**
   * Road texture: the surface under the car, from real suspension movement.
   *
   * Off by default because its threshold is the one number that cannot be
   * reasoned about — it is however much your suspension happens to move on the
   * tracks you drive, in this car, at your pace. Calibrate it from a lap and
   * switch it on; a texture bed set too low never stops, and a continuous drone
   * masks every event this rig exists to deliver.
   */
  road: {
    enabled: false,
    solo: false,
    channel: 'both',
    zone: 'all',
    wave: 'sine',
    freq: 34,
    volume: 0.35,
    attackMs: 25,
    decayMs: 60,
    sustain: 1,
    releaseMs: 140,
    thresholdMm: 0.3,
    fullMm: 2.5,
    // Per-surface weights, used only when the console sends packet C. GT7 names
    // the surface under each tyre, so a kerb no longer has to be inferred from
    // how hard the suspension moved — which is what made this voice need
    // calibrating in the first place. Tarmac is pulled down because it is what
    // you are on almost all the time and a bed you never stop noticing is one
    // you stop feeling.
    surfTarmac: 0.6,
    surfKerb: 1.0,
    surfOff: 1.3,
  },
  impact: {
    enabled: true,
    solo: false,
    channel: 'both',
    zone: 'all',
    // Priority ducks the other effects while this one sounds, so a kerb strike
    // reads as a distinct event rather than a bump in the engine drone.
    priority: false,
    wave: 'sine',
    thresholdMm: 1.5,
    // Tonal, not noise — a shaker only really moves near its resonance. Defaults
    // to the same frequency as the other effects because that is the one proven
    // to be felt; shift it a few Hz to tell kerbs apart from the engine by pitch.
    freq: 40,
    attackMs: 4,
    decayMs: 60,
    sustain: 0.25,
    holdMs: 30,
    releaseMs: 90,
    volume: 0.9,
  },
  shift: {
    enabled: true,
    solo: false,
    channel: 'both',
    zone: 'all',
    priority: false,
    wave: 'sine',
    freq: 40,
    decayMs: 90,
    volume: 1.0,
    // A downshift is the same event arriving softer and lower. Set these to 1
    // and 0 and the two directions become indistinguishable again.
    downLevel: 0.8,
    downFreqOffset: -5,
  },
  screech: {
    enabled: true,
    solo: false,
    channel: 'both',
    zone: 'all',
    priority: false,
    wave: 'sine',
    freq: 55,
    attackMs: 30,
    decayMs: 120,
    sustain: 0.7,
    releaseMs: 180,
    volume: 0.7,
    // Slip as a fraction of road speed. Measured baseline on a real lap is a
    // steady 4% — driven wheels always turn a bit faster than the car — so the
    // threshold has to clear that or it screeches continuously.
    thresholdPct: 0.15,
    /** Slip ratio at which the effect reaches full strength. */
    fullPct: 0.6,
    /** 'auto' works the telemetry unit out from the data; see lib/slip.js. */
    unit: 'auto',
  },
  /**
   * Lockup: the other sign of the same measurement.
   *
   * Screech used to fire on the magnitude of slip, so a locked wheel and a
   * spinning one produced the identical sound at opposite ends of a corner.
   * Split apart, this is the braking cue and screech is the throttle cue. On by
   * default so that behaviour is preserved rather than quietly lost — it uses
   * the same measured baseline, and its threshold sits lower because a locking
   * wheel has no equivalent of the permanent margin a driven one carries.
   */
  lockup: {
    enabled: true,
    solo: false,
    channel: 'both',
    zone: 'all',
    priority: false,
    wave: 'sine',
    freq: 45,
    attackMs: 20,
    decayMs: 100,
    sustain: 0.8,
    releaseMs: 140,
    volume: 0.7,
    thresholdPct: 0.08,
    fullPct: 0.4,
  },
  /**
   * Understeer: the car turning less than it was asked to.
   *
   * Measured against this car's own neutral rather than against a textbook —
   * see lib/balance.js, and note that every real car understeers a little all
   * the time, so a textbook reference would have this running for whole laps.
   * Silent until that neutral has been measured, and silent forever on a
   * console too old to send a steering angle.
   *
   * Low and dull on purpose: a push is a scrub, not an event.
   */
  understeer: {
    enabled: true,
    solo: false,
    channel: 'both',
    zone: 'all',
    priority: false,
    wave: 'sine',
    freq: 33,
    volume: 0.55,
    attackMs: 60,
    decayMs: 140,
    sustain: 0.9,
    releaseMs: 240,
    /** How far from neutral counts, as a fraction of the car's own reference. */
    threshold: 0.15,
    full: 0.6,
  },
  /**
   * Oversteer: the car rotating more than it was asked to.
   *
   * The same measurement as understeer with the opposite sign, so the two can
   * never fire at once. Sharper and higher than the push, because the rear
   * stepping out is an event you want to catch rather than a load you lean on.
   */
  oversteer: {
    enabled: true,
    solo: false,
    channel: 'both',
    zone: 'all',
    priority: false,
    wave: 'sine',
    freq: 58,
    volume: 0.6,
    attackMs: 20,
    decayMs: 90,
    sustain: 0.9,
    releaseMs: 170,
    threshold: 0.15,
    full: 0.8,
  },
  /**
   * Braking load, from deceleration.
   *
   * GT7 sends no accelerometer, so this is differentiated from road speed — see
   * lib/detect.js. On by default because g is g: 0.55 is far above what engine
   * braking or a lift produces and far below a real stop, in any car, on any
   * track, with no per-car number to discover first.
   */
  brake: {
    enabled: true,
    solo: false,
    channel: 'both',
    zone: 'all',
    priority: false,
    wave: 'sine',
    freq: 30,
    volume: 0.5,
    attackMs: 40,
    decayMs: 90,
    sustain: 0.9,
    releaseMs: 200,
    thresholdG: 0.55,
    fullG: 1.4,
    /** Require the brake pedal, so a lift or a slow corner is not "braking". */
    requireBrake: true,
  },
  /**
   * The rev limiter: a stutter, not a tone.
   *
   * `source` exists because GT7's flag is genuinely ambiguous — the bit gt-telem
   * calls `rev_limit` is widely understood as the shift-light alert, which comes
   * on well before the limiter and would leave this buzzing through the top of
   * every gear. So the default is the unambiguous reading: a fraction of the
   * car's own rev limit. Switch to `flag` if the Data tab shows the bit doing
   * what you want on your cars.
   */
  revlimit: {
    enabled: true,
    solo: false,
    channel: 'both',
    zone: 'all',
    priority: false,
    wave: 'square',
    freq: 46,
    volume: 0.6,
    rateHz: 14,
    source: 'rpm',
    thresholdPct: 0.97,
  },
  /**
   * Traction control or stability control intervening.
   *
   * The nearest thing GT7 offers to SimHub's ABS pulse, which has no equivalent
   * here — there is no ABS flag in the stream and inventing one would be a lie
   * the seat tells your feet. Off by default because it is not established
   * whether these bits mean "intervening" or merely "switched on": one is an
   * event, the other is a setting that would pulse for an entire lap. The Data
   * tab shows both bits live, which settles it in about a corner.
   */
  assist: {
    enabled: false,
    solo: false,
    channel: 'both',
    zone: 'all',
    priority: false,
    wave: 'square',
    freq: 52,
    volume: 0.5,
    rateHz: 18,
    /** 'tcs' | 'asm' | 'any' */
    source: 'tcs',
  },
  /**
   * The turbo dump when the throttle shuts.
   *
   * Off by default because the boost field's units are undocumented and differ
   * by car and by reading. The detector measures a RISE above this car's own
   * off-throttle floor, which is unit-agnostic, but the threshold still has to
   * be set against a number you have actually seen — the Data tab shows boost
   * and its measured floor while you drive.
   */
  boost: {
    enabled: false,
    solo: false,
    channel: 'both',
    zone: 'all',
    priority: false,
    wave: 'sine',
    freq: 36,
    decayMs: 140,
    volume: 0.7,
    /** Boost rise, in whatever units this car reports, that counts as a dump. */
    dropThreshold: 0.3,
  },
  /** How far non-prioritised effects drop, and how gently they come back. */
  duck: { amount: 0.25, releaseMs: 120 },
  /**
   * Shared by the two balance voices, because they are one measurement.
   *
   * `axis` is which of GT7's three angular velocities is yaw. The stream does
   * not say, so 'auto' picks the one that consistently rotates with the
   * steering — the same approach the wheel-speed unit takes, and for the same
   * reason: it is determinable from the data, so it should not be a guess.
   */
  balance: { axis: 'auto', minSpeed: 15 },
  tone: { freq: 40, volume: 0.5, channel: 'both' },
  /** Levels the hand-driven tests hold. */
  test: { rpm: 3000, slip: 0.6 },
};

/**
 * What a profile captures: the rig's feel, not the tuning aids.
 *
 * `test` and `tone` are excluded deliberately. The test sliders are scratch
 * values, and the resonance sweep is a property of the transducer bolted to your
 * seat — neither changes with the car, and including them would mean every nudge
 * of a test slider marked the profile as edited.
 */
export const PROFILE_GROUPS = Object.keys(DEFAULTS).filter(
  (group) => group !== 'test' && group !== 'tone'
);

