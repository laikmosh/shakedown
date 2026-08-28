"""Gran Turismo 7 telemetry: heartbeat out, encrypted datagrams in.

The console's protocol is one-way and stateless in our favour: send a single
heartbeat character to udp/33739 of the console every ten seconds, and it
streams 60Hz telemetry to udp/33740 of whoever asked — always to that fixed
port, never to the heartbeat's source port. The character chooses the packet
format. There is no command channel and no session: pit strategy, quick
settings and the rest accept input only from authenticated controller
hardware, so the heartbeat byte is the only thing this plugin can ever send.

Everything here runs on the host's event loop — one datagram endpoint, one
loop, no threads. This plugin's ancestor drove the community gt-telem library
instead, and most of its code was scar tissue around that library's threading
(a cross-thread `Event.set()` that lost a race and deadlocked `stop()`,
observed after ~4000 reconnect cycles as three days of silent outage). Parsing,
heartbeating and supervision had already been rewritten locally; moving the
last piece — Salsa20 decryption, see crypto.py — retired both the threads and
the GPL dependency.

## Negotiating the packet format

There is no way to ask a console what it supports: the heartbeat is one byte
out and telemetry is the only thing that comes back. So this asks for the
richest format and watches what actually arrives, stepping down — C, then B,
then A — when nothing usable does. Two different situations force a step and
they are deliberately not distinguished: datagrams that never parse mean the
console answered in a format whose IV mask differs (proof it does not support
the one asked for), while total silence is ambiguous — an old console and a
sleeping one look the same. Stepping down on both is safe because of the climb
back: once ANY format is confirmed working below the top, the ladder is
re-probed from the top exactly once, so a downgrade that only happened because
the console was asleep during negotiation gets corrected the moment it is
demonstrably awake. Once, because a console that genuinely cannot do C would
otherwise be re-probed forever.

A console on GT7 older than 1.42 lands on A within a few seconds and every
original voice works exactly as before; the voices needing extended fields
stay silent rather than firing on zeros.

## Recovery

PS5 sleep, wake, long menu idles, address changes — all of it recovers without
intervention, and that is a hard requirement (it earned its name as S5 in the
original build). The staleness watchdog tears the session down and rebuilds it
with backoff; the backoff resets on every successful bind, so a sleeping
console keeps being polled at the floor rather than easing off — GT7 only
streams while heartbeats arrive, and a console that wakes should be picked up
in seconds. The escalation exists for genuine construction failures, port
still bound being the classic.
"""

from __future__ import annotations

import asyncio

from shakedown.sources.api import SourceContext

from . import crypto
from .packet import map_telemetry, parse

#: Console-side ports, fixed by the game.
HEARTBEAT_PORT = 33739
TELEMETRY_PORT = 33740

#: Richest first. Each is tried until one produces packets.
_PACKET_LADDER = ("C", "B", "A")

#: How long a format gets to prove itself before stepping down to the next.
_NEGOTIATE_SECS = 4.0

#: The cadence GT7 expects. Streaming stops a few seconds after the last beat,
#: which is also what makes recovery cheap: a dead session simply goes quiet.
_HEARTBEAT_SECS = 10.0

_TICK_SECS = 1.0


class _Restart(RuntimeError):
    """The session moved the negotiation on; reconnect without a backoff."""


class _Stale(RuntimeError):
    """No packets arrived within the configured window."""


class _Ladder:
    """Which format to ask for, remembered across sessions.

    `reprobed` is the once-only latch on the climb back described above. It is
    cleared only when the TOP format is confirmed working, so a console that
    sleeps and wakes later gets a fresh probe rather than inheriting an old
    verdict — and stays set for a console that genuinely cannot do better.
    """

    def __init__(self) -> None:
        self.rung = 0
        self.reprobed = False

    @property
    def want(self) -> str:
        return _PACKET_LADDER[self.rung]

    def confirmed(self, at: str) -> str | None:
        """A packet of format `at` arrived. Returns a restart reason if the
        negotiation should move, None to keep the session running."""
        if self.rung == 0:
            self.reprobed = False
            return None
        if not self.reprobed:
            self.reprobed = True
            self.rung = 0
            return f"packet {at} works; re-checking {_PACKET_LADDER[0]} now the console is awake"
        return None

    def failed(self, received: int) -> str | None:
        """The requested format produced nothing usable. Returns a restart
        reason if there is a lower rung to try, None to keep waiting."""
        if self.rung + 1 >= len(_PACKET_LADDER):
            return None
        reason = "wrong format" if received else "silence"
        self.rung += 1
        return f"packet {_PACKET_LADDER[self.rung - 1]} unavailable ({reason}); trying {self.want}"


class _Protocol(asyncio.DatagramProtocol):
    """Decrypt, parse, publish — on the receive path, one frame at a time.

    Order is preserved because this runs on the single asyncio datagram
    callback; there is no pool to interleave one packet's fields with the
    next one's.
    """

    def __init__(self, want: str, ctx: SourceContext) -> None:
        self._want = want
        self._ctx = ctx
        #: Datagrams seen at all, parseable or not. This is what separates "the
        #: console is off" from "the console is answering in another format" —
        #: the two look identical downstream, and they want opposite responses.
        self.received = 0
        #: Set once a packet of the requested format actually arrives.
        self.confirmed: str | None = None

    def datagram_received(self, data: bytes, addr) -> None:
        self.received += 1
        fields = parse(crypto.decrypt(data, self._want))
        if fields is None:
            # Wrong IV mask (the console answered in another format, and this
            # decrypted to noise) or a length nothing uses. Both mean "step
            # down", and the session loop reads them as silence — which it
            # already knows how to handle.
            return
        if self.confirmed is None:
            self._ctx.log.info("first telemetry packet (format %s)", fields["kind"])
        self.confirmed = fields["kind"]
        self._ctx.publish(map_telemetry(fields))


async def _session(ctx: SourceContext, ip: str, ladder: _Ladder) -> None:
    """One connection: bind, heartbeat, watch. Only ever exits by raising —
    _Restart for a negotiation move, _Stale for a dead stream, OSError for a
    failed bind, CancelledError for shutdown."""
    want = ladder.want
    loop = asyncio.get_running_loop()
    transport, protocol = await loop.create_datagram_endpoint(
        lambda: _Protocol(want, ctx),
        local_addr=("0.0.0.0", TELEMETRY_PORT),
    )
    ctx.mark_alive()
    ctx.log.info(
        "asking %s for packet %s, listening on udp/%d", ip, want, TELEMETRY_PORT
    )

    try:
        heartbeat = want.encode("ascii")
        next_beat = 0.0
        waited = 0.0
        while True:
            if waited >= next_beat:
                transport.sendto(heartbeat, (ip, HEARTBEAT_PORT))
                next_beat += _HEARTBEAT_SECS

            await asyncio.sleep(_TICK_SECS)
            waited += _TICK_SECS

            if protocol.confirmed:
                reason = ladder.confirmed(protocol.confirmed)
                if reason:
                    raise _Restart(reason)
            elif waited >= _NEGOTIATE_SECS or protocol.received:
                reason = ladder.failed(protocol.received)
                if reason:
                    raise _Restart(reason)

            idle = ctx.idle_seconds()
            if idle is not None and idle > ctx.stale_secs:
                raise _Stale(f"no packets for {idle:.0f}s")
    finally:
        # The one teardown obligation: give udp/33740 back, on every exit path,
        # or the next session's bind fails and recovery dies right here.
        transport.close()


async def run(ctx: SourceContext) -> None:
    """Keep a live session running forever. Cancellation is the only exit."""
    ladder = _Ladder()
    backoff = 2.0

    ip = str(ctx.settings.get("ps5_ip") or "").strip()
    if not ip:
        # Nothing to connect to. The host restarts this plugin when its
        # settings change, so waiting is all there is to do — and saying so
        # once beats logging it on a loop.
        ctx.log.info(
            "no console address configured — set it in the app's settings; "
            "give the PS5 a DHCP reservation so it stays put"
        )
        while True:
            await asyncio.sleep(3600)

    while True:
        try:
            await _session(ctx, ip, ladder)
        except asyncio.CancelledError:
            raise
        except _Restart as exc:
            ctx.log.info("%s; reconnecting", exc)
            continue  # the move was deliberate, so don't make it wait
        except _Stale as exc:
            ctx.log.warning("telemetry down (%s); rebuilding in %.0fs", exc, backoff)
            # A session that went stale did bind and run, so the escalation
            # resets: it exists for construction failures, not sleeping consoles.
            await asyncio.sleep(backoff)
            backoff = 2.0
            continue
        except OSError as exc:
            ctx.log.warning(
                "could not bind udp/%d (%s); retrying in %.0fs",
                TELEMETRY_PORT, exc, backoff,
            )
        except Exception:
            ctx.log.exception("unexpected failure; rebuilding in %.0fs", backoff)

        await asyncio.sleep(backoff)
        backoff = min(backoff * 2, 30.0)
