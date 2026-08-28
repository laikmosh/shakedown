"""The contract between Shakedown and a telemetry source plugin.

A source plugin is a directory holding a `plugin.json` manifest and a
`source.py`. The directory's name is cosmetic — identity comes from the
manifest's `id`, which namespaces the plugin's settings, its API routes, and
its entry in the UI. Exactly one symbol is required of `source.py`:

    async def run(context: SourceContext) -> None

`run` is started when the plugin is the active source and cancelled when it
stops being — on shutdown, on a source switch, and on any change to the
plugin's own settings, after which it is started again with the new values.
Settings are therefore read once at the top of `run` and never watched; the
restart is the notification. A source that can retry (a console that is asleep,
a game that is not running) should loop forever with its own backoff — being
cancelled is the only way it is ever asked to stop.

One optional symbol is honoured:

    def setup(app: FastAPI, context: SourceContext) -> None

called once at boot for EVERY discovered plugin, active or not, so a plugin can
register extra endpoints. Routes must live under `/api/plugins/<id>/…` — the
namespace is the guarantee that plugins cannot collide with the core API or
with each other.

What `run` must publish
-----------------------

Frames for `context.publish()` are flat dicts in the wire protocol the client
synthesizes from, documented field by field in docs/PROTOCOL.md. The one-line
version: a small required core (`rpm`, `gear`, `speed`, `throttle`, `brake`,
per-wheel `susp` / `wheel_rps` / `tire_radius`, `on_track`, `paused`), plus
optional blocks a game sends only if it genuinely measures them. **Omit what
the game does not say — never send zeros for it.** A missing field leaves the
voice that needs it silent, which reads as "not supported"; a zeroed field
describes a car that never steers, which the client will act on.

The manifest
------------

`plugin.json` mirrors the shape used across this file format's relatives:

    {
      "id": "gt7",                  // canonical, snake_case; dir name is cosmetic
      "name": "Gran Turismo 7",
      "version": "1.0.0",
      "game": "Gran Turismo 7 (PS5/PS4)",
      "description": "…",
      "author": "…",
      "settings": [ {field}, … ]    // declarative — the host renders the form
    }

Each settings field is `{key, label, type, help?, placeholder?, required?,
default?, options?}` with `type` one of `string`, `ip`, `number`, `path`,
`select` (`options` required for `select`). The host stores values OUTSIDE the
plugin directory, keyed by plugin id, so an update — a `git pull` of the plugin
— can never cost a user their configuration.
"""

from __future__ import annotations

import importlib.util
import logging
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Awaitable, Callable, Mapping

#: Field types the settings form knows how to render. A manifest using anything
#: else is refused at load time, not silently rendered as a text box.
SETTING_TYPES = ("string", "ip", "number", "path", "select")


@dataclass(frozen=True)
class SettingField:
    key: str
    label: str
    type: str = "string"
    help: str = ""
    placeholder: str = ""
    required: bool = False
    default: Any = None
    options: tuple[str, ...] = ()

    @classmethod
    def from_manifest(cls, raw: Mapping[str, Any]) -> "SettingField":
        kind = raw.get("type", "string")
        if kind not in SETTING_TYPES:
            raise ValueError(f"unknown setting type {kind!r} for {raw.get('key')!r}")
        if kind == "select" and not raw.get("options"):
            raise ValueError(f"select field {raw.get('key')!r} declares no options")
        return cls(
            key=str(raw["key"]),
            label=str(raw.get("label", raw["key"])),
            type=kind,
            help=str(raw.get("help", "")),
            placeholder=str(raw.get("placeholder", "")),
            required=bool(raw.get("required", False)),
            default=raw.get("default"),
            options=tuple(raw.get("options", ())),
        )

    def as_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {
            "key": self.key,
            "label": self.label,
            "type": self.type,
            "required": self.required,
        }
        if self.help:
            out["help"] = self.help
        if self.placeholder:
            out["placeholder"] = self.placeholder
        if self.default is not None:
            out["default"] = self.default
        if self.options:
            out["options"] = list(self.options)
        return out


@dataclass(frozen=True)
class SourceManifest:
    id: str
    name: str
    version: str
    game: str = ""
    description: str = ""
    author: str = ""
    settings: tuple[SettingField, ...] = ()

    @classmethod
    def from_manifest(cls, raw: Mapping[str, Any]) -> "SourceManifest":
        plugin_id = str(raw.get("id", "")).strip()
        if not plugin_id or not plugin_id.replace("_", "").isalnum():
            raise ValueError(f"plugin id {plugin_id!r} must be snake_case alphanumeric")
        return cls(
            id=plugin_id,
            name=str(raw.get("name", plugin_id)),
            version=str(raw.get("version", "0.0.0")),
            game=str(raw.get("game", "")),
            description=str(raw.get("description", "")),
            author=str(raw.get("author", "")),
            settings=tuple(
                SettingField.from_manifest(f) for f in raw.get("settings", ())
            ),
        )


@dataclass
class SourceContext:
    """Everything a running source may touch. Nothing else is API.

    Handing plugins this narrow object — rather than the app, the hub, or the
    config — is what keeps the host free to reorganize without breaking them.
    """

    #: Ship one wire-protocol frame to every connected phone (and the recorder).
    publish: Callable[[dict[str, Any]], None]
    #: Start the staleness clock without publishing — call when a connection is
    #: (re)established so a watchdog grants it a grace period.
    mark_alive: Callable[[], None]
    #: Seconds since the last published frame, or None before the first. The
    #: number a staleness watchdog should compare against `stale_secs`.
    idle_seconds: Callable[[], float | None]
    #: This plugin's saved settings, already merged over manifest defaults.
    #: A snapshot: when the user edits one, `run` is restarted with the new one.
    settings: Mapping[str, Any]
    #: How long silence may last before the source should consider its
    #: connection dead and rebuild it. Comes from the host config (--stale-secs).
    stale_secs: float
    #: A logger already namespaced to the plugin.
    log: logging.Logger
    #: A directory the plugin may persist state in. Outside the plugin's own
    #: directory, so updating the plugin never destroys it.
    data_dir: Path
    #: Import a module file that sits beside the plugin's source.py, under a
    #: name namespaced to the plugin. Two plugins can then both ship `util.py`
    #: without one shadowing the other in `sys.modules` — which is exactly what
    #: a bare `import util` would do, first-loaded wins.
    load_sibling: Callable[[str], Any] = field(default=lambda name: None)


#: The required entry point's shape, for reference and for type checkers.
RunFn = Callable[[SourceContext], Awaitable[None]]


def sibling_loader(plugin_dir: Path, plugin_id: str) -> Callable[[str], Any]:
    """Build the `load_sibling` implementation for one plugin directory."""

    def load(name: str) -> Any:
        qualified = f"shakedown_plugins.{plugin_id}.{name}"
        if qualified in sys.modules:
            return sys.modules[qualified]
        spec = importlib.util.spec_from_file_location(
            qualified, plugin_dir / f"{name}.py"
        )
        if spec is None or spec.loader is None:
            raise ImportError(f"no module {name!r} beside {plugin_id}'s source.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules[qualified] = module
        spec.loader.exec_module(module)
        return module

    return load
