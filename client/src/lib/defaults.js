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
 * ## Where these numbers come from
 *
 * Every value here is a MEASURED tuning, not a reasoned one: the complete
 * working setup from the author's rig — a seat shaker with its resonance at
 * ~32 Hz, driven through a small class-D amp, tuned and calibrated over real
 * GT7 laps. That rule has history behind it: every default in this project
 * that was picked by reasoning rather than measurement turned out wrong on
 * contact with a real lap, and a haptic effect that fires constantly is worse
 * than one that never fires — it is felt as noise, and it drowns the ones
 * that are right.
 *
 * A measured tuning is still measured on ONE rig. The frequencies assume a
 * shaker that lives around 30 Hz (run the resonance sweep and shift them to
 * yours), and the three thresholds that depend on your hardware and your
 * driving — road texture, impacts, slip — each have a calibrate-from-driving
 * flow that re-fits them in about fifteen seconds. The defaults are a
 * starting grid, not a verdict.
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
    // Pitch sweeps across this range with revs — anchored just below the
    // shaker's resonance so the low gears breathe and the top of the range
    // still moves the seat. Set both ends to the same value for a fixed
    // frequency, parked on the resonance the test-tone sweep finds.
    freqMin: 30,
    freqMax: 64,
    wave: 'triangle',
    // Where in its cycle the wave starts, degrees. Inaudible alone; it tunes
    // how voices near the same frequency sum at the shaker — see audio/phase.js.
    phaseDeg: 0,
    floor: 0.12,
    exp: 1,
    volume: 0.5,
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
   * The threshold pair here is a calibrated reading — this is the one number
   * that cannot be reasoned about, only measured, because it is however much
   * your suspension happens to move on the tracks you drive, at your pace. If
   * the bed drones on smooth tarmac or never appears at all, run *Calibrate
   * from driving*; a texture bed set too low never stops, and a continuous
   * drone masks every event this rig exists to deliver. Kept deliberately
   * quiet relative to the events for the same reason.
   */
  road: {
    enabled: true,
    solo: false,
    channel: 'both',
    zone: 'all',
    wave: 'triangle',
    phaseDeg: 0,
    freq: 50,
    volume: 0.38,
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
    priority: true,
    // A hard punch with a long wobble out: no sustain, all decay-release. The
    // square wave is what finally made impacts felt at all — see the README on
    // why broadband bursts were not.
    wave: 'square',
    phaseDeg: 0,
    thresholdMm: 4,
    // Crashes come in through the accelerometer, not the suspension: a wall
    // stops the car without moving a wheel, which is why suspension-triggered
    // impacts alone never register a shunt. The trigger is a one-frame jump in
    // the body-acceleration vector, in g — pedals and grip build in tenths of
    // a g per frame, so a jump past crashG is contact (see detect.js). Strength
    // ramps to full at crashFullG.
    crashG: 2,
    crashFullG: 6,
    freq: 31,
    attackMs: 3,
    decayMs: 185,
    sustain: 0,
    holdMs: 0,
    releaseMs: 390,
    volume: 1,
  },
  shift: {
    enabled: true,
    solo: false,
    channel: 'both',
    zone: 'all',
    priority: true,
    wave: 'square',
    phaseDeg: 0,
    freq: 28.5,
    decayMs: 95,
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
    priority: true,
    wave: 'triangle',
    phaseDeg: 0,
    freq: 40,
    attackMs: 30,
    decayMs: 120,
    sustain: 0.7,
    releaseMs: 180,
    volume: 0.79,
    // Slip as a fraction of road speed. Measured baseline on a real lap is a
    // steady 4% — driven wheels always turn a bit faster than the car — so the
    // threshold has to clear that or it screeches continuously. 6% sits just
    // clear of it: the game's audible squeal starts well before gross
    // wheelspin, and at the original 7% the seat arrived late to every slide.
    thresholdPct: 0.06,
    // Slip ratio at which the effect reaches full strength. A 25% slide is
    // already a proper one; the original 50% kept the voice near-silent
    // through everything short of a spin, which read as "not working".
    fullPct: 0.25,
    /** 'auto' works the telemetry unit out from the data; see lib/slip.js. */
    unit: 'auto',
  },
  /**
   * Lockup: the other sign of the same measurement.
   *
   * Screech used to fire on the magnitude of slip, so a locked wheel and a
   * spinning one produced the identical sound at opposite ends of a corner.
   * Split apart, this is the braking cue and screech is the throttle cue. It
   * uses the same measured baseline, and its threshold sits lower because a
   * locking wheel has no equivalent of the permanent margin a driven one
   * carries. The sawtooth is deliberate — grittier than the screech, so the
   * two ends of the slip read differently through the seat.
   */
  lockup: {
    enabled: true,
    solo: false,
    channel: 'both',
    zone: 'all',
    priority: false,
    wave: 'sawtooth',
    phaseDeg: 0,
    freq: 31,
    attackMs: 20,
    decayMs: 100,
    sustain: 0.8,
    releaseMs: 140,
    volume: 0.67,
    // 5% also catches the scrub of a car sliding more than it is rolling —
    // a pure lateral slide reads as the car outrunning its wheels, and at the
    // original 8% a drift had to pass ~20° before this side said anything.
    thresholdPct: 0.05,
    fullPct: 0.25,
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
    priority: true,
    wave: 'sine',
    phaseDeg: 0,
    freq: 22,
    volume: 0.62,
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
    wave: 'triangle',
    phaseDeg: 0,
    freq: 29.5,
    volume: 0.62,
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
   * On by default because g is g: 0.55 is far above what engine braking or a
   * lift produces and far below a real stop, in any car, on any track, with no
   * per-car number to discover first. Measured directly when the game sends
   * body acceleration, differentiated from road speed when it does not — see
   * lib/detect.js.
   */
  brake: {
    enabled: true,
    solo: false,
    channel: 'both',
    zone: 'all',
    priority: false,
    wave: 'triangle',
    phaseDeg: 0,
    freq: 27.5,
    volume: 0.52,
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
   * `source` was once in doubt: the flag bit was widely understood to be the
   * shift-light alert, which would leave this buzzing through the top of every
   * gear. Watched in the Data tab against real cars, the bit tracks the
   * limiter itself — so `flag` is the default, being the game's own word for
   * the event. If a car of yours proves the other reading, `rpm` triggers on a
   * fraction of the car's own rev limit and owes nothing to the flag.
   */
  revlimit: {
    enabled: true,
    solo: false,
    channel: 'both',
    zone: 'all',
    priority: false,
    wave: 'square',
    phaseDeg: 0,
    freq: 64,
    volume: 1,
    rateHz: 14,
    source: 'flag',
    thresholdPct: 0.97,
  },
  /**
   * Traction control or stability control intervening.
   *
   * The nearest thing GT7 offers to SimHub's ABS pulse, which has no equivalent
   * here — there is no ABS flag in the stream and inventing one would be a lie
   * the seat tells your feet. Watched live, GT7's TCS bit blips with the
   * intervention rather than sitting on for the lap, which is what earned this
   * its place in the default mix. If it drones on one of your cars, the Data
   * tab shows both bits live and settles it in about a corner.
   */
  assist: {
    enabled: true,
    solo: false,
    channel: 'both',
    zone: 'all',
    priority: false,
    wave: 'sine',
    phaseDeg: 0,
    freq: 41.5,
    volume: 0.83,
    rateHz: 18,
    /** 'tcs' | 'asm' | 'any' */
    source: 'tcs',
  },
  /**
   * The turbo dump when the throttle shuts.
   *
   * The boost field's units are undocumented and differ by car and by reading,
   * so the detector measures a RISE above this car's own off-throttle floor —
   * unit-agnostic, and silent on a naturally aspirated car by construction.
   * The threshold is measured against real turbocharged cars; if a car of
   * yours dumps softer than it reads, the Data tab shows boost and its
   * measured floor while you drive.
   */
  boost: {
    enabled: true,
    solo: false,
    channel: 'both',
    zone: 'all',
    priority: false,
    wave: 'sine',
    phaseDeg: 0,
    freq: 32.5,
    decayMs: 260,
    volume: 1,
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
  /** The resonance sweep starts at the reference rig's measured peak. */
  tone: { freq: 32, volume: 0.5, channel: 'both' },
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
