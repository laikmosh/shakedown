"""Append every published frame to a JSONL file, for the replay source.

Sits on the hub's sink rather than inside any source, so a recording captures
exactly what the clients were sent — whichever source produced it.
"""

from __future__ import annotations

import logging
from contextlib import suppress
from pathlib import Path

log = logging.getLogger("shakedown.recorder")


class Recorder:
    def __init__(self, path: str | Path) -> None:
        self._path = Path(path)
        self._path.parent.mkdir(parents=True, exist_ok=True)
        self._fh = self._path.open("a", buffering=1 << 16)
        log.info("recording telemetry to %s", self._path)

    def write(self, message: str) -> None:
        self._fh.write(message + "\n")

    def close(self) -> None:
        with suppress(OSError):
            self._fh.flush()
            self._fh.close()
