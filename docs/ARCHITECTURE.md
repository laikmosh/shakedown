# Architecture

Why the project is split the way it is. Each of these decisions is deliberate,
and undoing one will quietly ruin the feel — this file exists so nobody has to
rediscover that the hard way.

## The split

```
game ──UDP──> source plugin ──frames──> hub ──WebSocket──> phone client
              (per-game)               (core)             (all effects, all audio)
```

- **Audio is synthesized on the phone, never streamed.** Streaming PCM over
  WiFi needs a 50–150 ms jitter buffer. Shipping parameters instead means
  network jitter degrades invisibly rather than as dropouts. This is the
  entire point of the project.
- **The server does no effect mapping.** It ships telemetry, not effect
  parameters, so retuning how the rig feels never involves a redeploy. The
  tuning document the client stores on the server is an opaque blob the server
  never reads — adding an effect or a slider is a client-only change.
- **No jitter buffer on the client.** It would trade variable latency for
  constant latency, which is the wrong direction for haptics.
- **No event messages.** Every frame carries complete state plus a monotonic
  `seq`, and the client finds transitions by comparing consecutive frames. A
  dropped packet then costs one frame of detection delay instead of a silently
  missed thump.
- **The server never interprets a flag.** Whether GT7's rev-limit bit means
  the limiter or the shift light is genuinely unsettled — so it ships raw and
  the client decides, with the Data tab showing the bit live. Deciding on the
  server would bake a guess into the one place where changing it costs a
  redeploy. This generalizes to every game: raw readings over decisions, at
  the protocol level (see [PROTOCOL.md](PROTOCOL.md)).
- **Channel routing is two gains, not a panner.** A `StereoPanner` uses an
  equal-power law, so "centre" is −3 dB per side. For two shakers that is a
  quiet lie — each should get the whole signal — and for a one-shaker rig it
  throws away half the power for nothing. Here `both` is exactly 1.0 into each
  side.
- **A second phone is a second shaker.** The hub fans out to any number of
  clients and each synthesizes everything locally, so a *zone* — one setting
  per device, one per voice — splits the rig across phones with no way for
  them to drift apart, because both read the same telemetry.
- **Balance is measured against the car, not against a textbook.** Every real
  car understeers somewhat, all the time, so a kinematic reference would
  report a permanent push. The neutral reference is learned from your own
  steady cornering, which also absorbs the steering ratio. Silent until it has
  been learned.

## Sources are plugins

A source plugin owns everything game-specific: the connection, the decryption
if any, the parsing, and its own supervision (reconnects, watchdogs, format
negotiation). The core owns everything after `publish()`: fan-out, recording,
the management API, the client. The contract is one coroutine and a context
object — [PLUGINS.md](PLUGINS.md) — and the bundled GT7 plugin uses nothing a
third-party plugin cannot, which is the property that keeps the API honest.

Exactly one source runs at a time, supervised by `runner.py`; cancel-and-restart
is the only lifecycle operation, applied identically for a source switch, a
settings change, and shutdown. Plugins that crash are restarted with a flat
delay and their last error is surfaced in the UI.

## The hub

`hub.py` serializes each frame once and fans out through depth-1 latest-wins
queues: a client that falls behind wants the newest frame, never a backlog.
The queue is only a partial defence — measured on this stack, ~600 frames
accumulate downstream of it during a 10s stall, past where the server can drop
them — so the client watches whether packet time advances faster than the wall
clock and holds one-shot effects while a backlog drains. A hiccup never
replays seconds-old thumps.

## The client

`client/src/lib/session.svelte.js` is the whole hot path: one function per
frame, no queues, no timers. Detectors and derived signals
(`detect.js`, `slip.js`, `balance.js`) feed the audio graph
(`audio/graph.js`: buses, ducking, channel routing, gate, limiter, meters).

Eight of the twelve voices are instances of three factories rather than
hand-written modules — a *sustained* voice (a held ADSR tone tracking a
condition), a *pulsed* one (a chopped tone — an intervention), and a *shot* (a
percussive burst). The engine, impacts and the test tone keep their own files.
Twelve bespoke modules would be twelve copies of the same envelope drifting
apart.

Capability is judged by field presence, not by version or format tags: a voice
whose input fields are absent from the stream stays silent and says why. That
rule is what lets one client serve every game plugin unchanged.

## The stores

Two files, both atomic-write (tmp + rename), both under the data directory:

- `config.json` (`settings.py`) — the active source and each plugin's values,
  keyed by plugin id, stored outside plugin directories so plugin updates are
  non-destructive. Stored values win over environment defaults, so an edit
  made from the rig survives a restart of a compose deployment.
- `tuning.json` (`tuning.py`) — the client's profiles, opaque to the server,
  independently relocatable (`--profiles`) because a profile collection is the
  thing worth putting in a synced folder.

## Layout

| Path | What it is |
| --- | --- |
| `shakedown/app.py` | FastAPI: /health, /ws, /tuning, legacy /config, /api/* |
| `shakedown/runner.py` | one active source, cancel-and-restart lifecycle |
| `shakedown/hub.py` | WebSocket fan-out, latest-wins per client |
| `shakedown/settings.py` | active source + per-plugin values |
| `shakedown/tuning.py` | profile storage, opaque blob |
| `shakedown/updates.py` | lazy release checks, channel-aware apply |
| `shakedown/sources/` | plugin contract (`api.py`), discovery + git install |
| `shakedown/sources/builtin/` | gt7, sim, replay — the bundled plugins |
| `client/src/lib/session.svelte.js` | telemetry → audio, the whole hot path |
| `client/src/lib/detect.js` | transition detectors, derived signals |
| `client/src/lib/audio/graph.js` | buses, ducking, routing, gate, limiter |
| `client/src/components/SourcePanel.svelte` | the plugin manager UI |
