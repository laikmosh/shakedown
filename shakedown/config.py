"""Boot-time configuration: command line over environment over defaults.

Two audiences meet here and both are first-class. A person at a terminal uses
flags (`shakedown --sim --port 8091`); a compose file or service manager uses
environment variables, where the process IS the configuration. The older
deployment-era names (PS5_IP, SIM, REPLAY_PATH, RECORD_PATH, STALE_SECS,
SETTINGS_PATH, TUNING_PATH, STATIC_DIR) are kept working so an existing
container definition upgrades without an edit.

Boot-time config is only half the story: anything a user can change from the
phone lives in `settings.py` instead, and a stored value there wins over an
environment default here. The split is by who changes it and when — this file
is what you decided when you launched the process, that one is what you
decided from the rig.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from . import paths


def _env(name: str, *fallbacks: str) -> str | None:
    for candidate in (name, *fallbacks):
        value = os.environ.get(candidate, "").strip()
        if value:
            return value
    return None


def _env_float(name: str, default: float) -> float:
    raw = os.environ.get(name, "").strip()
    try:
        return float(raw) if raw else default
    except ValueError:
        return default


def _truthy(value: str | None) -> bool:
    return (value or "").strip().lower() in ("1", "true", "yes")


@dataclass(frozen=True)
class Config:
    data_dir: Path
    settings_path: Path
    profiles_path: Path
    static_dir: Path
    host: str
    port: int
    stale_secs: float
    record_path: str | None
    #: Boot-time force of the active source (--source / SIM=1 / REPLAY_PATH),
    #: or None to run whatever the settings store last had.
    source_override: str | None
    #: Environment-supplied plugin settings, merged UNDER stored values —
    #: {"gt7": {"ps5_ip": …}} from PS5_IP, {"replay": {"path": …}} from
    #: REPLAY_PATH. How compose keeps configuring plugins without a UI.
    env_plugin_settings: dict[str, dict[str, Any]] = field(default_factory=dict)
    update_check: bool = True

    @property
    def plugins_dir(self) -> Path:
        return paths.plugins_dir(self.data_dir)


def load(cli: dict[str, Any] | None = None) -> Config:
    """Resolve the effective configuration. `cli` holds parsed command-line
    values (None when serving via a bare ASGI runner) and always wins."""
    cli = cli or {}

    data_dir = paths.data_dir(cli.get("data_dir"))

    # The two files a user would mind losing keep their historical default
    # names, so a pre-plugin-era data directory upgrades in place.
    settings_path = Path(
        cli.get("settings_path") or _env("SHAKEDOWN_SETTINGS_PATH", "SETTINGS_PATH")
        or data_dir / "config.json"
    )
    profiles_path = Path(
        cli.get("profiles") or _env("SHAKEDOWN_PROFILES_PATH", "TUNING_PATH")
        or data_dir / "tuning.json"
    )

    # The built client ships inside the package; STATIC_DIR points a source
    # checkout at client/dist instead, and the guard in app.py keeps an
    # API-only server usable when neither exists.
    static_dir = Path(
        cli.get("static_dir") or _env("SHAKEDOWN_STATIC_DIR", "STATIC_DIR")
        or Path(__file__).parent / "static"
    )

    env_plugins: dict[str, dict[str, Any]] = {}
    ps5_ip = _env("PS5_IP")
    if ps5_ip:
        env_plugins["gt7"] = {"ps5_ip": ps5_ip}
    replay_path = cli.get("replay") or _env("REPLAY_PATH")
    if replay_path:
        env_plugins["replay"] = {"path": replay_path}

    source_override = cli.get("source")
    if not source_override and (cli.get("sim") or _truthy(os.environ.get("SIM"))):
        source_override = "sim"
    if not source_override and replay_path:
        source_override = "replay"

    return Config(
        data_dir=data_dir,
        settings_path=settings_path,
        profiles_path=profiles_path,
        static_dir=static_dir,
        host=cli.get("host") or _env("SHAKEDOWN_HOST") or "0.0.0.0",
        port=int(cli.get("port") or _env("SHAKEDOWN_PORT") or 8091),
        stale_secs=float(cli.get("stale_secs") or _env_float("STALE_SECS", 10.0)),
        record_path=cli.get("record") or _env("RECORD_PATH"),
        source_override=source_override,
        env_plugin_settings=env_plugins,
        update_check=not (
            cli.get("no_update_check")
            or _truthy(os.environ.get("SHAKEDOWN_NO_UPDATE_CHECK"))
        ),
    )
