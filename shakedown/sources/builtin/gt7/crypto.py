"""Salsa20 decryption of GT7 telemetry datagrams.

The scheme, established by the sim-telemetry community and verified against
several independent implementations: every datagram is Salsa20-encrypted with a
fixed key, and carries its own nonce material in plain sight —

    key    the first 32 bytes of "Simulator Interface Packet GT7 ver 0.0"
    seed   the little-endian uint32 at byte 0x40 of the CIPHERTEXT
    nonce  pack("<II", seed ^ mask, seed)

where `mask` depends on which packet format the heartbeat asked for. The seed
sits at 0x40 because that offset is inside the packet's own `iv` field; the
console patches it into the ciphertext after encrypting, which is why it is
readable before any decryption happens and why, after decryption, that field
holds garbage (the keystream XORed over the seed) — the parser skips it.

Packet C reuses B's mask. That is the one piece of luck in the whole format:
a cipher set up for B decrypts C, so supporting the richest format needed no
new crypto when it shipped.

Wrong-mask decryption is not detected here — it simply produces noise. The
caller checks the magic header (`packet.looks_decrypted`), which is the honest
test: a packet that decrypts to garbage is how a console announces it answered
in a different format than the one asked for.

This module is the whole reason the project carries pycryptodome and nothing
heavier: the community client library this replaced (gt-telem) is GPL-3.0,
which an MIT project cannot depend on — and its decryption was the only part
still in use.
"""

from __future__ import annotations

import struct

from Crypto.Cipher import Salsa20

_KEY = b"Simulator Interface Packet GT7 ver 0.0"[:32]

#: Per-format nonce masks, keyed by heartbeat character. C shares B's.
IV_MASKS = {"A": 0xDEADBEAF, "B": 0xDEADBEEF, "~": 0x55FABB4F, "C": 0xDEADBEEF}

#: Where the nonce seed sits in the ciphertext.
_SEED_OFFSET = 0x40


def decrypt(data: bytes, kind: str) -> bytes:
    """Decrypt one datagram as packet format `kind`. Garbage in, garbage out —
    validity is the caller's check, against the magic header."""
    if len(data) < _SEED_OFFSET + 4:
        return b""
    (seed,) = struct.unpack_from("<I", data, _SEED_OFFSET)
    nonce = struct.pack("<II", seed ^ IV_MASKS[kind], seed)
    return Salsa20.new(key=_KEY, nonce=nonce).decrypt(data)


def encrypt(message: bytes, kind: str, seed: int = 0xDEADCAFE) -> bytes:
    """The inverse, for tests and the simulator only — a real console does the
    encrypting in production. Encrypts `message` and patches the seed into the
    ciphertext at 0x40, exactly as the console does."""
    nonce = struct.pack("<II", seed ^ IV_MASKS[kind], seed)
    data = bytearray(Salsa20.new(key=_KEY, nonce=nonce).encrypt(message))
    struct.pack_into("<I", data, _SEED_OFFSET, seed)
    return bytes(data)
