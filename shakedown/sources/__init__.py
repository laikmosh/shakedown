"""Discovery, loading, and installation of telemetry source plugins.

Three roots are searched, in this order:

1. **Bundled** — `shakedown/sources/builtin/*`, shipped with the app (`gt7`,
   `sim`, `replay`). These are ordinary plugins that happen to live inside the
   package: same manifest, same entry point, no private hooks. That is on
   purpose — the bundled GT7 plugin is the reference implementation, and if it
   needed anything a third-party plugin cannot have, the plugin API would be a
   fiction.
2. **User** — `<data-dir>/plugins/*`, where installs land.
3. **Extra** — `$SHAKEDOWN_PLUGINS_DIR`, for developing a plugin in place
   without copying it into the data directory.

A directory is a plugin if it holds a `plugin.json`. Identity is the manifest's
`id`, never the directory name; when two roots offer the same id, the LAST one
found wins, so a development checkout shadows an installed copy and both shadow
a bundled one.

A plugin that fails to load is skipped with its error kept, not raised: one
broken download must not take the rig down, and the error is surfaced in the
plugin manager UI where the person who can act on it will see it.

Installation is `git clone`, updates are `git fetch`+reset — a plugin is its
own repository, which makes every plugin updatable with no registry to run.
Both require a restart to take effect; there is no hot reload, deliberately.
Source plugins own sockets and background tasks, and "restart the process" is
the only reload semantics that is actually true.
"""

from __future__ import annotations

import importlib
import importlib.util
import inspect
import json
import logging
import os
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from .api import RunFn, SourceContext, SourceManifest, sibling_loader

log = logging.getLogger("shakedown.sources")

_BUILTIN_ROOT = Path(__file__).parent / "builtin"


@dataclass(frozen=True)
class LoadedSource:
    manifest: SourceManifest
    run: RunFn
    setup: Any  # optional setup(app, context) callable, or None
    path: Path
    builtin: bool

    def as_dict(self) -> dict[str, Any]:
        return {
            "id": self.manifest.id,
            "name": self.manifest.name,
            "version": self.manifest.version,
            "game": self.manifest.game,
            "description": self.manifest.description,
            "author": self.manifest.author,
            "settings": [f.as_dict() for f in self.manifest.settings],
            "builtin": self.builtin,
            "path": str(self.path),
        }


@dataclass(frozen=True)
class BrokenSource:
    """A plugin directory that did not load, kept so the UI can say why."""

    path: Path
    error: str


def _load_entry(plugin_dir: Path, manifest: SourceManifest, builtin: bool):
    """Import a plugin's source.py and pull out its entry points."""
    if builtin:
        # Bundled plugins are real subpackages, so their internal imports can be
        # relative (`from .packet import parse`) and their tests can import them
        # by dotted path. Loading them by file would break both.
        module = importlib.import_module(
            f"shakedown.sources.builtin.{plugin_dir.name}.source"
        )
    else:
        qualified = f"shakedown_plugins.{manifest.id}.source"
        spec = importlib.util.spec_from_file_location(
            qualified, plugin_dir / "source.py"
        )
        if spec is None or spec.loader is None:
            raise ImportError(f"{plugin_dir} has no loadable source.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules[qualified] = module
        spec.loader.exec_module(module)

    run = getattr(module, "run", None)
    if not callable(run) or not inspect.iscoroutinefunction(run):
        raise TypeError(f"{manifest.id}: source.py must define `async def run(context)`")
    setup = getattr(module, "setup", None)
    if setup is not None and not callable(setup):
        raise TypeError(f"{manifest.id}: `setup` must be callable if present")
    return run, setup


def _discover_root(root: Path, builtin: bool, found: dict, broken: list) -> None:
    if not root.is_dir():
        return
    for plugin_dir in sorted(root.iterdir()):
        manifest_path = plugin_dir / "plugin.json"
        if not manifest_path.is_file():
            continue
        try:
            manifest = SourceManifest.from_manifest(
                json.loads(manifest_path.read_text())
            )
            run, setup = _load_entry(plugin_dir, manifest, builtin)
        except Exception as exc:  # a broken plugin must not take the rig down
            log.warning("skipping plugin at %s: %s", plugin_dir, exc)
            broken.append(BrokenSource(path=plugin_dir, error=str(exc)))
            continue
        if manifest.id in found:
            log.info(
                "plugin %r at %s shadows the one at %s",
                manifest.id, plugin_dir, found[manifest.id].path,
            )
        found[manifest.id] = LoadedSource(
            manifest=manifest, run=run, setup=setup, path=plugin_dir, builtin=builtin
        )


def discover(user_roots: list[Path]) -> tuple[dict[str, LoadedSource], list[BrokenSource]]:
    """All loadable source plugins, keyed by id, plus the ones that were not."""
    found: dict[str, LoadedSource] = {}
    broken: list[BrokenSource] = []
    _discover_root(_BUILTIN_ROOT, True, found, broken)
    for root in user_roots:
        _discover_root(root, False, found, broken)
    return found, broken


def build_context(
    source: LoadedSource,
    *,
    publish,
    mark_alive,
    idle_seconds,
    settings: dict[str, Any],
    stale_secs: float,
    data_dir: Path,
) -> SourceContext:
    """Assemble the context one plugin runs with.

    Settings arrive already merged: manifest defaults underneath, saved values
    on top. The per-plugin data dir sits under the host's data dir but outside
    the plugin's own directory, so a plugin update cannot destroy it.
    """
    merged: dict[str, Any] = {
        f.key: f.default for f in source.manifest.settings if f.default is not None
    }
    merged.update(settings)
    return SourceContext(
        publish=publish,
        mark_alive=mark_alive,
        idle_seconds=idle_seconds,
        settings=merged,
        stale_secs=stale_secs,
        log=logging.getLogger(f"shakedown.sources.{source.manifest.id}"),
        data_dir=data_dir / "plugin-data" / source.manifest.id,
        load_sibling=sibling_loader(source.path, source.manifest.id),
    )


# -- installation ---------------------------------------------------------

#: What a plugin install may be cloned from. https only: a git:// or ssh remote
#: would mean this LAN-only service shelling out with credentials in play.
_GIT_URL = re.compile(r"^https://[\w.\-]+/[\w.\-/]+?(\.git)?$")


class InstallError(RuntimeError):
    pass


def _git(args: list[str], cwd: Path | None = None) -> str:
    if shutil.which("git") is None:
        raise InstallError("git is not installed; plugin install needs it")
    result = subprocess.run(
        ["git", *args],
        cwd=cwd,
        capture_output=True,
        text=True,
        timeout=120,
    )
    if result.returncode != 0:
        raise InstallError(result.stderr.strip() or f"git {args[0]} failed")
    return result.stdout


def install_from_git(url: str, plugins_root: Path) -> SourceManifest:
    """Clone a plugin repository into the plugins directory.

    The clone lands under a temporary name first and is renamed to the
    manifest's id once the manifest has been read and validated — so a repo
    that is not a plugin leaves nothing behind, and the on-disk name always
    matches the identity the manifest declares.
    """
    url = url.strip()
    if not _GIT_URL.match(url):
        raise InstallError("plugin URLs must be https git repositories")
    plugins_root.mkdir(parents=True, exist_ok=True)
    staging = plugins_root / ".installing"
    if staging.exists():
        shutil.rmtree(staging)
    try:
        _git(["clone", "--depth", "1", url, str(staging)])
        manifest_path = staging / "plugin.json"
        if not manifest_path.is_file():
            raise InstallError("that repository has no plugin.json at its root")
        manifest = SourceManifest.from_manifest(json.loads(manifest_path.read_text()))
        target = plugins_root / manifest.id
        if target.exists():
            raise InstallError(
                f"a plugin with id {manifest.id!r} is already installed; "
                "update it instead"
            )
        staging.rename(target)
        return manifest
    finally:
        if staging.exists():
            shutil.rmtree(staging, ignore_errors=True)


def _require_git_dir(plugin_dir: Path) -> None:
    if not (plugin_dir / ".git").exists():
        raise InstallError(
            f"{plugin_dir.name} was not installed from git, so it cannot be "
            "updated here — replace the directory by hand"
        )


def check_plugin_update(plugin_dir: Path) -> dict[str, str | bool]:
    """Fetch the plugin's remote and compare manifest versions, touching
    nothing. FETCH_HEAD rather than origin/HEAD because a shallow clone has no
    remote HEAD ref to resolve."""
    _require_git_dir(plugin_dir)
    _git(["fetch", "--depth", "1", "origin"], cwd=plugin_dir)
    try:
        remote_manifest = json.loads(
            _git(["show", "FETCH_HEAD:plugin.json"], cwd=plugin_dir)
        )
    except (InstallError, json.JSONDecodeError):
        return {"available": False, "error": "the remote has no readable plugin.json"}
    current = json.loads((plugin_dir / "plugin.json").read_text()).get("version", "0")
    latest = str(remote_manifest.get("version", "0"))
    return {"current": str(current), "latest": latest, "available": latest != current}


def update_from_git(plugin_dir: Path) -> None:
    """Bring an installed plugin up to its remote. Fetch + hard reset rather
    than pull: a user edit inside the plugin dir should never wedge every
    future update behind a merge conflict — settings live outside it, so
    nothing worth keeping is there."""
    _require_git_dir(plugin_dir)
    _git(["fetch", "--depth", "1", "origin"], cwd=plugin_dir)
    _git(["reset", "--hard", "FETCH_HEAD"], cwd=plugin_dir)


def remove(plugin_dir: Path, plugins_root: Path) -> None:
    """Delete an installed plugin. Refuses anything outside the plugins root,
    which is what makes this callable from an unauthenticated LAN API."""
    resolved = plugin_dir.resolve()
    if resolved.parent != plugins_root.resolve():
        raise InstallError("only plugins in the plugins directory can be removed")
    shutil.rmtree(resolved)


def dev_roots() -> list[Path]:
    """Extra discovery roots from the environment, colon-separated."""
    raw = os.environ.get("SHAKEDOWN_PLUGINS_DIR", "").strip()
    return [Path(p).expanduser() for p in raw.split(os.pathsep) if p]
