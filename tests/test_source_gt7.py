"""GT7 source tests: the negotiation ladder, the receive path, and teardown.

The teardown test exists because of a real outage. The previous implementation
sat on a threaded third-party client whose `stop()` could lose a cross-thread
race and block forever — inside the supervisor's `finally`, so telemetry
stopped for three days while /health kept answering. The rewrite is pure
asyncio and cannot deadlock that way, but the property the supervisor depends
on is still worth pinning: cancelling the source must always release udp/33740,
or every rebuild after the first fails to bind.
"""

from __future__ import annotations

import asyncio
import logging
import socket
from pathlib import Path

from shakedown.sources.api import SourceContext
from shakedown.sources.builtin.gt7 import crypto
from shakedown.sources.builtin.gt7.source import _Ladder, _Protocol, run
from tests.test_packet import build

#: Nothing answers here; the tests are about our own behaviour, not a console.
DEAD_IP = "192.0.2.1"  # TEST-NET-1, guaranteed unroutable


def make_context(published: list, ps5_ip: str | None = DEAD_IP) -> SourceContext:
    return SourceContext(
        publish=published.append,
        mark_alive=lambda: None,
        idle_seconds=lambda: 0.0,
        settings={"ps5_ip": ps5_ip} if ps5_ip else {},
        stale_secs=10.0,
        log=logging.getLogger("test.gt7"),
        data_dir=Path("/nonexistent"),
    )


# -- the ladder, as pure logic ------------------------------------------

def test_ladder_starts_at_the_richest_format():
    assert _Ladder().want == "C"


def test_silence_steps_down_and_stops_at_the_floor():
    ladder = _Ladder()
    assert ladder.failed(received=0) is not None
    assert ladder.want == "B"
    assert ladder.failed(received=0) is not None
    assert ladder.want == "A"
    # A is the floor: keep waiting rather than pretending there is lower.
    assert ladder.failed(received=0) is None
    assert ladder.want == "A"


def test_confirmation_below_the_top_climbs_back_exactly_once():
    """The downgrade may only have happened because the console was asleep
    during negotiation; once it is demonstrably awake, re-check — once."""
    ladder = _Ladder()
    ladder.failed(received=1)              # C refused, now asking B
    assert ladder.confirmed("B") is not None, "first confirmation triggers the re-probe"
    assert ladder.want == "C"
    ladder.failed(received=1)              # C still refused
    assert ladder.confirmed("B") is None, "a console that cannot do C is not re-probed forever"
    assert ladder.want == "B"


def test_confirmation_at_the_top_rearms_the_reprobe():
    """A console that sleeps and wakes gets a fresh probe rather than
    inheriting an old verdict."""
    ladder = _Ladder()
    ladder.failed(received=0)
    ladder.confirmed("B")                  # climbed back, latch set
    ladder.confirmed("C")                  # the re-check succeeded at the top
    assert ladder.reprobed is False
    ladder.failed(received=0)              # much later: silence again
    assert ladder.confirmed("B") is not None, "the latch was rearmed"


# -- the receive path ----------------------------------------------------

def test_datagrams_decrypt_parse_and_publish():
    published: list = []
    protocol = _Protocol("C", make_context(published))
    protocol.datagram_received(crypto.encrypt(build("C"), "C"), ("x", 0))
    assert protocol.confirmed == "C"
    assert len(published) == 1
    assert published[0]["pkt"] == "C"
    assert published[0]["rpm"] == 6200.0


def test_wrong_format_datagrams_count_but_do_not_publish():
    """`received` without `confirmed` is the negotiation's proof that the
    console is alive but answering in another format."""
    published: list = []
    protocol = _Protocol("C", make_context(published))
    protocol.datagram_received(crypto.encrypt(build("A"), "A"), ("x", 0))
    assert protocol.received == 1
    assert protocol.confirmed is None
    assert published == []


# -- teardown ------------------------------------------------------------

def test_cancelling_the_source_releases_the_port():
    """The property every rebuild depends on: after a cancel, the telemetry
    port is bindable again, promptly, no matter where in the session it was.

    On a spare port, not the real 33740: the machine running the tests may
    well have a live deployment (or a VM's port-forward of one) sitting on the
    real port, and this test is about our teardown, not about who else plays
    GT7 here.
    """
    from shakedown.sources.builtin.gt7 import source as gt7_source

    spare_port = 43740
    original = gt7_source.TELEMETRY_PORT
    gt7_source.TELEMETRY_PORT = spare_port

    async def scenario() -> None:
        task = asyncio.create_task(run(make_context([])))
        await asyncio.sleep(0.3)  # session is up, heartbeating into the void
        task.cancel()
        try:
            await asyncio.wait_for(task, timeout=2.0)
        except asyncio.CancelledError:
            pass
        # transport.close() finishes in a scheduled callback; let the loop run
        # it before probing, or the test races the teardown it is checking.
        await asyncio.sleep(0.05)
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as probe:
            probe.bind(("0.0.0.0", spare_port))  # raises if still held

    try:
        asyncio.run(scenario())
    finally:
        gt7_source.TELEMETRY_PORT = original


def test_without_an_address_the_source_waits_instead_of_scanning():
    """No address, no traffic: the source must idle until settings change
    (the host restarts it then), not broadcast or crash."""

    async def scenario() -> None:
        task = asyncio.create_task(run(make_context([], ps5_ip=None)))
        await asyncio.sleep(0.2)
        assert not task.done(), "the source gave up instead of waiting"
        task.cancel()
        try:
            await asyncio.wait_for(task, timeout=2.0)
        except asyncio.CancelledError:
            pass

    asyncio.run(scenario())


if __name__ == "__main__":
    passed = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            passed += 1
            print(f"ok - {name}")
    print(f"\n{passed} passed")
