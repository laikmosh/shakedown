"""The Shakedown server: telemetry in from one source plugin, full-state JSON
out over WebSocket, and the management API the phone client drives.

Deliberately stateless about effects and audio-free. It ships telemetry, never
effect parameters — all effect logic and tuning lives in the client, so
changing how the shaker feels never requires touching or redeploying this
process. What DOES live here is everything that must survive the phone: the
active source and its settings, the tuning profiles, the installed plugins,
and knowing whether a newer release exists.

The API has two layers with different stability promises:

* `/health`, `/ws`, `/tuning`, `/config` — the original surface, kept
  shape-compatible so a phone still running a cached pre-plugin build works
  against a new server.
* `/api/…` — the management surface: plugins, settings, updates. Namespaced,
  and plugin-provided routes are further namespaced under `/api/plugins/<id>/`.

No authentication anywhere, in keeping with a LAN-only service driven from a
phone at a racing rig; nothing here can touch files outside the app's own
directories, and the plugin installer accepts only https git URLs.
"""

from __future__ import annotations

import asyncio
import ipaddress
import logging
import os
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import __version__, config, sources
from .hub import Hub
from .recorder import Recorder
from .runner import SourceRunner
from .settings import SettingsStore
from .tuning import TuningStore
from .updates import DEFAULT_REPO, UpdateManager

logging.basicConfig(
    level=os.environ.get("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
)
log = logging.getLogger("shakedown.app")


# Request models live at module scope, not inside create_app: with
# `from __future__ import annotations` every annotation is a string, and
# FastAPI resolves them against the module's namespace — a model defined in
# the factory's local scope silently degrades to a query parameter.
class ConfigUpdate(BaseModel):
    ps5_ip: str


class ActiveSource(BaseModel):
    id: str


class SettingsUpdate(BaseModel):
    values: dict[str, Any]


class InstallRequest(BaseModel):
    url: str


def create_app(cfg: config.Config | None = None) -> FastAPI:
    if cfg is None:
        cfg = config.load()

    hub = Hub()
    store = SettingsStore(
        cfg.settings_path,
        env_plugin_defaults=cfg.env_plugin_settings,
        env_active_source=cfg.source_override,
    )
    tuning = TuningStore(cfg.profiles_path)
    updates = UpdateManager(
        cache_path=cfg.data_dir / "update-check.json",
        repo=os.environ.get("SHAKEDOWN_UPDATE_REPO", "").strip() or DEFAULT_REPO,
        enabled=cfg.update_check,
    )

    plugins, broken = sources.discover([cfg.plugins_dir, *sources.dev_roots()])
    log.info(
        "sources: %s (active: %s)",
        ", ".join(sorted(plugins)) or "none",
        store.active_source,
    )
    runner = SourceRunner(hub, store, cfg, plugins)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        recorder = Recorder(cfg.record_path) if cfg.record_path else None
        if recorder is not None:
            hub.sink = recorder.write
        runner.start()
        try:
            yield
        finally:
            await runner.stop()
            if recorder is not None:
                recorder.close()

    app = FastAPI(title="shakedown", version=__version__, lifespan=lifespan)

    # Plugins may add routes of their own, namespaced under their id. Every
    # discovered plugin gets the call, active or not — a settings-time helper
    # (a scanner, an auth flow) must work before its source is ever started.
    for plugin in plugins.values():
        if plugin.setup is None:
            continue
        try:
            plugin.setup(
                app,
                sources.build_context(
                    plugin,
                    publish=hub.publish,
                    mark_alive=hub.mark_alive,
                    idle_seconds=hub.seconds_since_last_packet,
                    settings=store.plugin_settings(plugin.manifest.id),
                    stale_secs=cfg.stale_secs,
                    data_dir=cfg.data_dir,
                ),
            )
        except Exception:
            log.exception("plugin %r setup() failed; its routes are absent",
                          plugin.manifest.id)

    # -- the original surface --------------------------------------------

    @app.get("/health")
    async def health() -> dict[str, object]:
        idle = hub.seconds_since_last_packet()
        return {
            "connected": idle is not None and idle < 3.0,
            "packets_per_sec": hub.packets_per_sec(),
            "clients": hub.client_count,
            "seconds_since_last_packet": idle,
            "source": runner.active_id,
            "version": __version__,
        }

    def _legacy_config() -> dict[str, object]:
        """The pre-plugin /config response, synthesized from the gt7 plugin's
        settings so a cached phone build keeps working after an upgrade."""
        merged = store.plugin_settings("gt7")
        return {
            "ps5_ip": merged.get("ps5_ip"),
            "source": "stored" if store.value_source("gt7", "ps5_ip") == "stored"
            else "compose",
            "compose_ps5_ip": store.env_default("gt7", "ps5_ip"),
            "mode": "live" if runner.active_id == "gt7" else runner.active_id,
        }

    @app.get("/config")
    async def get_config() -> dict[str, object]:
        return _legacy_config()

    @app.post("/config")
    async def set_config(update: ConfigUpdate) -> dict[str, object]:
        await _put_settings("gt7", {"ps5_ip": update.ps5_ip})
        return _legacy_config()

    @app.delete("/config")
    async def reset_config() -> dict[str, object]:
        store.clear_plugin_value("gt7", "ps5_ip")
        if runner.active_id == "gt7":
            await runner.restart()
        return _legacy_config()

    @app.get("/tuning")
    async def get_tuning() -> dict[str, object]:
        return tuning.read()

    @app.put("/tuning")
    async def put_tuning(document: dict) -> dict[str, object]:
        """Store the phone's effect settings.

        The body is whatever the client considers its tuning state — the server
        does not interpret it, so a new effect or slider never needs a change here.
        """
        try:
            return tuning.write(document)
        except ValueError as exc:
            raise HTTPException(status_code=413, detail=str(exc))
        except OSError as exc:
            log.warning("could not store tuning: %s", exc)
            raise HTTPException(status_code=500, detail="could not store tuning")

    @app.websocket("/ws")
    async def telemetry_socket(websocket: WebSocket) -> None:
        await websocket.accept()
        queue = hub.register()
        log.info("client connected (%d total)", hub.client_count)

        async def push() -> None:
            while True:
                await websocket.send_text(await queue.get())

        async def watch_for_close() -> None:
            # Clients never send anything, so this waits for the disconnect
            # frame. Without it, a phone that leaves while telemetry is stopped
            # — console asleep, which is exactly when it reconnects most —
            # leaves this handler blocked on an empty queue, so its
            # registration is never cleaned up.
            while True:
                if (await websocket.receive())["type"] == "websocket.disconnect":
                    return

        tasks = [asyncio.create_task(push()), asyncio.create_task(watch_for_close())]
        try:
            done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
            for task in done:
                task.result()  # surface anything that is not a clean disconnect
        except (WebSocketDisconnect, asyncio.CancelledError):
            pass
        except Exception as exc:
            log.info("client dropped: %s", exc)
        finally:
            hub.unregister(queue)
            for task in tasks:
                task.cancel()
            log.info("client disconnected (%d remain)", hub.client_count)

    # -- the management surface ------------------------------------------

    @app.get("/api/plugins")
    async def list_plugins() -> dict[str, object]:
        return {
            **runner.status(),
            "forced": store.source_forced,
            "plugins": [
                {
                    **p.as_dict(),
                    "values": {
                        f.key: store.plugin_settings(p.manifest.id).get(f.key)
                        for f in p.manifest.settings
                    },
                    "value_sources": {
                        f.key: store.value_source(p.manifest.id, f.key)
                        for f in p.manifest.settings
                    },
                }
                for p in sorted(plugins.values(), key=lambda p: p.manifest.id)
            ],
            "broken": [{"path": str(b.path), "error": b.error} for b in broken],
        }

    @app.post("/api/plugins/active")
    async def set_active(update: ActiveSource) -> dict[str, object]:
        if update.id not in plugins:
            raise HTTPException(status_code=404, detail=f"no source {update.id!r}")
        store.set_active_source(update.id)
        await runner.restart()
        return runner.status()

    def _plugin_or_404(plugin_id: str) -> sources.LoadedSource:
        plugin = plugins.get(plugin_id)
        if plugin is None:
            raise HTTPException(status_code=404, detail=f"no source {plugin_id!r}")
        return plugin

    def _validated(plugin: sources.LoadedSource, values: dict[str, Any]) -> dict[str, Any]:
        """Check submitted values against the manifest's declared fields.

        Strict about keys: a value for a field the manifest does not declare is
        a client or plugin bug, and storing it silently would hide the bug in a
        JSON file where nobody will look for it.
        """
        fields = {f.key: f for f in plugin.manifest.settings}
        out: dict[str, Any] = {}
        for key, value in values.items():
            field = fields.get(key)
            if field is None:
                raise HTTPException(
                    status_code=400,
                    detail=f"{plugin.manifest.id} declares no setting {key!r}",
                )
            if field.type == "ip":
                try:
                    value = str(ipaddress.ip_address(str(value).strip()))
                except ValueError:
                    raise HTTPException(
                        status_code=400,
                        detail=f"not a valid IP address: {value!r}",
                    )
            elif field.type == "number":
                try:
                    value = float(value)
                except (TypeError, ValueError):
                    raise HTTPException(
                        status_code=400, detail=f"{key} must be a number"
                    )
            elif field.type == "select":
                if value not in field.options:
                    raise HTTPException(
                        status_code=400,
                        detail=f"{key} must be one of {', '.join(field.options)}",
                    )
            else:
                value = str(value)
            out[key] = value
        return out

    async def _put_settings(plugin_id: str, values: dict[str, Any]) -> dict[str, object]:
        plugin = _plugin_or_404(plugin_id)
        try:
            store.update_plugin(plugin_id, _validated(plugin, values))
        except OSError as exc:
            # The value is not applied either — unlike the old single-setting
            # store there is no live half-application to explain away.
            log.warning("could not store settings for %r: %s", plugin_id, exc)
            raise HTTPException(status_code=500, detail="could not save to disk")
        if runner.active_id == plugin_id:
            # The restart IS the notification: sources read settings once.
            await runner.restart()
        return {"saved": True, **runner.status()}

    @app.put("/api/plugins/{plugin_id}/settings")
    async def put_settings(plugin_id: str, update: SettingsUpdate) -> dict[str, object]:
        return await _put_settings(plugin_id, update.values)

    @app.post("/api/plugins/install")
    async def install_plugin(request: InstallRequest) -> dict[str, object]:
        try:
            manifest = await asyncio.to_thread(
                sources.install_from_git, request.url, cfg.plugins_dir
            )
        except sources.InstallError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        # Discovery happens at boot, so the new plugin exists on disk but not
        # in this process. Restarting is the honest unit of reload — sources
        # own sockets and tasks, and pretending otherwise is how half-loaded
        # plugin systems are made.
        return {"installed": manifest.id, "version": manifest.version,
                "restart_required": True}

    @app.get("/api/plugins/{plugin_id}/update")
    async def check_plugin_update(plugin_id: str) -> dict[str, object]:
        plugin = _plugin_or_404(plugin_id)
        if plugin.builtin:
            return {"builtin": True, "available": False,
                    "detail": "bundled plugins update with the app"}
        try:
            return await asyncio.to_thread(sources.check_plugin_update, plugin.path)
        except sources.InstallError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @app.post("/api/plugins/{plugin_id}/update")
    async def update_plugin(plugin_id: str) -> dict[str, object]:
        plugin = _plugin_or_404(plugin_id)
        if plugin.builtin:
            raise HTTPException(status_code=400,
                                detail="bundled plugins update with the app")
        try:
            await asyncio.to_thread(sources.update_from_git, plugin.path)
        except sources.InstallError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        return {"updated": plugin_id, "restart_required": True}

    @app.delete("/api/plugins/{plugin_id}")
    async def remove_plugin(plugin_id: str) -> dict[str, object]:
        plugin = _plugin_or_404(plugin_id)
        if plugin.builtin:
            raise HTTPException(status_code=400, detail="bundled plugins cannot be removed")
        try:
            sources.remove(plugin.path, cfg.plugins_dir)
        except sources.InstallError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        return {"removed": plugin_id, "restart_required": True}

    @app.get("/api/update")
    async def update_status(force: bool = False) -> dict[str, object]:
        return await updates.status(force=force)

    @app.post("/api/update/apply")
    async def apply_update() -> dict[str, object]:
        try:
            return await updates.apply()
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    # -- static client ----------------------------------------------------

    class VersionedStatic(StaticFiles):
        """Static files with the two cache policies a hashed build actually wants.

        Without this, `index.html` goes out carrying an ETag and a Last-Modified
        and no Cache-Control at all — which does not mean "do not cache", it
        means "guess", and browsers guess generously. An iOS home-screen PWA
        guesses most generously of all, so a deploy lands on the server and the
        phone keeps running the build it started with, with no way to tell from
        the outside that anything is stale. That is a genuinely nasty failure:
        the fix looks deployed and is not.

        So the entry point revalidates every load — the ETag makes that nearly
        free, a 304 with no body — while the fingerprinted bundles under
        /assets are immutable by construction and may be kept forever. A new
        build changes their names, so there is nothing to invalidate.
        """

        async def get_response(self, path: str, scope):
            response = await super().get_response(path, scope)
            if path.startswith("assets/"):
                response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
            else:
                response.headers["Cache-Control"] = "no-cache"
            return response

    # Mounted last so it cannot shadow the API. Guarded so the server still
    # runs from a source checkout where the client has not been built.
    if cfg.static_dir.is_dir():
        app.mount("/", VersionedStatic(directory=cfg.static_dir, html=True), name="static")
    else:
        log.warning("no static dir at %s — serving API only", cfg.static_dir)

    return app


# For plain ASGI runners (`uvicorn shakedown.app:app`). The CLI builds its own.
app = create_app()
