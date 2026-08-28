# Contributing

Contributions are welcome — new game plugins most of all (those usually live
in their own repositories, see [docs/PLUGINS.md](docs/PLUGINS.md); this file
is about the core).

## Setup

Server (Python 3.11+):

```sh
python3 -m venv .venv && . .venv/bin/activate
pip install -e . && pip install pytest
```

Client (Node 20+):

```sh
cd client && npm install
```

Run it during development:

```sh
shakedown --sim --data-dir ./data      # synthetic telemetry, state kept local
cd client && npm run dev -- --host     # live client, proxying to the server
```

The dev server proxies to `localhost:8091`; set `SHAKEDOWN_SERVER=host:port`
if your server runs elsewhere. Open the dev URL on a real phone — the audio
path, the wake-lock fallback and the home-screen behaviour only exist there.

For a full production-shaped run, build the client into the package:

```sh
(cd client && npm run build) && rm -rf shakedown/static && cp -R client/dist shakedown/static
shakedown --sim
```

## Tests

```sh
python -m pytest tests/        # or, with no pytest: python -m tests.test_packet etc.
cd client && npm test
```

Both suites are dependency-light on purpose: the server tests run with plain
asserts, the client tests with `node --test` against DOM stubs. Anything that
guards a feel-level behaviour gets a comment saying which failure it prevents —
read a few before writing one.

What the suites will not forgive:

- **Wire-protocol drift.** `tests/test_wire.py` pins every field an effect is
  mapped from, the omit-don't-zero rule, and the payload size budget. Adding a
  field is a decision; make it in [docs/PROTOCOL.md](docs/PROTOCOL.md) in the
  same change.
- **Version drift.** The version lives in `shakedown/__init__.py` and
  `tests/test_versions.py` makes `client/package.json` and the bundled plugin
  manifests agree with it. Bump all of them together (they are four one-line
  edits, and the test names each one it finds stale).

## The documentation culture

This codebase documents *why*, not *what* — module docstrings explain the
decisions and the failures that forced them, and several of them are the only
record of an outage that would otherwise be re-earned. When you change
behaviour, update the story around it; when you make a decision a future
reader could plausibly undo, write down what breaks if they do. A PR that
deletes reasoning to save lines will be asked to put it back.

Comment style: complete sentences, aimed at the next reader, stating the
constraint the code cannot state itself. No comments that narrate the line
below them.

## What gets accepted

- Bug fixes with a test that fails before and passes after.
- New voices — read the defaults rule in the README first: every shipped
  default is measured on a real rig, never reasoned ("every default picked by
  reasoning rather than measurement has turned out wrong on contact with a
  real lap"). A new voice whose threshold cannot be known in advance needs a
  calibration flow and a Data-tab readout, and its default values need a lap
  behind them.
- Core changes that keep the seams: the server ships telemetry and never
  interprets it; the client judges capability by field presence; plugins get
  nothing the bundled ones do not use.
- Game support as separate plugin repositories, linked from the README once
  they work.

Open an issue before large changes — the issue tracker is the design record.

## Releasing (maintainers)

1. Bump `shakedown/__init__.py`, `client/package.json`, and the three bundled
   `plugin.json` files; run both test suites.
2. Update `CHANGELOG.md`.
3. Build: `(cd client && npm run build) && rm -rf shakedown/static && cp -R client/dist shakedown/static && python -m build`.
4. Tag `v<version>`, push, create a GitHub release (the update manager reads
   the releases API — the tag and its notes are what users see in Settings →
   About), upload to PyPI: `twine upload dist/*`.
