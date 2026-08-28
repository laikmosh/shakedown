"""Version-sync test.

The version lives in one authoritative place — `shakedown/__init__.py` — and
everything else must agree with it: pyproject reads it dynamically (so it
cannot drift), but the client's package.json and the bundled plugins' manifests
are plain files that CAN. A release where the settings panel says one number
and pip says another is the kind of bug nobody files and everybody distrusts,
so drift fails the suite instead.
"""

from __future__ import annotations

import json
from pathlib import Path

from shakedown import __version__

_ROOT = Path(__file__).resolve().parents[1]


def test_client_package_json_matches():
    package = json.loads((_ROOT / "client" / "package.json").read_text())
    assert package["version"] == __version__, (
        f"client/package.json says {package['version']}, "
        f"shakedown/__init__.py says {__version__}"
    )


def test_bundled_plugin_manifests_match():
    """Bundled plugins ship inside the app, so their version IS the app's.
    Third-party plugins version independently; these three do not."""
    for manifest_path in sorted(
        (_ROOT / "shakedown" / "sources" / "builtin").glob("*/plugin.json")
    ):
        manifest = json.loads(manifest_path.read_text())
        assert manifest["version"] == __version__, (
            f"{manifest_path} says {manifest['version']}, "
            f"shakedown/__init__.py says {__version__}"
        )


if __name__ == "__main__":
    passed = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            passed += 1
            print(f"ok - {name}")
    print(f"\n{passed} passed")
