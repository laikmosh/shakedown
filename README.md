# Shakedown

Game telemetry in, bass-shaker audio out — synthesized on your phone.

A game (Gran Turismo 7 out of the box) streams telemetry to a small server on
your computer; your phone opens a web app that turns it into tactile audio for
a bass shaker, live, with every effect tunable from the seat. The phone's
headphone output feeds a little amp, the amp feeds a shaker bolted to your rig,
and nothing else is required — no sound card, no DSP box, no cable run across
the room.

```
game console  --UDP 60Hz-->  your computer  --WebSocket-->  your phone
                            [decrypt + parse]              [Web Audio synth]
                                                                  |
                                                          USB-C -> 3.5mm
                                                                  |
                                                    amplifier -> bass shaker
```

Games are **plugins**: a telemetry source is a small Python module with a
manifest, and everything else — the twelve voices, the tuning UI, profiles,
zones, the limiter — is game-agnostic. GT7 is the bundled reference source;
[docs/PLUGINS.md](docs/PLUGINS.md) is the guide to adding another game.

## The twelve voices

Each voice is driven by something the telemetry actually says:

| Voice | Driven by | On by default |
| --- | --- | --- |
| **Engine** | revs, mapped through the band the car is really driven in | yes |
| **Road** | suspension movement across all four wheels, weighted by surface | yes |
| **Impacts** | one wheel's suspension crossing a threshold — kerbs | yes |
| **Shift** | gear engagement, up and down told apart | yes |
| **Screech** | wheels outrunning the car — wheelspin | yes |
| **Lockup** | the car outrunning the wheels — braking | yes |
| **Push** | the car rotating less than the steering asked for | yes † |
| **Slide** | the car rotating more than the steering asked for | yes † |
| **Brake** | deceleration in g | yes |
| **Limiter** | revs against the car's own limit | yes |
| **Assist** | the TCS / ASM flags | yes |
| **Turbo** | boost collapsing when the throttle shuts | yes |

† needs the game to report a steering angle (GT7 1.42 or newer).

Every one of them is tonal — oscillators, with level and envelope doing the
expressive work. That is not a stylistic choice: a shaker has a pronounced
resonance peak and very little output away from it, so anything broadband (a
filtered noise burst, say) puts most of its energy where the transducer cannot
move and simply is not felt. Character comes from the envelope, not the
spectrum.

**Every default is measured, never reasoned**, and that rule decides how
anything new gets added. The shipped tuning is the complete working setup from
the reference rig — a seat shaker resonant around 32 Hz, calibrated over real
GT7 laps — because every default this project ever picked by reasoning turned
out wrong on contact with a real lap. An effect that fires constantly is worse
than one that never fires: it is felt as noise, and it drowns the ones that
are right. The thresholds that depend on *your* hardware and *your* driving —
road texture, impacts, slip — each have a calibrate-from-driving flow and a
live readout in the Data tab to re-fit them to your rig in seconds.

## Install

You need Python 3.11+ on the machine that will receive telemetry (any Mac,
Linux box, Windows PC, or NAS on the same network as the console):

```sh
pipx install shakedown-haptics        # or: pip install shakedown-haptics
shakedown
```

Or run it with Docker — the image serves on 8091 and needs the telemetry UDP
port reachable, so host networking is the easy road:

```sh
docker build -t shakedown .
docker run -d --network host -v shakedown-data:/data shakedown
```

Or from a source checkout (see [CONTRIBUTING.md](CONTRIBUTING.md) for the
client build):

```sh
git clone https://github.com/laikmosh/shakedown && cd shakedown
pip install -e . && (cd client && npm install && npm run build)
cp -R client/dist shakedown/static
shakedown
```

Settings, tuning profiles, plugins and recordings live in one data directory —
`~/Library/Application Support/shakedown` on macOS, `~/.local/share/shakedown`
on Linux, `%APPDATA%\shakedown` on Windows — movable wholesale with
`--data-dir`. The profiles file alone can live somewhere else again
(`--profiles /path/to/profiles.json`), which is the thing to point at a synced
folder if your tunings should follow you between machines.

## Quick start (GT7)

1. **Give the PS5 a DHCP reservation** and set its address from the phone —
   Settings (⚙) → Gran Turismo 7 → PlayStation IP address. An address is
   required: the console only streams to whoever heartbeats it, and Shakedown
   never scans your network looking for one.

2. **Check it is receiving.** Start GT7 and drive; `packets_per_sec` should sit
   near 60:
   ```sh
   curl -s localhost:8091/health
   # {"connected":true,"packets_per_sec":60.1,...}
   ```

3. **Set the phone up.** Open `http://<computer-ip>:8091` in the phone's
   browser, then add it to the home screen. Launch it from there, plug
   USB-C → 3.5 mm into the amp's AUX input, and tap **Start** (iOS only begins
   audio from a tap). Keep the page foregrounded — browsers suspend audio when
   it is backgrounded or the phone locks.

4. **Tune it to your shaker.** Start with the resonance sweep, then work
   through [docs/TUNING.md](docs/TUNING.md) — everything is live from the
   phone, every voice can be test-fired while parked, and the two thresholds
   that cannot be guessed have calibrate-from-driving flows.

No PS5 yet? `shakedown --sim` synthesizes telemetry that exercises every
voice, which is also how the client is developed.

## Sources and the plugin manager

Settings (⚙) lists every installed telemetry source; tap one to switch to it or
to edit its settings. The three bundled ones are **Gran Turismo 7** (live
console), **Simulator** (synthetic laps), and **Replay** (a recorded session,
looped — capture one with `--record lap.jsonl`, replay it forever).

**Add a game…** installs a source plugin from a git URL — any https repository
with a `plugin.json` at its root. Plugins are updated and removed from the same
panel, or headlessly:

```sh
shakedown plugins list
shakedown plugins install https://github.com/someone/shakedown-plugin-example
shakedown plugins update example
```

A plugin's settings live outside its directory, so updating or reinstalling a
plugin never loses your configuration. Loading plugins requires a server
restart — they own sockets and background tasks, and restart is the one honest
reload.

Writing one is deliberately small: a manifest, and one `async def run(context)`
that publishes telemetry frames. [docs/PLUGINS.md](docs/PLUGINS.md) walks
through it; [docs/PROTOCOL.md](docs/PROTOCOL.md) defines the frames; the
bundled GT7 source is the reference implementation.

## Updates

Settings → About shows the installed version and checks for releases **only
when that panel asks** — never in the background — and can apply the update in
place for pip and git installs (Docker users pull the new image). Turn even
the panel's check off with `--no-update-check`.

## Two shakers, two phones

Every voice has a channel (both / left / right), and a second phone is a second
shaker: the server fans out to any number of clients, each synthesizes locally,
and a **zone** setting says which voices each device plays — engine under the
seat, impacts on the pedal tray. Both read the same telemetry, so they cannot
drift apart. Profiles travel between devices (they are stored on the server);
the zone deliberately stays per-device. *Tune → Profiles → Share or import…*
moves tunings between people — importing only ever adds, so pasting a
stranger's tuning can never cost you your own.

## Architecture, in one paragraph

Audio is synthesized on the phone and never streamed, so network jitter
degrades imperceptibly instead of as dropouts. The server ships telemetry, not
effect parameters, so retuning never touches it. Every packet carries complete
state plus a sequence number, so a dropped packet costs ~16 ms rather than a
missed thump. The server never interprets a game's flags — raw readings ship,
and the client decides, with the Data tab showing the evidence. Each of these
is load-bearing; [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains why
undoing any of them quietly ruins the feel.

## Developing

```sh
pip install -e . && pip install pytest
python -m pytest tests/                  # server: packets, crypto, plugins, stores
cd client && npm install
npm test                                 # client: detectors, audio graph, sharing
npm run dev -- --host                    # live client against a running server
```

`shakedown --sim` gives the client something to play. See
[CONTRIBUTING.md](CONTRIBUTING.md) for the layout, the documentation
conventions (they are load-bearing here), and the release process.

## License

MIT. The GT7 decryption is implemented in-house against the community-documented
scheme (see `shakedown/sources/builtin/gt7/crypto.py`), so there are no copyleft
dependencies.
