"""Profile storage: the phone's effect settings and named profiles, kept on the
server.

Tuning used to live only in the browser's localStorage, which is per-origin —
so moving the service to another machine silently discarded a session's worth
of work. Here it survives a new phone, a cleared cache, a different device, and
gets backed up with whatever backs up the data directory.

The file's location is the one piece users most plausibly want elsewhere — a
synced folder, a NAS share, a dotfiles repo — so it is independently
configurable (--profiles / SHAKEDOWN_PROFILES_PATH) rather than only moving
with the data directory.

**The server stores this as an opaque blob and never looks inside it.** That is
deliberate and worth preserving: the whole architecture rests on the server
shipping telemetry rather than effect parameters, so adding an effect or a
slider stays a client-only change. The only things checked here are that it is
a JSON object and that it is not absurdly large.
"""

from __future__ import annotations

import json
import logging
import time
from pathlib import Path
from typing import Any

log = logging.getLogger("shakedown.tuning")

# A full tuning document with a dozen named profiles is a few kB. This is a
# runaway guard, not a real constraint.
MAX_BYTES = 256 * 1024


class TuningStore:
    def __init__(self, path: str | Path) -> None:
        self._path = Path(path)

    @property
    def path(self) -> Path:
        return self._path

    def read(self) -> dict[str, Any]:
        """The stored document, or an empty one if there is nothing usable."""
        try:
            data = json.loads(self._path.read_text())
        except FileNotFoundError:
            return {}
        except (OSError, json.JSONDecodeError) as exc:
            # Never let a damaged file stop the rig from working; the client
            # still has its local copy and will push it back.
            log.warning("ignoring unreadable tuning at %s: %s", self._path, exc)
            return {}
        return data if isinstance(data, dict) else {}

    def write(self, document: dict[str, Any]) -> dict[str, Any]:
        """Replace the stored document. Returns what was stored."""
        stored = {**document, "updated": time.time()}
        payload = json.dumps(stored, indent=2, sort_keys=True)
        if len(payload.encode()) > MAX_BYTES:
            raise ValueError(f"tuning document exceeds {MAX_BYTES} bytes")

        self._path.parent.mkdir(parents=True, exist_ok=True)
        # Write then rename, so a crash mid-write cannot leave a half file where
        # a whole session's tuning used to be.
        tmp = self._path.with_suffix(".tmp")
        tmp.write_text(payload)
        tmp.replace(self._path)
        return stored
