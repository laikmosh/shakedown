"""Runs exactly one source plugin at a time, and swaps it live.

The contract with plugins is blunt on purpose: `run()` is started, and
cancellation is the only way it is ever asked to stop. Every transition — a
source switch from the UI, a settings edit, shutdown — is therefore the same
operation, cancel-and-maybe-start, and there is no second lifecycle for
plugins to get wrong.

A source that crashes is restarted with a flat delay rather than given up on.
Plugins are expected to supervise their own connections (the GT7 plugin does),
so a crash escaping `run()` is a plugin bug — but the rig belongs to the
person driving, not to the bug, and the last error is kept where the UI can
show it.
"""

from __future__ import annotations

import asyncio
import logging
from contextlib import suppress

from .config import Config
from .hub import Hub
from .settings import SettingsStore
from .sources import LoadedSource, build_context

log = logging.getLogger("shakedown.runner")

#: Pause between restarts of a source whose run() keeps escaping. Long enough
#: not to spin, short enough that a transient bug heals unnoticed.
_CRASH_RESTART_SECS = 5.0


class SourceRunner:
    def __init__(
        self,
        hub: Hub,
        store: SettingsStore,
        cfg: Config,
        plugins: dict[str, LoadedSource],
    ) -> None:
        self._hub = hub
        self._store = store
        self._cfg = cfg
        self._plugins = plugins
        self._task: asyncio.Task | None = None
        self._running_id: str | None = None
        self.last_error: str | None = None

    @property
    def active_id(self) -> str:
        return self._store.active_source

    @property
    def running(self) -> bool:
        return self._task is not None and not self._task.done()

    def start(self) -> None:
        """(Re)start whatever the settings store says is active."""
        plugin = self._plugins.get(self.active_id)
        if plugin is None:
            # A stored id whose plugin was removed, or a typo in --source.
            # Keep the server up — the plugin manager UI is how this gets fixed.
            self.last_error = f"no source plugin with id {self.active_id!r}"
            log.warning("%s; telemetry is stopped until one is chosen", self.last_error)
            return
        self._running_id = plugin.manifest.id
        self._task = asyncio.create_task(
            self._supervise(plugin), name=f"source:{plugin.manifest.id}"
        )

    async def _supervise(self, plugin: LoadedSource) -> None:
        context = build_context(
            plugin,
            publish=self._hub.publish,
            mark_alive=self._hub.mark_alive,
            idle_seconds=self._hub.seconds_since_last_packet,
            settings=self._store.plugin_settings(plugin.manifest.id),
            stale_secs=self._cfg.stale_secs,
            data_dir=self._cfg.data_dir,
        )
        log.info("source %r starting", plugin.manifest.id)
        self.last_error = None
        while True:
            try:
                await plugin.run(context)
                # run() returning at all is a contract breach, if a gentle one.
                self.last_error = "the source returned instead of running forever"
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                self.last_error = str(exc) or type(exc).__name__
                log.exception("source %r crashed; restarting in %.0fs",
                              plugin.manifest.id, _CRASH_RESTART_SECS)
            await asyncio.sleep(_CRASH_RESTART_SECS)

    async def stop(self) -> None:
        task, self._task = self._task, None
        self._running_id = None
        if task is not None:
            task.cancel()
            with suppress(asyncio.CancelledError, Exception):
                await task

    async def restart(self) -> None:
        """Apply whatever changed — the active source, or its settings."""
        await self.stop()
        self.start()

    def status(self) -> dict[str, object]:
        return {
            "active": self.active_id,
            "running": self.running,
            "error": self.last_error,
        }
