# The wire protocol

What a telemetry source publishes, and what the phone synthesizes from. This is
the seam the whole project is organized around: everything on one side is a
game, everything on the other is a shaker, and a plugin's entire job is to
produce these frames.

Frames are flat JSON objects, published via `context.publish(fields)` at
whatever rate the game provides — 60Hz is the reference; anything from ~20Hz up
feels fine, and the client's detectors work on consecutive-frame deltas rather
than assuming a rate. The hub stamps each frame with `seq` (monotonic) and `t`
(wall clock, seconds) on the way out; do not set those yourself.

## The three rules

1. **Every frame carries complete current state.** There are no event
   messages. The client finds transitions (a gear change, a kerb strike) by
   comparing consecutive frames, so a dropped packet costs one frame of
   detection delay instead of a silently missed thump.

2. **Omit what the game does not measure — never send zeros for it.** A
   missing `steer` leaves the balance voices silent, which reads as "not
   supported". A zeroed `steer` describes a car driving straight, which the
   client will act on. This is the difference between honest absence and a
   lie, and the test suite enforces it for the GT7 source.

3. **Raw readings, not decisions.** Ship what the game says (`tcs`, `boost`,
   `surface`) and let the client judge what it means. The client has a Data
   tab where a person can watch a flag against reality and configure the
   interpretation; a source that pre-decides bakes a guess into the place
   where changing it costs a redeploy.

## Required fields

The core every source must send. Per-wheel arrays are `[FL, FR, RL, RR]`.

| Field | Type | Meaning |
| --- | --- | --- |
| `on_track` | bool | driving, as opposed to menus / loading / replays-you-don't-want-felt |
| `paused` | bool | game paused — the client gates all audio on this |
| `rpm` | number | engine speed, rpm |
| `rpm_max` | number | the rev limit, rpm. Never 0 — fall back to something sane (GT7 uses 8000) so the client's `rpm/rpm_max` never divides by zero |
| `rpm_min` | number | where the shift-light band starts, rpm; 0 if the game has no such concept |
| `gear` | int | current gear; 0 neutral, -1 reverse |
| `speed` | number | road speed, m/s |
| `throttle` | number | 0..1 |
| `brake` | number | 0..1 |
| `susp` | number[4] | suspension height per wheel, metres. The impact and road-texture voices work on frame-to-frame deltas of this, at millimetre scale — keep ~0.01 mm resolution |
| `wheel_rps` | number[4] | wheel rotation speed per wheel (rad/s or rev/s — the client auto-calibrates the unit from cruising data) |
| `tire_radius` | number[4] | tyre radius per wheel, metres |
| `car` | int | the game's own vehicle id; profiles bind to it so selecting a car reloads its tuning. 0 if unknown |

## Optional fields

Each block enables voices. Send a block only when the game genuinely measures
it (rule 2).

**Flags** — `on_limiter`, `tcs`, `asm`, `turbo` (all bool). Drive the Limiter
and Assist voices and the Turbo voice's arming.

**Boost** — `boost` (number, any unit, any offset). The Turbo voice triggers
on a *drop* against the car's own off-throttle floor, so no unit conversion is
needed or wanted.

**Body and steering** — `steer` (rad), `steer_rate` (rad/s), `sway`, `heave`,
`surge` (m/s², lateral / vertical / longitudinal). `steer` plus `angvel` is
what makes Push and Slide measurable; `surge` replaces differentiating road
speed for the Brake voice.

**Angular velocity** — `angvel` (number[3], rad/s). Ship all three axes; which
one is yaw differs by game and the client works it out against the steering
during calibration.

**Drivetrain** — `torque` (number[4], per-wheel drive/brake torque),
`recovery` (energy recovery). Shown in the Data tab; reserved for future
voices.

**Surface** — `surface` (string, four characters, one per wheel FL FR RL RR:
`T` tarmac, `C` kerb, `D` dirt, `G` grass, `S` sand, `s` snow), `wheel_angle`
(number[2], front wheel angles, rad), `wheel_base` (m), `car_class` (string).
`surface` weights the Road voice and makes kerbs a fact rather than an
inference.

**Format tag** — `pkt` (string). A source-specific capability label shown in
the Data tab (GT7 sends its packet letter, A/B/~/C). Cosmetic: the client
judges capability by field presence, not by this tag.

## Size

Keep a frame under ~700 bytes serialized. 60Hz to one client is ~30 kB/s at
that size; the budget is not tight, but it exists so adding a field is a
decision rather than a drift — see `tests/test_wire.py`.

## Reference

`shakedown/sources/builtin/gt7/packet.py` (`map_telemetry`) is the canonical
producer of this protocol; `shakedown/sources/builtin/sim/source.py` is a
minimal complete example, and `client/src/lib/session.svelte.js` is the
consumer, one function per frame.
