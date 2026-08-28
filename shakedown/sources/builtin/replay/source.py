"""Loop a recorded session at its original cadence.

The recording is whatever the recorder wrote: one JSON frame per line, each
carrying the `t` wall-clock stamp the hub put on it. Replay reproduces the
gaps between frames but caps them, so a recording that sat paused for a minute
does not make the replay do the same. `seq` and `t` are re-stamped by the hub
on the way out, so monotonicity holds across loops and the client never sees
time run backwards.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

from shakedown.sources.api import SourceContext

# Gaps longer than this are treated as a pause in the recording rather than
# something worth reproducing in real time.
_MAX_GAP_SECS = 0.5


def load_frames(path: str | Path) -> list[tuple[float, dict[str, Any]]]:
    """Read a recording into (delay_before_frame, fields) pairs."""
    frames: list[tuple[float, dict[str, Any]]] = []
    previous_t: float | None = None
    for line in Path(path).read_text().splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            record = json.loads(line)
        except json.JSONDecodeError:
            continue
        stamp = record.pop("t", None)
        record.pop("seq", None)
        delay = 0.0
        if previous_t is not None and isinstance(stamp, (int, float)):
            delay = min(max(stamp - previous_t, 0.0), _MAX_GAP_SECS)
        if isinstance(stamp, (int, float)):
            previous_t = stamp
        frames.append((delay, record))
    return frames


async def run(ctx: SourceContext) -> None:
    path = str(ctx.settings.get("path") or "").strip()
    frames: list[tuple[float, dict[str, Any]]] = []
    if path:
        try:
            frames = load_frames(path)
        except OSError as exc:
            ctx.log.warning("cannot read the recording: %s", exc)
    if not frames:
        # Wrong path, unreadable file, or a file with nothing usable in it.
        # The host restarts this plugin when its settings change, so waiting
        # is all there is to do.
        ctx.log.info(
            "nothing to replay%s — pick a recording in the app's settings",
            f" in {path!r}" if path else "",
        )
        while True:
            await asyncio.sleep(3600)

    ctx.mark_alive()
    ctx.log.info("replaying %d frames from %s", len(frames), path)
    while True:
        for delay, fields in frames:
            if delay:
                await asyncio.sleep(delay)
            ctx.publish(fields)
