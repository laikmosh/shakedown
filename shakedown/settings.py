"""Runtime-editable settings: the active source, and each plugin's values.

Everything a user can change from the phone without redeploying lands here, in
one JSON file:

    {
      "active_source": "gt7",
      "plugins": { "gt7": { "ps5_ip": "192.168.1.50" } }
    }

Plugin values are stored OUTSIDE the plugin's own directory, keyed by plugin
id, which is what makes plugin updates non-destructive: a `git pull` of the
plugin can never cost a user their configuration.

A stored value wins over an environment default. That is deliberate: an edit
made from the rig should survive a restart without anyone opening a yaml file.
`value_source` reports which one is in force so the UI can say so plainly.

The file predates this shape — the first release stored a bare `{"ps5_ip": …}`
— so a legacy document is migrated on load. In memory only: the file is
rewritten in the new shape on the first save, and until then stays readable by
the old code, which matters for the five minutes of a rollback.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

log = logging.getLogger("shakedown.settings")


class SettingsStore:
    def __init__(
        self,
        path: str | Path,
        env_plugin_defaults: dict[str, dict[str, Any]] | None = None,
        env_active_source: str | None = None,
    ) -> None:
        self._path = Path(path)
        self._env_defaults = env_plugin_defaults or {}
        self._env_active = env_active_source
        self._stored: dict[str, Any] = self._read()

    def _read(self) -> dict[str, Any]:
        try:
            data = json.loads(self._path.read_text())
        except (OSError, json.JSONDecodeError):
            return {}
        if not isinstance(data, dict):
            return {}
        if "ps5_ip" in data and "plugins" not in data:
            # The legacy single-plugin shape. Nothing else ever lived at the
            # top level, so this is the whole migration.
            return {"plugins": {"gt7": {"ps5_ip": data["ps5_ip"]}}}
        return data

    def _write(self) -> None:
        """Persist, or raise OSError.

        This must not swallow the error: a data directory the server cannot
        write to would otherwise produce a cheerful "Saved" in the UI and a
        value that vanishes on the next restart.
        """
        self._path.parent.mkdir(parents=True, exist_ok=True)
        # Write then rename so a crash mid-write cannot leave a truncated file.
        tmp = self._path.with_suffix(".tmp")
        tmp.write_text(json.dumps(self._stored, indent=2) + "\n")
        tmp.replace(self._path)

    # -- active source ----------------------------------------------------
    @property
    def active_source(self) -> str:
        """Which plugin should be running.

        The environment/CLI force (--source, SIM=1, REPLAY_PATH) wins while it
        is set — it exists for development and for compose files, where the
        process is the configuration. Otherwise the last UI choice, falling
        back to gt7, the plugin this project was born from.
        """
        return self._env_active or self._stored.get("active_source") or "gt7"

    def set_active_source(self, plugin_id: str) -> None:
        self._stored["active_source"] = plugin_id
        # A deliberate switch from the UI also lifts the boot-time force for
        # this process: the user's explicit choice is newer information.
        self._env_active = None
        self._write()
        log.info("active source set to %r", plugin_id)

    @property
    def source_forced(self) -> bool:
        return self._env_active is not None

    # -- per-plugin values ------------------------------------------------
    def plugin_settings(self, plugin_id: str) -> dict[str, Any]:
        """Environment defaults underneath, stored values on top."""
        merged = dict(self._env_defaults.get(plugin_id, {}))
        merged.update(self._stored.get("plugins", {}).get(plugin_id, {}))
        return merged

    def value_source(self, plugin_id: str, key: str) -> str:
        """Where the effective value comes from: 'stored', 'environment', or 'unset'."""
        if key in self._stored.get("plugins", {}).get(plugin_id, {}):
            return "stored"
        if key in self._env_defaults.get(plugin_id, {}):
            return "environment"
        return "unset"

    def env_default(self, plugin_id: str, key: str) -> Any:
        return self._env_defaults.get(plugin_id, {}).get(key)

    def update_plugin(self, plugin_id: str, values: dict[str, Any]) -> None:
        plugins = self._stored.setdefault("plugins", {})
        plugins.setdefault(plugin_id, {}).update(values)
        self._write()
        log.info("settings for %r updated: %s", plugin_id, ", ".join(values))

    def clear_plugin_value(self, plugin_id: str, key: str) -> None:
        """Drop a stored value, falling back to the environment default."""
        self._stored.get("plugins", {}).get(plugin_id, {}).pop(key, None)
        self._write()
        log.info("setting %s.%s cleared", plugin_id, key)
