"""Wire-protocol tests.

`map_telemetry` is the seam between the packet parser and everything the client
does, and it is the one place a change can silently remove a field that four
effects depend on. docs/PROTOCOL.md documents this surface; these tests pin it.

The extended fields are the interesting case. They exist only in the newer
packet formats, and a console that cannot send them must produce a wire packet
that OMITS them rather than one full of zeros — a zero steering angle and a zero
yaw rate describe a car going straight, which is a lie the client would act on.
"""

from __future__ import annotations

import json

from shakedown.sources.builtin.gt7.packet import map_telemetry, parse
from tests.test_packet import build


def wire(kind: str = "C", **over) -> dict:
    return map_telemetry(parse(build(kind, **over)))


def test_carries_every_field_the_client_maps_an_effect_from():
    packet = wire("C")
    for field in (
        "pkt", "on_track", "paused", "rpm", "rpm_max", "rpm_min", "gear", "speed",
        "throttle", "brake", "susp", "wheel_rps", "tire_radius", "angvel",
        "car", "on_limiter", "tcs", "asm", "turbo", "boost",
        "steer", "steer_rate", "sway", "heave", "surge",
        "torque", "recovery",
        "surface", "wheel_angle", "wheel_base", "car_class",
    ):
        assert field in packet, f"{field} missing from the wire protocol"


def test_pedals_and_gear_are_normalised():
    packet = wire("C", throttle=255, brake=128, gears=0x54)
    assert packet["throttle"] == 1.0
    assert abs(packet["brake"] - 0.502) < 0.001
    assert packet["gear"] == 4
    # GT7 packs reverse as 0 and "no gear" as 15.
    assert wire("C", gears=0x00)["gear"] == -1
    assert wire("C", gears=0x0F)["gear"] == 0


def test_flags_are_passed_through_raw():
    """The client decides what a flag means; this only reports it.

    Whether the rev-limit bit is the limiter or the shift light, and whether the
    TCS bit means intervening or merely switched on, are both unsettled. Deciding
    here would bake a guess into the one place where changing it costs a redeploy.
    """
    packet = wire("C", flags=(1 << 0) | (1 << 5) | (1 << 11))
    assert packet["on_limiter"] is True
    assert packet["tcs"] is True
    assert packet["asm"] is False
    # Loading counts as off-track: effects must be silent on a loading screen.
    assert wire("C", flags=(1 << 0) | (1 << 2))["on_track"] is False


def test_boost_is_not_rescaled():
    """Its units are undocumented, so any conversion here would be invented.

    The client triggers on a rise above the car's own off-throttle floor, which
    works whatever the scale — but only if this ships the number unaltered.
    """
    assert wire("C", boost=1.85)["boost"] == 1.85
    assert wire("C", boost=0.0)["boost"] == 0.0


def test_an_older_console_omits_the_extended_fields_rather_than_faking_them():
    """Packet A is what a console on a pre-1.42 GT7 sends.

    Every original effect has to keep working, and every new one has to be able
    to tell "not available" from "zero" — the client leaves those voices silent,
    which it can only do if the field is genuinely absent.
    """
    a = wire("A")
    assert a["pkt"] == "A"
    for field in ("steer", "sway", "surge", "torque", "surface", "wheel_angle"):
        assert field not in a, f"{field} must not be invented for packet A"
    # ...while everything the original four voices need is still there.
    for field in ("rpm", "gear", "speed", "susp", "wheel_rps", "tire_radius", "boost"):
        assert field in a


def test_each_format_adds_its_own_fields_and_keeps_the_earlier_ones():
    b = wire("B")
    assert b["pkt"] == "B"
    assert "steer" in b and "surge" in b
    assert "torque" not in b and "surface" not in b

    tilde = wire("~")
    assert "steer" in tilde, "the tilde layout still carries B's fields"
    assert "torque" in tilde
    assert "surface" not in tilde

    c = wire("C")
    assert "steer" in c and "torque" in c and "surface" in c


def test_the_extended_readings_survive_the_mapping():
    packet = wire("C", steer=0.35, sway=2.5, surge=-4.5, surface=b"TCDG",
                  wheel_base=2.65, car_class=b"Gr3\0", ang_vel=[0.11, 0.22, 0.33])
    assert round(packet["steer"], 2) == 0.35
    assert round(packet["sway"], 1) == 2.5
    assert round(packet["surge"], 1) == -4.5
    assert packet["surface"] == "TCDG"
    assert round(packet["wheel_base"], 2) == 2.65
    assert packet["car_class"] == "Gr3"
    # All three axes are shipped because which one is yaw is not established.
    assert [round(v, 2) for v in packet["angvel"]] == [0.11, 0.22, 0.33]


def test_rev_limit_falls_back_so_the_client_never_divides_by_zero():
    assert wire("C", rpm_max=0)["rpm_max"] == 8000.0


def test_payload_stays_small_enough_for_60hz():
    size = len(json.dumps(wire("C"), separators=(",", ":")).encode())
    # 60Hz to one client is ~30 kB/s at this size. The budget is not tight; this
    # exists so adding a field is a decision rather than a drift.
    assert size < 700, f"wire payload grew to {size} bytes"


if __name__ == "__main__":
    passed = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            passed += 1
            print(f"ok - {name}")
    print(f"\n{passed} passed")
