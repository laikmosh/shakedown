# Changelog

## 2.2.0 — 2026-09-01

### Added
- **Phase control on every voice**, in the Sound section next to the waveform.
  Degrees, in steps of 5. Inaudible on a voice alone — it decides how voices
  near the same frequency sum at the shaker: in step they reinforce, half a
  turn apart they thin each other out. On the one-shots it also shapes the
  first edge of the hit (90° starts a sine at its crest). Web Audio
  oscillators have no phase input, so off-zero angles synthesize a rotated
  PeriodicWave from the spec's own oscillator series (128 harmonics, level
  invariant under rotation); at 0° the native oscillator is used, so the
  default sound is bit-for-bit what it always was.

## 2.1.0 — 2026-08-30

### Added
- **Crash detection.** The Impact voice now fires on collisions, which the
  suspension-based detector could never see: a wall stops the car without
  moving a wheel. The trigger is a sudden one-frame jump in the body
  acceleration vector — any direction, so head-ons, shunts from behind,
  side-swipes and landings all count — measured from `surge`/`sway`/`heave`
  when the console sends body acceleration and differentiated from road speed
  when it does not. Grip builds in tenths of a g per frame, so ordinary
  driving cannot trip it; a hit is graded by its peak jolt and only a rising
  acceleration magnitude opens one, so letting go of the wall is not a second
  crash. Two new Impact controls (crash trigger, full strength at) and a live
  "crash jolt" readout in the Data tab to set them from a real shunt.

### Changed
- **Screech and Lockup arrive earlier.** Rig-measured retune: the game's
  audible squeal starts well before gross wheelspin, and the old ramps kept
  both voices near-silent through everything short of a spin. Screech now
  triggers at 6% slip (was 7%) and reaches full strength at a 25% slide
  (was 50%); Lockup triggers at 5% (was 8%) and is full at 25% (was 40%),
  which also lets a lateral slide — read as the car outrunning its wheels —
  register at drift angles that used to stay silent.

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
