"""Synthetic telemetry at 60Hz, so the whole client can be built and tuned
with no game in the loop.

This is not an effect: the client still derives everything it plays from the
telemetry it receives, exactly as it would from a console. The generator is
shaped to exercise every client code path — including the ones a lap of
ordinary cruising would never reach: it brakes every 20s (deceleration plus
front lockup), spends a second on the limiter every 13s, cuts traction every
16s, runs a turbo that spools with throttle and dumps when it shuts, weaves so
the balance voices have something to measure, and cycles tarmac → kerb → dirt.
It announces itself as packet C, so every extended voice believes its fields.
"""

from __future__ import annotations

import asyncio
import math
import time

from shakedown.sources.api import SourceContext

_PERIOD = 1.0 / 60.0
#: Metres. Only used to make the synthetic yaw plausible.
_WHEELBASE = 2.65


async def run(ctx: SourceContext) -> None:
    rpm, gear, speed = 1500.0, 1, 12.0
    radius = 0.32
    start = time.monotonic()
    next_tick = start
    ctx.mark_alive()
    ctx.log.info("synthetic telemetry running at 60Hz")

    while True:
        # Deadline scheduling, not `sleep(_PERIOD)`: asyncio.sleep overshoots by
        # ~1ms, which compounds into a ~57Hz stream. Targeting absolute deadlines
        # absorbs the overshoot so the simulator is an honest 60Hz stand-in.
        next_tick += _PERIOD
        now = time.monotonic()
        if next_tick <= now:
            next_tick = now  # fell behind; resync rather than burst to catch up
        else:
            await asyncio.sleep(next_tick - now)
        elapsed = time.monotonic() - start
        paused = (elapsed % 120.0) > 110.0
        # One braking event every 20s, lasting 2s. Long enough for the smoothed
        # deceleration to settle, which is what the brake voice triggers on.
        braking = not paused and 18.0 <= (elapsed % 20.0) < 20.0
        # A spell on the limiter, so the buzz can be felt without holding a gear.
        on_limiter = not paused and (elapsed % 13.0) < 1.0

        if not paused:
            if braking:
                speed = max(6.0, speed - 9.0 * _PERIOD)
                rpm = max(1200.0, rpm - 2600.0 * _PERIOD)
            else:
                rpm += 1500.0 * _PERIOD
                if rpm >= 7500.0:
                    rpm = 2200.0
                    gear = gear + 1 if gear < 6 else 1
                speed = 8.0 * gear + rpm / 900.0

        throttle = 0.0 if (paused or braking) else 0.85
        brake = 0.9 if braking else 0.0

        wobble = math.sin(elapsed * 11.0) * 0.0012
        strike = 0.004 if (elapsed % 7.0) < _PERIOD else 0.0
        susp = [
            0.080 + wobble + strike,
            0.079 + wobble,
            0.085 - wobble + strike,
            0.084 - wobble,
        ]

        # Wheel speeds carry the slip: the fronts lock under braking, the rears
        # spin up during the TCS window, so lockup and screech split apart.
        ground_rps = speed / (2 * math.pi * radius)
        tcs = not paused and not braking and 9.0 <= (elapsed % 16.0) < 10.5
        front_rps = ground_rps * (0.55 if braking else 1.0)
        rear_rps = ground_rps * (1.45 if tcs else 1.0)

        # A slow weave, so steering and yaw are never both zero — which is the
        # one state in which understeer and oversteer cannot be computed at all.
        steer = 0.45 * math.sin(elapsed * 0.5)
        # Yaw follows the steering, but lags it and then overshoots on a cycle of
        # its own, so the balance swings through understeer, neutral and
        # oversteer rather than sitting at one verdict.
        yaw_ref = steer * speed / _WHEELBASE
        balance = 0.65 + 0.5 * (1 + math.sin(elapsed * 0.31))
        yaw = yaw_ref * balance
        # Surface cycles so the road voice and the kerb detector both get
        # exercised: mostly tarmac, a spell on kerbs, a spell off track.
        phase = elapsed % 24.0
        if phase < 16.0:
            surface = "TTTT"
        elif phase < 20.0:
            surface = "CTCT"  # left-hand wheels riding a kerb
        else:
            surface = "DDDD"

        ctx.publish(
            {
                "on_track": True,
                "paused": paused,
                "rpm": round(rpm, 1),
                "rpm_max": 8000.0,
                "gear": gear,
                "speed": round(speed, 3),
                "throttle": throttle,
                "brake": brake,
                "susp": [round(v, 5) for v in susp],
                "wheel_rps": [round(front_rps, 3)] * 2 + [round(rear_rps, 3)] * 2,
                "tire_radius": [radius] * 4,
                "car": 1234,
                "on_limiter": on_limiter,
                "tcs": tcs,
                "asm": False,
                "turbo": True,
                # Spools with throttle and collapses when it shuts, which is the
                # transition the boost voice fires on.
                "boost": round(1.0 + 0.9 * throttle, 3),
                # Everything below here exists only in the extended packet
                # formats, so the simulator stands in for a console on GT7 1.42
                # or newer. `pkt` says which format the client should believe it
                # is receiving; without it every extended voice stays silent.
                "pkt": "C",
                "angvel": [0.0, round(yaw, 4), 0.0],
                "steer": round(steer, 4),
                "steer_rate": round(0.45 * 0.5 * math.cos(elapsed * 0.5), 4),
                "sway": round(yaw * speed, 3),
                "heave": round(math.sin(elapsed * 9.0) * 1.5, 3),
                # Longitudinal acceleration, measured rather than differentiated.
                "surge": round(-9.0 if braking else 2.0, 3),
                "torque": [0.0, 0.0, round(180.0 * throttle, 3), round(180.0 * throttle, 3)],
                "recovery": 0.0,
                "surface": surface,
                "wheel_angle": [round(steer * 0.28, 4), round(steer * 0.28, 4)],
                "wheel_base": _WHEELBASE,
                "car_class": "Gr3",
            }
        )
