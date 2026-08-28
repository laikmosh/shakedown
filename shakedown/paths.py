"""Where Shakedown keeps its state, per platform.

One directory holds everything the user would mind losing: settings, tuning
profiles, installed plugins, recordings. It is resolved once, here, and every
override lands in the same place so the precedence is legible:

    --data-dir on the command line
      > SHAKEDOWN_DATA_DIR in the environment
        > the platform's convention for app data

The platform convention is implemented by hand rather than through a dependency:
it is three well-documented paths, and a haptics rig should not carry a library
for them.

Individual files can still be pointed elsewhere — profiles most usefully so,
because a profile collection is the thing worth putting in a synced folder or a
shared location. `SHAKEDOWN_PROFILES_PATH` / `--profiles` does that without
moving the rest.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

#: Directory name under the platform's app-data root. Lowercase everywhere:
#: macOS convention tolerates it and it keeps one name across platforms.
_APP = "shakedown"


def default_data_dir() -> Path:
    """The platform's conventional home for this app's state."""
    if sys.platform == "darwin":
        return Path.home() / "Library" / "Application Support" / _APP
    if sys.platform == "win32":
        base = os.environ.get("APPDATA")
        return (Path(base) if base else Path.home() / "AppData" / "Roaming") / _APP
    base = os.environ.get("XDG_DATA_HOME")
    return (Path(base) if base else Path.home() / ".local" / "share") / _APP


def data_dir(override: str | os.PathLike | None = None) -> Path:
    """Resolve the data directory, honouring the documented precedence."""
    chosen = override or os.environ.get("SHAKEDOWN_DATA_DIR", "").strip() or None
    return Path(chosen).expanduser() if chosen else default_data_dir()


def plugins_dir(data: Path) -> Path:
    """Where user-installed plugins live. `SHAKEDOWN_PLUGINS_DIR` adds a second
    root at discovery time (useful for developing a plugin in place); this is
    where *installs* go."""
    return data / "plugins"
