# Writing a source plugin

A source plugin teaches Shakedown a new game. It is a directory — its own git
repository, by convention named `shakedown-plugin-<game>` — holding two files:

```
shakedown-plugin-example/
├── plugin.json     # the manifest: identity, description, declared settings
└── source.py       # async def run(context): publish telemetry forever
```

Anything else in the directory is yours. The directory's *name* is cosmetic
everywhere: identity comes from the manifest's `id`, which namespaces the
plugin's settings, its routes, and its entry in the UI.

The bundled GT7 plugin (`shakedown/sources/builtin/gt7/`) is the reference
implementation — read it in order: `plugin.json`, `source.py` (lifecycle and
recovery), `packet.py` (a game's structs → the wire protocol), `crypto.py`
(the one GT7-specific obstacle). The `sim` plugin is the minimal example.

## The manifest

```json
{
  "id": "example",
  "name": "Example Racing",
  "version": "0.1.0",
  "game": "Example Racing (PC)",
  "description": "Live telemetry over the game's UDP output.",
  "author": "you",
  "settings": [
    {
      "key": "host",
      "label": "Game PC address",
      "type": "ip",
      "required": true,
      "placeholder": "192.168.1.60",
      "help": "Where the game runs. Shown under the field in the settings UI."
    }
  ]
}
```

* `id` — snake_case, alphanumeric. Canonical everywhere.
* `version` — semver, yours. It drives update checks: the plugin manager
  compares the installed manifest against your repository's, so **every
  released change needs a version bump**.
* `settings` — declarative; the host renders the form, validates the types,
  and stores the values. Field `type` is one of `string`, `ip`, `number`,
  `path`, `select` (with `options`); optional `help`, `placeholder`,
  `required`, `default`. Values are stored OUTSIDE your directory, keyed by
  your id — an update or reinstall of the plugin never touches them, so never
  write configuration into your own directory.

## The entry point

```python
from shakedown.sources.api import SourceContext

async def run(ctx: SourceContext) -> None:
    host = str(ctx.settings.get("host") or "").strip()
    if not host:
        ctx.log.info("no address configured — waiting for settings")
        while True:
            await asyncio.sleep(3600)   # the host restarts run() when settings change

    while True:                          # supervise your own connection
        try:
            await _session(ctx, host)
        except asyncio.CancelledError:
            raise                        # shutdown/switch — always let this out
        except Exception as exc:
            ctx.log.warning("connection lost (%s); retrying", exc)
            await asyncio.sleep(2)
```

The lifecycle contract is blunt: `run()` is started when your plugin is the
active source, and **cancellation is the only way it is ever asked to stop** —
on shutdown, on a source switch, and after any settings change (it is then
started again with the new values, which is why settings are read once at the
top and never watched). Loop forever, recover from your own failures, and let
`CancelledError` propagate.

Everything you may touch is on the context:

| Member | What it is |
| --- | --- |
| `ctx.publish(fields)` | ship one wire-protocol frame — see [PROTOCOL.md](PROTOCOL.md) |
| `ctx.mark_alive()` | start the staleness clock without publishing; call when a connection is (re)established |
| `ctx.idle_seconds()` | seconds since the last published frame — compare against `ctx.stale_secs` for your watchdog |
| `ctx.settings` | your saved settings, merged over your manifest defaults |
| `ctx.stale_secs` | how long silence may last before you should rebuild the connection |
| `ctx.log` | a logger namespaced to your plugin |
| `ctx.data_dir` | a directory for your persistent state — outside your plugin dir, so updates keep it |
| `ctx.load_sibling("name")` | import `name.py` from beside your source.py, namespaced to your plugin (two plugins can both ship `util.py` without colliding) |

Run on the event loop and stay there: no threads unless the game's SDK forces
them (and then marshal back with `loop.call_soon_threadsafe`), no blocking I/O
in the hot path. The GT7 plugin does everything — sockets, decryption, parsing,
supervision — in pure asyncio, and it is the proof the contract needs nothing
more.

### Optional: extra routes

```python
def setup(app, ctx):                       # called at boot for every plugin
    @app.get("/api/plugins/example/scan")  # ALWAYS under /api/plugins/<your-id>/
    def scan():
        ...
```

`setup` runs for every discovered plugin, active or not, so settings-time
helpers (a scanner, an auth flow) work before your source ever starts. The
route namespace is a hard convention — it is the guarantee plugins cannot
collide with the core API or each other.

## Developing and shipping

Point the server at your working copy without installing it:

```sh
SHAKEDOWN_PLUGINS_DIR=/path/to/your-plugins-parent-dir shakedown --source example
```

(The variable names a directory *containing* plugin directories, and it wins
over an installed copy of the same id, so you can develop against a machine
that also has the released version.)

Test against recorded data rather than a live game: run once with
`--record lap.jsonl` while your source is active, then develop against
`shakedown --replay lap.jsonl`. Keep a recording with the interesting events
in it — the GT7 workflow of "capture a lap with kerbs and full-throttle
shifts" applies to any game.

Users install your plugin from its git URL — Settings → Add a game…, or
`shakedown plugins install https://github.com/you/shakedown-plugin-example` —
and update it from the same places. That means:

* `plugin.json` must sit at the repository root.
* A release is a push with a version bump; there is no registry to publish to.
* Your README is your store page. Say what game, what platforms, and which
  optional wire-protocol blocks you send (that is what decides which voices
  work).

Loading, updating and removing all take a server restart; the UI says so, and
your docs should not promise otherwise.
