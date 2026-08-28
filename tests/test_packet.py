"""Packet-layout tests for the GT7 source.

A byte offset that is wrong by four does not raise: it reads the neighbouring
field and produces a plausible number. Suspension becomes tyre radius, a flag
becomes a gear, and the rig simply feels wrong in a way no stack trace explains.
So every field here is round-tripped — a packet is built to the layout, parsed,
and each value has to come back as the distinct number it went in as.

The values are chosen to be individually identifiable. Nothing is 0 or 1, and
no two fields share a value, so a read that is off by one slot lands on
something recognisably not its own.
"""

from __future__ import annotations

import struct

from shakedown.sources.builtin.gt7.packet import (
    _LAYOUTS,
    _SIZES,
    gear,
    packet_kind,
    parse,
)


def build(kind: str = "C", **over) -> bytes:
    """Assemble a packet of `kind` to the documented layout."""
    flags = over.get("flags", 0b0000_1000_0011_0001)
    values: list = [
        int.from_bytes(b"0S7G", "little"),      # magic
        *over.get("position", [10.0, 11.0, 12.0]),
        *[20.0, 21.0, 22.0],                     # world velocity
        *[0.30, 0.31, 0.32],                     # rotation
        0.4,                                     # orientation
        *over.get("ang_vel", [0.51, 0.52, 0.53]),
        0.6,                                     # body height
        over.get("rpm", 6200.0),
        b"\x01\x02\x03\x04",                     # iv
        44.0,                                    # fuel level
        55.0,                                    # fuel capacity
        over.get("speed", 52.5),
        over.get("boost", 1.85),
        6.0, 7.0, 8.0,                           # oil pressure, water, oil temp
        *[91.0, 92.0, 93.0, 94.0],               # tyre temp
        over.get("packet_id", 777),
        3, 10,                                   # lap count, total laps
        111, 222, 333,                           # best, last, time of day
        4, 16,                                   # race start pos, cars at start
        over.get("rpm_min", 7000),
        over.get("rpm_max", 8000),
        310,                                     # calculated top speed
        flags,
        over.get("gears", 0x54),                 # current 4, suggested 5
        over.get("throttle", 200),
        over.get("brake", 100),
        0,                                       # padding
        *[0.71, 0.72, 0.73],                     # road plane
        0.74,                                    # road plane distance
        *over.get("wheel_rps", [168.1, 168.2, 169.3, 169.4]),
        *over.get("tire_radius", [0.3125, 0.3126, 0.3187, 0.3188]),
        *over.get("susp", [0.0801, 0.0802, 0.0853, 0.0854]),
        *[1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8],   # unknown
        0.91, 0.92, 6100.0, 320.0,               # clutch, engagement, rpm, top speed
        *[3.1, 2.2, 1.7, 1.3, 1.0, 0.8, 0.7, 0.6],   # gear ratios
        over.get("car_code", 4321),
    ]
    if kind != "A":
        values += [
            over.get("steer", 0.35),
            over.get("steer_rate", 1.75),
            over.get("sway", 2.5),
            over.get("heave", 3.5),
            over.get("surge", -4.5),
        ]
    if kind in ("~", "C"):
        values += [
            over.get("throttle_filtered", 199),
            over.get("brake_filtered", 99),
            0, 0,                                # two unknown bytes
            *over.get("torque", [5.1, 5.2, -5.3, -5.4]),
            over.get("energy_recovery", 6.25),
            0.0,                                 # unknown float
        ]
    if kind == "C":
        values += [
            over.get("surface", b"TCDG"),
            over.get("current_lap_ms", 91234),
            *over.get("wheel_angle", [0.21, 0.22]),
            over.get("wheel_base", 2.65),
            over.get("car_class", b"Gr3\0"),
        ]
    return struct.pack(_LAYOUTS[kind], *values)


def test_every_layout_is_the_documented_size():
    assert _SIZES == {296: "A", 316: "B", 344: "~", 368: "C"}
    for kind, size in (("A", 296), ("B", 316), ("~", 344), ("C", 368)):
        assert len(build(kind)) == size
        assert packet_kind(build(kind)) == kind


def test_packet_c_is_a_superset_of_every_other_layout():
    """`struct PacketC : public PacketTilda` — so asking for C costs nothing.

    If C were a sibling of ~ rather than its child, surface type and torque
    vectors could not both be had, and the choice between them would be a real
    design decision. It is not one; this pins that down.
    """
    a = parse(build("A"))
    c = parse(build("C"))
    for key, value in a.items():
        if key == "kind":
            continue
        assert c[key] == value, f"{key} shifted between layouts: {value} vs {c[key]}"
    for key in ("steer", "sway", "surge", "torque", "surface", "wheel_angle"):
        assert key in c


def test_base_fields_round_trip():
    p = parse(build("C"))
    assert p["kind"] == "C"
    assert p["rpm"] == 6200.0
    assert p["rpm_min"] == 7000.0
    assert p["rpm_max"] == 8000.0
    assert p["speed"] == 52.5
    assert p["throttle"] == 200
    assert p["brake"] == 100
    assert p["car_code"] == 4321
    assert p["packet_id"] == 777
    # Rounded: these are float32 on the wire, so only values with an exact
    # binary fraction (52.5, 6.25) survive a literal comparison.
    assert round(p["boost"], 2) == 1.85
    # The per-wheel arrays are the ones an offset error scrambles most quietly.
    assert [round(v, 4) for v in p["susp"]] == [0.0801, 0.0802, 0.0853, 0.0854]
    assert [round(v, 4) for v in p["tire_radius"]] == [0.3125, 0.3126, 0.3187, 0.3188]
    assert [round(v, 1) for v in p["wheel_rps"]] == [168.1, 168.2, 169.3, 169.4]
    assert [round(v, 2) for v in p["ang_vel"]] == [0.51, 0.52, 0.53]


def test_extended_fields_round_trip():
    p = parse(build("C"))
    assert round(p["steer"], 2) == 0.35
    assert round(p["steer_rate"], 2) == 1.75
    assert round(p["sway"], 1) == 2.5
    assert round(p["heave"], 1) == 3.5
    assert round(p["surge"], 1) == -4.5
    assert p["throttle_filtered"] == 199
    assert p["brake_filtered"] == 99
    assert [round(v, 1) for v in p["torque"]] == [5.1, 5.2, -5.3, -5.4]
    assert round(p["energy_recovery"], 2) == 6.25
    assert p["surface"] == "TCDG"
    assert p["current_lap_ms"] == 91234
    assert [round(v, 2) for v in p["wheel_angle"]] == [0.21, 0.22]
    assert round(p["wheel_base"], 2) == 2.65
    # Null-terminated in a fixed four bytes, so the terminator must be dropped.
    assert p["car_class"] == "Gr3"


def test_flags_decode_to_the_right_bits():
    p = parse(build("C", flags=0b0000_1000_0011_0001))
    assert p["on_track"] is True      # bit 0
    assert p["paused"] is False       # bit 1
    assert p["loading"] is False      # bit 2
    assert p["turbo"] is True         # bit 4
    assert p["rev_limit"] is True     # bit 5
    assert p["asm"] is False          # bit 10
    assert p["tcs"] is True           # bit 11

    clear = parse(build("C", flags=0))
    for key in ("on_track", "paused", "turbo", "rev_limit", "asm", "tcs"):
        assert clear[key] is False

    # Bit 15 set makes the signed int16 negative; it must not corrupt the rest.
    high = parse(build("C", flags=-32768 + 1))
    assert high["on_track"] is True


def test_gear_nibble_and_its_two_special_values():
    assert parse(build("C", gears=0x54))["gear"] == 4
    assert gear(0) == -1, "GT7 packs reverse as 0"
    assert gear(15) == 0, "and 'no gear selected' as 15"
    assert parse(build("C", gears=0x00))["gear"] == -1
    assert parse(build("C", gears=0x0F))["gear"] == 0


def test_garbage_and_wrong_lengths_are_refused_rather_than_guessed():
    assert parse(b"") is None
    assert parse(b"\x00" * 300) is None, "a length nothing uses"
    # Right length, wrong magic: this is what decrypting with the wrong IV mask
    # produces, and it must never be mistaken for telemetry.
    wrong = bytearray(build("C"))
    wrong[:4] = b"XXXX"
    assert parse(bytes(wrong)) is None


if __name__ == "__main__":
    passed = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            passed += 1
            print(f"ok - {name}")
    print(f"\n{passed} passed")
