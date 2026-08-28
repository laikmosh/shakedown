"""GT7's telemetry packet, all four formats of it.

Since GT7 update 1.42 the console will send one of four packet layouts, chosen by
the single character in the heartbeat. They nest, each extending the one before:

    'A'  296 bytes   what every GT7 tool has always read
    'B'  316 bytes   + steering angle, steering rate, and 3-axis body acceleration
    '~'  344 bytes   + filtered pedals, per-wheel torque vectors, energy recovery
    'C'  368 bytes   + per-wheel SURFACE TYPE, front wheel angles, car class

`C` is a superset of all of them, so there is no trade to make: ask for `C` and
you get everything. That is worth stating because the community documentation
reads ambiguously on the point — it is settled here by the declaration itself,
`struct PacketC : public PacketTilda`, and by the sizes lining up exactly.

The table below is a transcription of the C structs and should be read against
them. `_SIZES` is the check that it is right: a field added in the wrong place
changes a total, and nothing else here would notice. (An earlier community
parser read the '~' fields without first consuming B's five floats, putting
every one of them 20 bytes out of place — which is why this is transcribed from
the structs rather than from another parser.)

Decryption lives in `crypto.py`; by the time bytes reach `parse` they are
plaintext, and `looks_decrypted` is how the caller tells plaintext from a
wrong-mask decrypt.
"""

from __future__ import annotations

import struct
from typing import Any

# One entry per field of PacketA, in declaration order. Little-endian and
# unaligned ('<'), which is what the console sends and what makes the sizes below
# come out exact — native alignment would silently pad this to a different shape.
_PACKET_A = (
    "<"
    "i"       # magic — the 4-byte header, "0S7G" for GT7
    "3f"      # position x/y/z, metres
    "3f"      # world velocity x/y/z
    "3f"      # rotation pitch/yaw/roll, -1..1
    "f"       # orientation relative to north
    "3f"      # angular velocity x/y/z, rad/s
    "f"       # body height
    "f"       # engine rpm
    "4s"      # iv — the Salsa20 seed, already consumed by the time we get here
    "f"       # fuel level, litres
    "f"       # fuel capacity
    "f"       # speed, m/s
    "f"       # boost, offset by +1 (1.0 == atmospheric)
    "f"       # oil pressure
    "f"       # water temp
    "f"       # oil temp
    "4f"      # tyre temperature FL FR RL RR
    "i"       # packet id
    "h"       # lap count
    "h"       # total laps
    "i"       # best lap time, ms
    "i"       # last lap time, ms
    "i"       # time of day, ms
    "h"       # race start position
    "h"       # cars before the start
    "h"       # min alert rpm — where the shift light comes on
    "h"       # max alert rpm — the rev limit
    "h"       # calculated top speed
    "h"       # flags bitfield
    "B"       # gears — low nibble current, high nibble suggested
    "B"       # throttle 0..255
    "B"       # brake 0..255
    "B"       # padding
    "3f"      # road plane x/y/z
    "f"       # road plane distance
    "4f"      # wheel rps
    "4f"      # tyre radius
    "4f"      # suspension height
    "8f"      # unknown
    "f"       # clutch
    "f"       # clutch engagement
    "f"       # rpm from clutch to gearbox
    "f"       # transmission top speed
    "8f"      # gear ratios
    "i"       # car code
)
_PACKET_B = "5f"        # wheel rotation, steering rate, sway, heave, surge
_PACKET_TILDE = "4B4fff"  # filtered pedals + 2 unknown, torque vectors, recovery, unknown
_PACKET_C = "4si2ff4s"  # surface type, current lap ms, wheel angles, wheelbase, class

_LAYOUTS = {
    "A": _PACKET_A,
    "B": _PACKET_A + _PACKET_B,
    "~": _PACKET_A + _PACKET_B + _PACKET_TILDE,
    "C": _PACKET_A + _PACKET_B + _PACKET_TILDE + _PACKET_C,
}

#: Length in bytes of each layout, which is also how a received packet is
#: identified — the console answers a heartbeat it does not understand by
#: sending an older format rather than by saying so.
_SIZES = {struct.calcsize(fmt): kind for kind, fmt in _LAYOUTS.items()}

#: The magic header of a correctly decrypted GT7 packet.
_MAGIC = (b"0S7G", b"G6S0")

# Flag bits. Only the ones an effect is driven by are named.
_FLAG_ON_TRACK = 1 << 0
_FLAG_PAUSED = 1 << 1
_FLAG_LOADING = 1 << 2
_FLAG_TURBO = 1 << 4
_FLAG_REV_LIMIT = 1 << 5
_FLAG_ASM = 1 << 10
_FLAG_TCS = 1 << 11

# GT7 packs the gear into four bits: 0 is reverse, 15 means "no gear selected".
_GEAR_REVERSE_RAW = 0
_GEAR_NEUTRAL_RAW = 15

#: Surface characters GT7 reports per wheel, from the community's decoding.
SURFACES = {
    "T": "tarmac",
    "C": "kerb",
    "D": "dirt",
    "G": "grass",
    "S": "sand",
    "s": "snow",
}


def packet_kind(message: bytes) -> str | None:
    """Which layout `message` is, by length. None if it is not one of them."""
    return _SIZES.get(len(message))


def looks_decrypted(message: bytes) -> bool:
    """Whether decryption produced a GT7 packet rather than noise.

    The magic header is the check. A packet decrypted with the wrong IV mask —
    which is what happens when the console answers a 'C' heartbeat with an 'A'
    packet — fails here rather than producing plausible-looking garbage.
    """
    return len(message) >= 4 and message[:4] in _MAGIC


def gear(raw: int) -> int:
    if raw == _GEAR_REVERSE_RAW:
        return -1
    if raw == _GEAR_NEUTRAL_RAW:
        return 0
    return raw


def parse(message: bytes) -> dict | None:
    """Decode one decrypted packet into plain fields.

    Returns None for anything that is not a recognised, correctly decrypted GT7
    packet. Callers treat that as "wrong packet type" rather than as an error:
    it is how a console that does not support the requested layout announces
    itself.
    """
    kind = packet_kind(message)
    if kind is None or not looks_decrypted(message):
        return None

    v = struct.unpack(_LAYOUTS[kind], message)

    # Indices into the unpacked tuple. Written as a running cursor rather than as
    # literals so that inserting a field cannot silently renumber the rest.
    i = 1  # 0 is the magic header
    pos, i = v[i : i + 3], i + 3
    world_vel, i = v[i : i + 3], i + 3
    rotation, i = v[i : i + 3], i + 3
    orientation, i = v[i], i + 1
    ang_vel, i = v[i : i + 3], i + 3
    body_height, i = v[i], i + 1
    rpm, i = v[i], i + 1
    i += 1  # iv
    fuel_level, i = v[i], i + 1
    fuel_capacity, i = v[i], i + 1
    speed, i = v[i], i + 1
    boost, i = v[i], i + 1
    i += 3  # oil pressure, water temp, oil temp
    tyre_temp, i = v[i : i + 4], i + 4
    packet_id, i = v[i], i + 1
    i += 2  # lap count, total laps
    i += 3  # best, last, time of day
    i += 2  # race start position, cars before start
    rpm_min, i = v[i], i + 1
    rpm_max, i = v[i], i + 1
    i += 1  # calculated top speed
    flags, i = v[i] & 0xFFFF, i + 1
    gears, i = v[i], i + 1
    throttle, i = v[i], i + 1
    brake, i = v[i], i + 1
    i += 1  # padding
    i += 3  # road plane
    i += 1  # road plane distance
    wheel_rps, i = v[i : i + 4], i + 4
    tire_radius, i = v[i : i + 4], i + 4
    susp, i = v[i : i + 4], i + 4
    i += 8  # unknown
    i += 4  # clutch, engagement, gearbox rpm, transmission top speed
    i += 8  # gear ratios
    car_code, i = v[i], i + 1

    out = {
        "kind": kind,
        "on_track": bool(flags & _FLAG_ON_TRACK),
        "paused": bool(flags & _FLAG_PAUSED),
        "loading": bool(flags & _FLAG_LOADING),
        "turbo": bool(flags & _FLAG_TURBO),
        "rev_limit": bool(flags & _FLAG_REV_LIMIT),
        "asm": bool(flags & _FLAG_ASM),
        "tcs": bool(flags & _FLAG_TCS),
        "rpm": rpm,
        "rpm_min": float(rpm_min),
        "rpm_max": float(rpm_max),
        "gear": gear(gears & 0x0F),
        "speed": speed,
        "throttle": throttle,
        "brake": brake,
        "boost": boost,
        "car_code": car_code,
        "packet_id": packet_id,
        # Yaw lives in here, but which of the three axes it is has not been
        # established, so all three are shipped and the client picks. The Data
        # tab shows them side by side with the steering angle, which settles it
        # in one corner.
        "ang_vel": list(ang_vel),
        "susp": list(susp),
        "wheel_rps": list(wheel_rps),
        "tire_radius": list(tire_radius),
        "tyre_temp": list(tyre_temp),
        "position": list(pos),
        "world_velocity": list(world_vel),
        "rotation": list(rotation),
        "orientation": orientation,
        "body_height": body_height,
        "fuel_level": fuel_level,
        "fuel_capacity": fuel_capacity,
    }

    if kind == "A":
        return out

    steer, i = v[i], i + 1
    steer_rate, i = v[i], i + 1
    sway, i = v[i], i + 1
    heave, i = v[i], i + 1
    surge, i = v[i], i + 1
    out.update(
        {
            # Radians. The one field that makes understeer and oversteer
            # measurable rather than invented.
            "steer": steer,
            "steer_rate": steer_rate,
            # Body acceleration, m/s^2. `surge` is longitudinal, and it replaces
            # differentiating road speed — which was the only way to get it out
            # of packet A.
            "sway": sway,
            "heave": heave,
            "surge": surge,
        }
    )
    if kind == "B":
        return out

    throttle_filtered, i = v[i], i + 1
    brake_filtered, i = v[i], i + 1
    i += 2  # two unknown bytes
    torque, i = v[i : i + 4], i + 4
    energy_recovery, i = v[i], i + 1
    i += 1  # unknown float
    out.update(
        {
            "throttle_filtered": throttle_filtered,
            "brake_filtered": brake_filtered,
            # Positive is driving force, negative is braking or regenerating.
            "torque": list(torque),
            "energy_recovery": energy_recovery,
        }
    )
    if kind == "~":
        return out

    surface, i = v[i], i + 1
    current_lap_ms, i = v[i], i + 1
    wheel_angle, i = v[i : i + 2], i + 2
    wheel_base, i = v[i], i + 1
    car_class, i = v[i], i + 1
    out.update(
        {
            # Four characters, one per wheel, FL FR RL RR. The game saying what
            # each tyre is standing on — no longer inferred from suspension.
            "surface": surface.decode("ascii", "replace"),
            "current_lap_ms": current_lap_ms,
            # Radians, front left and right. More direct than steering rotation.
            "wheel_angle": list(wheel_angle),
            "wheel_base": wheel_base,
            "car_class": car_class.split(b"\0")[0].decode("ascii", "replace"),
        }
    )
    return out


_PEDAL_FULL = 255.0
# Used only when the car reports no rev-limit alert (menus, some demo cars), so
# the client's rpm/rpm_max ratio never divides by zero.
_RPM_MAX_FALLBACK = 8000.0


def map_telemetry(p: dict[str, Any]) -> dict[str, Any]:
    """Project a parsed GT7 packet onto the wire protocol (docs/PROTOCOL.md).

    Per-wheel values are already in the [FL, FR, RL, RR] order the client
    expects. Values are rounded to keep the payload small; suspension keeps
    0.01mm resolution because the impact detector works on millimetre deltas.

    The flags, `car` and `surface` are raw readings, not decisions. Whether a TCS
    bit means "intervening" or merely "switched on" is the client's problem to
    judge, and it is judged against the Data tab rather than guessed at here —
    the server still ships telemetry, never effect parameters.

    Fields from the extended layouts are included only when the packet actually
    carried them. A voice that needs one stays silent on a console that does not
    send it, which is the honest failure: zeros would read as a car that never
    steers and never accelerates.
    """
    rpm_max = float(p.get("rpm_max") or 0) or _RPM_MAX_FALLBACK
    # Where GT7 starts the shift light. It is the only clue the stream gives about
    # which part of the rev range a car is actually driven in — a Super Formula
    # reports 9000-11000 and lives there, so mapping effects from zero spends the
    # whole curve on revs that never happen. The client uses it to fit the band.
    rpm_min = float(p.get("rpm_min") or 0)

    out = {
        # `kind` tells the client which voices are even possible. Without it a
        # silent understeer voice is indistinguishable from a broken one.
        "pkt": p["kind"],
        "on_track": bool(p["on_track"]) and not bool(p["loading"]),
        "paused": bool(p["paused"]),
        "rpm": round(float(p["rpm"]), 1),
        "rpm_max": rpm_max,
        "rpm_min": rpm_min,
        "gear": p["gear"],
        "speed": round(float(p["speed"]), 3),
        "throttle": round(p["throttle"] / _PEDAL_FULL, 3),
        "brake": round(p["brake"] / _PEDAL_FULL, 3),
        "susp": [round(v, 5) for v in p["susp"]],
        "wheel_rps": [round(v, 3) for v in p["wheel_rps"]],
        "tire_radius": [round(v, 4) for v in p["tire_radius"]],
        # Yaw rate lives in here. Which axis it is has not been established, so
        # all three are shipped and the client picks — the Data tab shows them
        # against the steering angle, which settles it in one corner.
        "angvel": [round(v, 4) for v in p["ang_vel"]],
        # GT7's own vehicle id. The client binds a tuning profile to it, so
        # swapping cars in the menu reloads the tuning that car was set up with.
        "car": int(p["car_code"] or 0),
        # Flags bitfield. GT7 still has no ABS flag, so that effect stays unbuilt
        # rather than faked.
        "on_limiter": bool(p["rev_limit"]),
        "tcs": bool(p["tcs"]),
        "asm": bool(p["asm"]),
        "turbo": bool(p["turbo"]),
        # Units are undocumented and differ by reading (absolute bar vs. bar over
        # atmospheric). Shipped raw for exactly that reason: the client triggers
        # on a change in it, which is unit-agnostic, and the Data tab shows the
        # number so a threshold can be set from what this car actually reports.
        "boost": round(float(p["boost"]), 3),
    }

    # -- packet B and up: steering, and acceleration that is measured rather
    # than differentiated out of road speed.
    if "steer" in p:
        out["steer"] = round(p["steer"], 4)
        out["steer_rate"] = round(p["steer_rate"], 4)
        out["sway"] = round(p["sway"], 3)
        out["heave"] = round(p["heave"], 3)
        out["surge"] = round(p["surge"], 3)

    # -- packet ~ and up: where the drive is actually going, per wheel.
    if "torque" in p:
        out["torque"] = [round(v, 3) for v in p["torque"]]
        out["recovery"] = round(p["energy_recovery"], 3)

    # -- packet C: what each tyre is standing on, said by the game rather than
    # inferred from suspension movement.
    if "surface" in p:
        out["surface"] = p["surface"]
        out["wheel_angle"] = [round(v, 4) for v in p["wheel_angle"]]
        out["wheel_base"] = round(p["wheel_base"], 3)
        out["car_class"] = p["car_class"]

    return out
