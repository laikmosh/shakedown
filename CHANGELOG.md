# Changelog

## 2.0.0 — 2026-08-28

The standalone release. Formerly `gt7-haptics`, a single-game deployment;
now Shakedown, an installable app where games are plugins.

### Added
- **Plugin system for telemetry sources.** A source is a directory with a
  `plugin.json` manifest and one `async def run(context)`; GT7, the simulator
  and the replayer are the three bundled plugins and use nothing a
  third-party plugin cannot. Declared settings render as UI automatically.
  (docs/PLUGINS.md, docs/PROTOCOL.md)
- **Plugin manager** in Settings and on the CLI (`shakedown plugins`):
  install from any https git URL, check/apply updates (manifest-version
  compare against the remote), remove. Plugin settings live outside the
  plugin directory, so updates are non-destructive.
- **Update manager** (Settings → About): lazy release checks against GitHub —
  only when the panel asks, never in the background — with in-place apply for
  pip and git installs and honest instructions for Docker. `--no-update-check`
  disables it.
- **`shakedown` CLI** and pip packaging (`pip install shakedown-haptics`).
  Platform-standard data directories, `--data-dir` to move everything,
  `--profiles` to relocate the tuning file alone.
- Live source switching from the phone, with the boot-time force
  (`--sim`, `--replay`, `--source`) lifted by an explicit UI choice.

### Changed
- **gt-telem (GPL-3.0) replaced** by an in-house Salsa20 implementation
  (~40 lines against the community-documented scheme), making the project
  MIT-licensable — and retiring the threads, and the workarounds for the
  library's shutdown deadlock, along with it. The GT7 source is now pure
  asyncio end to end.
- Server package renamed `server/` → `shakedown/`; tests moved to `tests/`.
- Client branding: Shakedown. localStorage keys and the profile export format
  are unchanged, so existing devices and exports keep working.

### Compatibility
- The pre-2.0 HTTP surface (`/health`, `/ws`, `/tuning`, `/config`) and
  environment names (PS5_IP, SIM, REPLAY_PATH, RECORD_PATH, STALE_SECS,
  SETTINGS_PATH, TUNING_PATH, STATIC_DIR) still work; a legacy
  `config.json` migrates automatically. A Docker deployment upgrades by
  rebuilding the image; the container command is now `shakedown serve`.
