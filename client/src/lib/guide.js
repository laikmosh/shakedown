/**
 * What each voice is, when it fires, what it should feel like, and what every
 * control does to it.
 *
 * This exists because a panel of eight sliders is not self-explanatory, and the
 * knowledge that makes them tunable was scattered across source comments and a
 * README — neither of which is open while you are seated in the rig with the
 * engine running. Everything a person needs in order to tune a voice by feel is
 * here, next to the voice.
 *
 * `feel` is the part that is easy to skip and the most useful. Every voice is a
 * tone with an envelope, so they are all capable of sounding the same as each
 * other; what separates a kerb strike from a gear thump is a decision about what
 * the driver should be able to tell apart without thinking. Writing that down is
 * what stops the twelve of them converging into one buzz.
 *
 * `controls` covers only what is specific to the voice. The state and routing
 * buttons every voice shares are described once in `SHARED`.
 */

/** Controls every voice has, described once rather than twelve times. */
export const SHARED = [
  ['On / Muted', 'Silences this voice without losing its settings.'],
  [
    'Solo',
    'Silences every other voice so this one can be tuned in isolation. Scoped to voices this device plays, so soloing something assigned to another phone cannot mute yours.',
  ],
  [
    'Priority',
    'While this voice sounds, the others are pulled down — see Ducking. Use it on events that get lost in the engine drone; it is meaningless on voices that sound continuously.',
  ],
  [
    'Phase',
    'Where in its cycle the wave starts, in degrees. Inaudible on a voice alone — it decides how this voice sums with another near the same frequency: in step they reinforce, half a turn apart they thin each other out. Hold both voices and turn until the overlap feels right. On the one-shots it also shapes the very first edge of the hit — 90° starts a sine at its crest.',
  ],
  [
    'Channel',
    'Which output it goes to. Both sends full level to each side, not the −3 dB a stereo panner would.',
  ],
  [
    'Zone',
    'Which phone plays it, when a second device is driving a second shaker. All means every device.',
  ],
];

/** Controls shared by every voice built on a held ADSR tone. */
const ENVELOPE = [
  ['Wave', 'The oscillator shape. Sine is purest; the others add harmonics a shaker may or may not reproduce.'],
  ['Frequency', 'The pitch. Sit it near the shaker resonance you measured to be felt at all, and a few Hz from its neighbours so voices stay distinguishable.'],
  ['Level', 'How loud this voice is at full intensity.'],
  ['Attack', 'How fast it arrives once the condition starts. Short reads as a snap, long as a swell.'],
  ['Decay', 'How fast it falls from the initial peak to the sustain level.'],
  ['Sustain', 'The level it holds at for as long as the condition lasts, as a fraction of the peak. This is most of what you feel, because most of the event is the holding part.'],
  ['Release', 'How fast it lets go once the condition ends. Long release blurs one event into the next.'],
];

export const GUIDE = {
  engine: {
    what: 'The engine itself — a tone that rises in pitch and strength with revs. The bed everything else is felt against.',
    when: 'Continuously, whenever the car is on track and not paused. It never stops, so it is the one voice that cannot be an event.',
    feel: 'A hum that tightens as the engine works. You should be able to shut your eyes and know roughly what gear you are in.',
    controls: [
      ['Wave', 'The oscillator shape. Sine is the cleanest; sawtooth and square add a rasp some shakers reproduce and some do not.'],
      ['Low / High frequency', 'The pitch at the bottom and top of the rev band. Set them apart to sweep with revs, which is what makes it read as an engine. Set them equal for a fixed tone — useful if your shaker only really moves in a narrow band, since a sweep that wanders off resonance fades out at the extremes.'],
      ['Level', 'Overall strength at the top of the band.'],
      ['Floor', 'How much is felt at idle, so the engine does not vanish when you lift.'],
      ['Curve', 'How the level bends between floor and full. Higher keeps the low end quiet and makes the top of the range dramatic; perceived vibration is roughly logarithmic, so a straight line feels flat until redline.'],
      ['Auto band', 'Fits the mapping to the rev range this car is actually driven in, using the shift light GT7 reports. Worth leaving on: a race car lives between 8000 and its limit and never sees the bottom half of the tacho, so mapping from zero spends the whole effect on revs that never happen.'],
      ['Band floor / ceiling', 'The manual override for that, as fractions of the rev limit.'],
    ],
  },

  road: {
    what: 'The surface under the car — a continuous bed that rises and falls with how rough the road is.',
    when: 'Whenever all four wheels are moving together. It is measured from the RMS of suspension travel, not the worst wheel, which is exactly what separates a surface from a strike: a kerb spikes one corner, coarse tarmac moves everything a little, constantly.',
    feel: 'A low grain you stop noticing until it changes. It should almost disappear on smooth tarmac and come up under you on rough ground — if you can feel it on a billiard-table straight, the threshold is too low.',
    controls: [
      ...ENVELOPE,
      ['Quiet below', 'Suspension movement under this is silence. Your smoothest tarmac must sit below it or the bed never stops.'],
      ['Full at', 'Movement at which it reaches full strength — the roughest surface you drive on.'],
      ['On tarmac / kerbs / off track', 'Per-surface weights, used when the console reports what each tyre is standing on. Tarmac is pulled down by default because it is what you are on almost all the time, and a bed you never stop noticing is one you stop feeling.'],
    ],
    needs: 'The surface weights need packet C; without it the voice still works from suspension movement alone.',
  },

  impact: {
    what: 'A single strike — a kerb, a rumble strip, a pothole, a landing, a crash.',
    when: 'The moment one wheel\'s suspension moves more in a single packet than the sensitivity allows — each wheel fires independently, so riding a kerb with two wheels hits twice. Crashes are caught separately, from a sudden jump in the body acceleration: a wall stops the car without moving the suspension, so they would otherwise never register.',
    feel: 'A distinct knock with a definite end. It should punctuate the engine, not blend into it — if kerbs feel like the road getting louder rather than something striking the car, shorten the attack or give it priority.',
    controls: [
      ['Sensitivity', 'Suspension travel in one packet that counts as a strike. The single most important control here, and the one worth calibrating: measured on a real lap, a threshold picked by reasoning fired about sixteen times a second.'],
      ['Crash trigger', 'The one-frame jolt in g that counts as contact. Braking and cornering build grip gradually, so anything past 2 g in a single frame is a hit — watch the Data tab\'s crash jolt during a shunt to place it.'],
      ['Full strength at', 'The jolt that lands the crash at full level. Every detected crash starts from a solid knock and scales up to here.'],
      ['Wave', 'The oscillator shape.'],
      ['Frequency', 'Pitch. Sit it on the shaker resonance to be felt, a few Hz off the engine so kerbs are distinguishable by pitch alone.'],
      ['Level', 'Strength of a full-force hit. Strikes scale with how hard the wheel was hit, up to three times the threshold.'],
      ['Attack', 'How sharp the strike is. A few milliseconds reads as an impact; anything long turns it into a swell.'],
      ['Decay', 'The fall from the peak to the sustain level — the body of the knock.'],
      ['Sustain', 'The level held after that. At zero the hit is pure percussion.'],
      ['Hold', 'How long the sustain is held before releasing. This is what makes a strike a thud rather than a click.'],
      ['Release', 'The tail. Long turns a knock into a rumble.'],
    ],
  },

  shift: {
    what: 'The gearbox engaging — one clean mechanical punch.',
    when: 'Every gear change the telemetry reports. Dropping into neutral is silent because there is no clunk to feel; engaging anything, reverse included, fires.',
    feel: 'A single thump you could count. Short and definite — if it wobbles, it reads as a bump rather than as the drivetrain taking up load.',
    controls: [
      ['Wave', 'The oscillator shape.'],
      ['Frequency', 'Pitch of the thump.'],
      ['Level', 'Strength of an upshift.'],
      ['Decay', 'The whole length of the event. Short is a punch; long becomes a wobble, and the scope shows the difference as visible cycles.'],
      ['Downshift level', 'How hard a downshift lands relative to an upshift. A downshift arrives softer because the blip absorbs part of it.'],
      ['Downshift pitch', 'How far below the upshift it sits. Set this to 0 and the level to 100% and the two directions become identical again.'],
    ],
  },

  screech: {
    what: 'Wheelspin — a driven wheel turning faster than the car is travelling.',
    when: 'When slip crosses your threshold, as a fraction of road speed. Only the spinning direction; a wheel the car is outrunning belongs to Lockup.',
    feel: 'A rising scrub that tracks how badly you are wasting the throttle. It should come in as the rear steps away under power and stop the instant it hooks up.',
    controls: [
      ...ENVELOPE,
      ['Threshold', 'Slip at which it starts, as a percentage of road speed. Driven wheels sit near 4% under power on a real lap, so anything close to that screeches continuously — this is why it is a ratio and not an absolute speed.'],
      ['Full slide', 'Slip at which it reaches full strength. 100% means the wheel is turning at twice road speed.'],
      ['Wheel speed unit', 'GT7\'s wheel field is documented as revolutions per second but widely read as radians — a factor of 6.28. Auto settles it from your own data and stays silent until it is sure, because reading it wrong either never fires or screeches permanently.'],
    ],
  },

  lockup: {
    what: 'A wheel locking — the car outrunning a tyre under braking.',
    when: 'When a wheel falls behind road speed by more than the threshold. The same measurement as Screech with the opposite sign, so the two can never fight over one event.',
    feel: 'A judder that tells you the tyre has stopped steering and started sliding. This is the one voice that can genuinely make you faster: it is the cue to release a little brake.',
    controls: [
      ...ENVELOPE,
      ['Threshold', 'How far behind road speed counts as locking. It sits lower than the screech threshold because a locking wheel has no equivalent of the permanent margin a driven one carries.'],
      ['Full lock', 'Where it reaches full strength. 100% is a wheel stopped dead while the car is still moving.'],
    ],
  },

  understeer: {
    what: 'The push — the car rotating less than the steering asked for.',
    when: 'While cornering, once real rotation falls short of this car\'s own neutral by more than the threshold. Silent in a straight line, below the minimum speed, and until neutral has been learned.',
    feel: 'A dull, low pressure that grows as the front gives up. It should build progressively as you ask for more than the tyres have — a switch rather than a swell means the range is too narrow.',
    controls: [
      ...ENVELOPE,
      ['Push from', 'How far short of neutral counts, as a fraction. Below this the car is simply cornering.'],
      ['Full push at', '100% is no rotation at all, or rotating the wrong way entirely.'],
      ['Yaw axis', 'Which of GT7\'s three angular velocities is yaw — the stream does not say. Auto picks the one that consistently rotates with your steering.'],
      ['Minimum speed', 'Below this the reference rotation is too small for the comparison to mean anything.'],
    ],
    needs: 'Needs a steering angle, so packet B or C — GT7 1.42 or newer. It also stays silent until it has watched enough ordinary cornering to learn what neutral is for this car.',
  },

  oversteer: {
    what: 'The slide — the car rotating more than the steering asked for.',
    when: 'While cornering, once real rotation exceeds this car\'s own neutral by more than the threshold. The same measurement as Push with the opposite sign, so the two never sound at once.',
    feel: 'A sharper, higher cue than the push, arriving fast. This is meant to be caught rather than leaned on, so keep the attack short — a slow attack tells you about a slide you have already had.',
    controls: [
      ...ENVELOPE,
      ['Slide from', 'How far past neutral counts. Below this the rear is following, not stepping out.'],
      ['Full slide at', 'How far past neutral counts as fully sideways.'],
      ['Yaw axis', 'Shared with Push — they are one measurement.'],
      ['Minimum speed', 'Shared with Push.'],
    ],
    needs: 'Needs a steering angle, so packet B or C — GT7 1.42 or newer, and a learned neutral.',
  },

  brake: {
    what: 'Braking load — the weight of deceleration through the seat.',
    when: 'Whenever deceleration exceeds the threshold, in g. Because g is g, this one needs no per-car discovery: 0.55 is far above what a lift or engine braking produces and far below a real stop, in any car on any track.',
    feel: 'A low, heavy pressure that grows with how hard you are stopping. It should feel like load rather than like an event — it is the one continuous voice with a definite beginning and end.',
    controls: [
      ...ENVELOPE,
      ['Threshold', 'Deceleration at which it starts. Engine braking runs to about 0.3 g, so stay clear of that.'],
      ['Full strength', 'Deceleration at which it saturates. A hard stop on slicks reaches about 1.5 g.'],
      ['Require the brake pedal', 'On, only the pedal counts. Off, coasting to a stop and spinning both feel like braking.'],
    ],
  },

  revlimit: {
    what: 'The rev limiter — the engine being cut, repeatedly, several times a second.',
    when: 'While the engine is against its limit, by whichever reading you choose as the source.',
    feel: 'A harsh stutter, obviously different from the engine hum underneath it. It is a warning, so it should be unpleasant enough to make you shift.',
    controls: [
      ['Source', 'Revs compares against a fraction of this car\'s own rev limit, which is unambiguous. Game flag uses GT7\'s own bit, which is widely understood to be the shift-light alert rather than the limiter — check the Data tab before trusting it, or it will buzz through the top of every gear.'],
      ['Limiter from', 'With the Revs source, the fraction of the rev limit that counts as being on it. Lower turns this into a shift light.'],
      ['Pulse rate', 'How many cuts per second. This is the entire character of the effect: slow reads as a judder, fast as a buzz.'],
      ['Wave', 'The oscillator shape underneath the chopping. Square is harshest.'],
      ['Frequency', 'Pitch of the tone being chopped.'],
      ['Level', 'Strength.'],
    ],
  },

  assist: {
    what: 'A driver aid intervening — traction or stability control cutting in.',
    when: 'While the chosen flag is set. This is the nearest honest equivalent to the ABS pulse other tools offer: GT7 sends no ABS flag, and inventing one would be a lie the seat tells your feet.',
    feel: 'A pulse distinct from the limiter, so you can tell the electronics stepping in from the engine running out of revs. Different rate, different pitch.',
    controls: [
      ['Source', 'TCS is traction control, ASM stability management, Either fires on both.'],
      ['Pulse rate', 'Cuts per second — keep it clearly different from the limiter\'s, or the two are indistinguishable.'],
      ['Wave', 'The oscillator shape.'],
      ['Frequency', 'Pitch.'],
      ['Level', 'Strength.'],
    ],
    needs: 'On real cars the TCS bit blips with the intervention, which is what earned this its place in the default mix — but a bit that instead sits on for a whole lap would pulse forever. If it drones, watch both bits in the Data tab through one corner and mute the voice for that car.',
  },

  boost: {
    what: 'The turbo dumping — boost released when the throttle shuts.',
    when: 'The moment the throttle closes with boost standing, on a car that has a turbo. Sized by how much boost had built.',
    feel: 'A soft sigh rather than a punch — longer and lower than a gear thump, because a wastegate releases rather than strikes.',
    controls: [
      ['Dump size', 'How much of a boost rise counts. The units are whatever GT7 reports for this car, which is why the live figures sit next to the slider: lift off, read the measured dump, set this just under it.'],
      ['Wave', 'The oscillator shape.'],
      ['Frequency', 'Pitch.'],
      ['Level', 'Strength of a full dump.'],
      ['Decay', 'The length of the sigh.'],
    ],
    needs: 'Silent on a naturally aspirated car by construction — it triggers on a rise above the car\'s own off-throttle floor. The boost field has no documented unit, so if a turbo car dumps without being felt, set the threshold against the measured figure in the Data tab.',
  },
};
