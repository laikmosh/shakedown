"""Crypto tests for the GT7 source.

This module replaced a GPL dependency, so it must be provably equivalent: the
scheme is symmetric, which makes it testable without a console — encrypt a
known packet the way the console does, decrypt it the way we do, and the
fields must come back.

The one wrinkle is the seed window. The console patches the nonce seed into
the CIPHERTEXT at 0x40 — inside the packet's own `iv` field — so those four
bytes never survive the round trip. That is true of real traffic too, which is
why the parser skips the field; the tests assert around it rather than
pretending otherwise.
"""

from __future__ import annotations

import struct

from shakedown.sources.builtin.gt7.crypto import IV_MASKS, decrypt, encrypt
from shakedown.sources.builtin.gt7.packet import looks_decrypted, parse
from tests.test_packet import build

_SEED_WINDOW = slice(0x40, 0x44)


def test_round_trip_preserves_everything_but_the_seed_window():
    plain = build("C")
    back = decrypt(encrypt(plain, "C"), "C")
    assert back[: _SEED_WINDOW.start] == plain[: _SEED_WINDOW.start]
    assert back[_SEED_WINDOW.stop :] == plain[_SEED_WINDOW.stop :]


def test_decrypted_packets_parse_with_their_fields_intact():
    for kind in ("A", "B", "~", "C"):
        fields = parse(decrypt(encrypt(build(kind), kind), kind))
        assert fields is not None, f"round trip failed for {kind}"
        assert fields["kind"] == kind
        assert fields["rpm"] == 6200.0
        assert fields["car_code"] == 4321


def test_the_seed_travels_in_the_ciphertext():
    """Decryption must depend on nothing that has to be decrypted first."""
    seed = 0x12345678
    data = encrypt(build("C"), "C", seed=seed)
    assert struct.unpack_from("<I", data, 0x40)[0] == seed


def test_wrong_mask_produces_noise_not_plausible_data():
    """A 'C' request answered by an old console arrives A-encrypted. Decrypting
    it with C's mask must fail the magic check — this is the mechanism the
    format negotiation's step-down rests on."""
    a_packet = encrypt(build("A"), "A")
    garbled = decrypt(a_packet, "C")
    assert not looks_decrypted(garbled)
    assert parse(garbled) is None
    # And with the right mask, the very same bytes are fine.
    assert parse(decrypt(a_packet, "A"))["kind"] == "A"


def test_packet_c_shares_bs_iv_mask():
    """The single piece of luck in the format: no new crypto was needed for C,
    and a cipher set up for B decrypts it."""
    assert IV_MASKS["C"] == IV_MASKS["B"]
    assert IV_MASKS["A"] != IV_MASKS["B"]
    c_packet = encrypt(build("C"), "B")
    assert parse(decrypt(c_packet, "C"))["kind"] == "C"


def test_short_datagrams_do_not_crash():
    assert decrypt(b"", "A") == b""
    assert decrypt(b"\x00" * 0x40, "A") == b""


if __name__ == "__main__":
    passed = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            passed += 1
            print(f"ok - {name}")
    print(f"\n{passed} passed")
