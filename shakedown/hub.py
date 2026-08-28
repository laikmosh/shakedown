"""WebSocket fan-out with per-client latest-wins coalescing.

Every message carries complete current state plus a monotonic `seq`, so a client
that falls behind wants the NEWEST frame, never a backlog. Each client gets a
depth-1 queue: if it still holds an unsent frame when the next one arrives, the
stale one is dropped.

That queue is only a partial defence, and deliberately so. Measured on this stack:
a client that stops reading for 10s still accumulates ~600 frames, because
`send_text` returns once the frame is handed to the transport, not once it is
flushed — the backlog collects downstream of this queue, where we cannot see or
trim it. Dropping here therefore only engages once those buffers finally fill.

The client is what closes the gap: it suppresses one-shot effects for packets that
arrive at an implausible cadence, so a drained backlog updates state without
firing seconds-old thumps. If sustained congestion ever makes the wasted
bandwidth matter, the escalation is client->server acks with a send window; that
is not needed for the measured behaviour of a healthy 6GHz link.
"""

from __future__ import annotations

import asyncio
import itertools
import json
import time
from collections import deque
from typing import Any, Callable


class Hub:
    def __init__(self) -> None:
        self._queues: set[asyncio.Queue[str]] = set()
        self._seq = itertools.count(1)
        self._arrivals: deque[float] = deque(maxlen=600)
        self._last_rx: float | None = None
        # Optional sink receiving every serialized message (used by --record).
        self.sink: Callable[[str], None] | None = None

    # -- client registry -------------------------------------------------
    def register(self) -> asyncio.Queue[str]:
        queue: asyncio.Queue[str] = asyncio.Queue(maxsize=1)
        self._queues.add(queue)
        return queue

    def unregister(self, queue: asyncio.Queue[str]) -> None:
        self._queues.discard(queue)

    @property
    def client_count(self) -> int:
        return len(self._queues)

    # -- telemetry ingress -----------------------------------------------
    def mark_alive(self) -> None:
        """Start the staleness clock without publishing a frame.

        Called when a telemetry source is (re)built so a watchdog grants it a
        full grace period before declaring the stream dead.
        """
        self._last_rx = time.monotonic()

    def publish(self, fields: dict[str, Any]) -> None:
        """Stamp, serialize once, and fan out to every connected client."""
        now = time.monotonic()
        self._last_rx = now
        self._arrivals.append(now)

        message = json.dumps(
            {"seq": next(self._seq), "t": round(time.time(), 4), **fields},
            separators=(",", ":"),
        )
        if self.sink is not None:
            self.sink(message)

        for queue in self._queues:
            if queue.full():
                try:
                    queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                queue.put_nowait(message)
            except asyncio.QueueFull:
                pass

    # -- health ----------------------------------------------------------
    def packets_per_sec(self, window: float = 5.0) -> float:
        # Divide by the span actually observed, not the nominal window, so the
        # rate is right within the first few seconds of a fresh start. Measuring
        # up to `now` (rather than the last arrival) means a stalled stream
        # decays toward zero instead of reporting its last healthy rate.
        now = time.monotonic()
        cutoff = now - window
        recent = [ts for ts in self._arrivals if ts > cutoff]
        if len(recent) < 2:
            return 0.0
        span = now - min(recent)
        return round(len(recent) / span, 1) if span > 0 else 0.0

    def seconds_since_last_packet(self) -> float | None:
        if self._last_rx is None:
            return None
        return round(time.monotonic() - self._last_rx, 3)
