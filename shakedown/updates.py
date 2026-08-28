"""The update manager: knowing a newer Shakedown exists, and applying it.

Checks are made against GitHub's releases API and happen LAZILY — when the
settings panel opens or when asked — never in the background at boot. An
open-source app that phones home on every launch has made a decision for its
users; one that checks when the user opens the panel that displays the answer
has not. Results are cached on disk for a few hours so an open-close-open of
the panel costs one request, and `--no-update-check` turns even that off.

Applying an update depends on how this copy was installed, which is detected
rather than asked:

    docker   the image is the unit of update — report, don't touch
    git      a source checkout: `git pull --ff-only`
    pip      `pip install --upgrade` into the same interpreter

All three end the same way: the process must be restarted to run the new code.
That is reported honestly rather than hidden behind an auto-restart, because
only the person at the rig knows whether now is a good moment — mid-session,
it is not.

Plugin updates are not here: a plugin is a git clone and updating one is the
plugin manager's job (see sources.update_from_git). This module is only about
the app itself.
"""

from __future__ import annotations

import asyncio
import json
import logging
import subprocess
import sys
import time
import urllib.request
from pathlib import Path
from typing import Any

from . import __version__

log = logging.getLogger("shakedown.updates")

#: The repository releases are checked against. Override with
#: SHAKEDOWN_UPDATE_REPO when running a fork.
DEFAULT_REPO = "laikmosh/shakedown"

#: How long a check result stays fresh. Long enough that browsing the settings
#: panel costs one request, short enough that a release lands within the day.
_TTL_SECS = 6 * 3600

_TIMEOUT_SECS = 10


def _version_key(version: str) -> tuple:
    """Order versions numerically where possible, lexically where not, and
    never raise: a malformed tag should sort oddly, not crash the panel."""
    parts = []
    for piece in version.strip().lstrip("v").split("."):
        digits = "".join(c for c in piece if c.isdigit())
        parts.append((int(digits) if digits else 0, piece))
    return tuple(parts)


def is_newer(candidate: str, current: str) -> bool:
    return _version_key(candidate) > _version_key(current)


def detect_channel(package_root: Path | None = None) -> str:
    """How this copy is installed: 'docker', 'git', or 'pip'."""
    root = (package_root or Path(__file__).parent).resolve()
    if Path("/.dockerenv").exists():
        return "docker"
    if (root.parent / ".git").exists():
        return "git"
    return "pip"


class UpdateManager:
    def __init__(
        self,
        cache_path: Path,
        repo: str = DEFAULT_REPO,
        enabled: bool = True,
    ) -> None:
        self._cache_path = cache_path
        self._repo = repo
        self._enabled = enabled
        self._cached: dict[str, Any] | None = self._read_cache()
        self._lock = asyncio.Lock()
        self.channel = detect_channel()

    # -- checking ---------------------------------------------------------
    def _read_cache(self) -> dict[str, Any] | None:
        try:
            data = json.loads(self._cache_path.read_text())
            return data if isinstance(data, dict) else None
        except (OSError, json.JSONDecodeError):
            return None

    def _write_cache(self) -> None:
        try:
            self._cache_path.parent.mkdir(parents=True, exist_ok=True)
            self._cache_path.write_text(json.dumps(self._cached, indent=2) + "\n")
        except OSError as exc:
            log.warning("could not cache the update check: %s", exc)

    def _fetch_latest(self) -> dict[str, Any]:
        """Blocking; runs in a thread. Raises on network trouble."""
        request = urllib.request.Request(
            f"https://api.github.com/repos/{self._repo}/releases/latest",
            headers={"Accept": "application/vnd.github+json",
                     "User-Agent": f"shakedown/{__version__}"},
        )
        with urllib.request.urlopen(request, timeout=_TIMEOUT_SECS) as response:
            release = json.load(response)
        return {
            "latest": str(release.get("tag_name", "")).lstrip("v"),
            "url": release.get("html_url", ""),
            "notes": (release.get("body") or "")[:4000],
            "checked_at": time.time(),
        }

    async def status(self, force: bool = False) -> dict[str, Any]:
        """The current update picture, checking upstream if the cache is cold."""
        base = {
            "current": __version__,
            "channel": self.channel,
            "enabled": self._enabled,
        }
        if not self._enabled:
            return {**base, "available": False, "disabled": True}

        async with self._lock:  # one upstream request, however many panels open
            fresh = (
                self._cached is not None
                and time.time() - self._cached.get("checked_at", 0) < _TTL_SECS
            )
            if force or not fresh:
                try:
                    self._cached = await asyncio.to_thread(self._fetch_latest)
                    self._write_cache()
                except Exception as exc:
                    log.info("update check failed: %s", exc)
                    if self._cached is None:
                        return {**base, "available": False, "error": str(exc)}

        latest = self._cached.get("latest", "")
        return {
            **base,
            "latest": latest,
            "available": bool(latest) and is_newer(latest, __version__),
            "url": self._cached.get("url", ""),
            "notes": self._cached.get("notes", ""),
            "checked_at": self._cached.get("checked_at"),
        }

    # -- applying ---------------------------------------------------------
    async def apply(self) -> dict[str, Any]:
        """Bring the installed code up to the latest release. The running
        process keeps executing the old code until it is restarted, and the
        response says so — auto-restarting is the rig owner's call, not ours."""
        if self.channel == "docker":
            raise RuntimeError(
                "this copy runs in a container, so the image is the unit of "
                "update — pull the new image and recreate the container"
            )

        if self.channel == "git":
            root = Path(__file__).resolve().parent.parent
            command = ["git", "-C", str(root), "pull", "--ff-only"]
        else:
            command = [sys.executable, "-m", "pip", "install", "--upgrade",
                       "shakedown-haptics"]

        result = await asyncio.to_thread(
            subprocess.run, command, capture_output=True, text=True, timeout=300
        )
        if result.returncode != 0:
            raise RuntimeError(result.stderr.strip() or "the update command failed")
        log.info("update applied via %s; restart to run it", self.channel)
        return {
            "applied": True,
            "channel": self.channel,
            "restart_required": True,
            "detail": result.stdout.strip()[-2000:],
        }
