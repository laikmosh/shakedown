# Tuning the rig

Everything here is live from the phone, and every voice can be triggered by
hand — nothing needs the car to be moving, and most of it does not need the
game running at all (`shakedown --sim`).

## 1. Find the shaker's resonance

In *Tune → Resonance sweep*, play the test tone and sweep 20–80 Hz by feel
until the seat buzzes hardest. That frequency is the anchor for everything
else: put it at the centre of the engine's frequency range and straight into
the impact and gear-shift fields, then save a profile.

The engine sweeps pitch with revs, which is what makes it read as an engine —
but a shaker only really moves near resonance, so a range that wanders far
from it will fade out at the extremes. Keep the range narrow around the peak
until it feels even, then widen it. Setting both ends equal restores a fixed
frequency.

## 2. Tune the rest while parked

- *Hold engine at RPM* pins the engine at whatever the Test RPM slider says,
  so the floor and curve can be felt across the whole range.
- *Test upshift*, *Test downshift*, *Test kerb hit* and *Test dump* fire one
  event at full strength. Each flashes for exactly the decay it is set to, so
  a punch and a wobble look as different as they feel.
- Every sustained voice has a *Hold* button that pins it at full intensity —
  screech, lockup, road texture, braking load — and the pulsed ones hold their
  chop.
- Test fires take the real signal path — solo, mute, channel routing and
  ducking all apply — so what you tune is what you get when driving.

When two voices sit near the same frequency — deliberate on a shaker, where
everything crowds the resonance — their sum depends on relative **Phase**: in
step they reinforce, half a turn apart they thin each other out. Each voice's
Sound section has a phase control; hold both voices and turn one until the
overlap feels right. It does nothing audible on a voice alone.

Use solo to hear one voice at a time. Then set **Priority** on the events that
get lost: a prioritised effect pulls the others down while it sounds, which is
what keeps a shift thump from blending into the engine drone when one
transducer is playing everything at once. *Duck others to* sets how far they
drop, *Duck release* how quickly they return. The engine and road texture have
no priority toggle by design: they sound continuously, so prioritising them
would just permanently mute the rest — that is what solo is for.

With twelve voices able to sound at once, watch the **limiter reading** under
*Tune → Channels*. When it is pulling back more than a few dB the whole rig
goes flat rather than loud, which is the point to drop the master or a voice
level.

## 3. Wheel slip and its unit

Slip is `wheel surface speed − ground speed`, per wheel — positive is
wheelspin (Screech), negative is lockup (Lockup), and the two are separate
voices so either can be tuned or muted without the other. Surface speed is
`rps × radius`, but games differ (and misdocument) whether wheel speed is
radians or revolutions per second. Getting that wrong is not subtle — one way
the effect never fires, the other it screeches permanently — so **auto** works
it out from your own data: while cruising the wheels are barely slipping, so
ground speed over raw wheel speed lands on 1.0 or 6.28 and nothing between. It
settles within a second of driving, shows the verdict in the Tune and Data
tabs, and **stays silent until it is sure**. Override it manually if you
disagree. The Data tab shows surface speed against ground speed per wheel,
which is where to check it.

## 4. Calibrate the thresholds that cannot be guessed

Road texture and lockup each have a *Calibrate from driving* flow that watches
about fifteen seconds of real driving and sets its range from the distribution
— and tells you, while it runs, what the lap is still missing, because
measuring impacts over a lap with no kerbs produces a confident number from
evidence that never contained the thing. Impacts, screech and the engine's rev
band have the same flow.

The balance voices (Push and Slide) learn what *neutral* cornering looks like
for the current car before they will speak, and they relearn it per car —
carrying one car's reference into another would report a permanent push or
slide in whichever of the two is less eager to rotate.

## 5. Save it, and bind it to the car

*Tune → Profiles* shows which profile is loaded and whether it has been edited
since. `Update "…"` overwrites what is loaded; `Save as new…` makes another,
and relabels itself `Overwrite` if the name you type already exists. Binding a
profile to the car the game reports means selecting that car reloads its
tuning — except when there are unsaved changes, which are never discarded for
a switch; you get offered it instead.

Profiles live on the server (Settings shows the sync state), so they follow
you to a new phone. *Tune → Profiles → Share or import…* copies every profile
and car binding out as text, and takes someone else's back in — importing only
ever adds: a name that clashes with one of yours arrives renamed, so pasting a
stranger's tuning can never cost you your own.

## Gotchas

- **The screen must stay awake.** Over plain `http://` there is no secure
  context, so the Screen Wake Lock API is unavailable and the page falls back
  to looping a muted video. If the Play tab warns that no wake lock is held,
  set the phone's auto-lock to Never. Serving over HTTPS would restore the
  real API.
- **The phone will not charge while the DAC is plugged in** without a
  splitter.
- **Recovery is the server's job.** Sources supervise their own connections —
  console sleep, wake, and long menu idles all recover on their own; there is
  nothing to restart by hand.
- **A stalled connection buffers downstream.** The client watches whether
  packet time is advancing faster than the wall clock and holds one-shot
  effects while a backlog drains, so a WiFi hiccup never replays seconds-old
  thumps.
- **Some flags are unproven** (GT7: whether the rev-limit bit is the limiter
  or the shift light, whether TCS means intervening or merely enabled). Watch
  the Data tab before trusting them; both default to the safe reading, and the
  voice settings let you pick the other.
