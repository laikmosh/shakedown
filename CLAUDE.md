# Shakedown — working brief

User-facing docs live in README.md and docs/; this file is the working brief
for agents and contributors: the invariants that are load-bearing, and the
gotchas that are not visible from the code alone.

## Golden rules

1. **The server ships telemetry, never effect parameters.** The tuning
   document is an opaque blob (`tuning.py` enforces only "JSON object, sane
   size"). Adding an effect or slider is a client-only change; if a server
   change seems needed for one, the design is wrong.
2. **Omit, never zero.** A wire frame includes a field only when the game
   measured it. `tests/test_wire.py` pins this; docs/PROTOCOL.md rule 2
   explains why zeros are lies the client acts on.
3. **Plugins get nothing the bundled ones don't use.** gt7/sim/replay load
   through the same manifest + `run(context)` path as a user plugin
   (`sources/__init__.py`). Adding a private hook for a bundled plugin breaks
   the API's honesty — grow `SourceContext` instead.
4. **Cancel-and-restart is the only source lifecycle.** Settings changes
   restart the active source; there is no watch/reload channel, and sources
   read settings once at the top of `run()`. Do not add a second lifecycle.
5. **Restart is the unit of plugin (re)load.** Install/update/remove touch
   disk only; discovery happens at boot. Hot reload of things that own
   sockets is how half-loaded plugin systems are made.
6. **Version lives in `shakedown/__init__.py` only.** pyproject reads it
   dynamically; `tests/test_versions.py` forces client/package.json and the
   bundled plugin manifests to match. Bump all together.
7. **Every default is measured, not reasoned.** The shipped tuning in
   `client/src/lib/defaults.js` IS the reference rig's working setup (baked
   from a live rig 2026-08-28; all twelve voices on, revlimit on `flag`).
   History says every reasoned default was wrong on contact with a real lap —
   so retune defaults from a rig, never from an armchair, and keep
   `defaults.test.js`'s invariants passing.

## Environment gotchas

- **FastAPI + `from __future__ import annotations`:** request models must be
  defined at module scope in app.py. A model defined inside `create_app`
  silently degrades to a query parameter (annotations are strings, resolved
  against module globals). This bit us; there is a comment at the definition
  site.
- **udp/33740 on dev machines:** anything that binds the real GT7 port can
  collide with a live deployment or a VM's port-forward on the same machine.
  Tests patch `TELEMETRY_PORT` to a spare port; keep doing that.
- **iOS PWA caching:** `VersionedStatic` in app.py serves index.html
  `no-cache` and hashed assets immutable. Without it, phones keep running
  stale builds with no way to tell from outside. Don't "simplify" it away.
- **localStorage keys and the profile export tag keep their historical `gt7`
  names** (`gt7.params`, `gt7-haptics/profiles`): renaming them orphans every
  existing device's local state and breaks old exports. Branding is
  skin-deep on purpose.
- **Legacy surface:** `/config` (GET/POST/DELETE) and the old env names
  (PS5_IP, SIM, REPLAY_PATH, RECORD_PATH, STALE_SECS, SETTINGS_PATH,
  TUNING_PATH, STATIC_DIR) are kept so pre-2.0 deployments and cached phone
  builds upgrade without edits. They delegate to the plugin-era paths; keep
  them thin, don't grow them.
- **The settings file migrates in memory only** (`settings.py`): a legacy
  `{"ps5_ip": …}` document is rewritten on first save, staying rollback-safe
  until then.

## Key paths

| Path | Note |
| --- | --- |
| `shakedown/sources/api.py` | THE plugin contract — changes here are API changes |
| `shakedown/sources/builtin/gt7/` | reference plugin; docs point people at it in file order |
| `shakedown/runner.py` | one active source; crash restart with flat delay |
| `client/src/lib/session.svelte.js` | the hot path — one function per frame, keep it allocation-light and out of reactive state |
| `client/src/lib/defaults.js` | every tuning value and which voices ship on |
| `docs/PROTOCOL.md` + `tests/test_wire.py` | the same contract in prose and asserts — change together |

## In this monorepo (delete this section on extraction)

This directory lives inside `~/Desktop/repos.noSync/homebridge` but is untracked by that repo —
it is extraction-ready. The private deployment (Lima VM, host networking,
sync script) is documented in the parent repo's CLAUDE.md; nothing in THIS
directory may reference that infrastructure, so the directory can become the
public repository as-is.
