"""Plugin discovery tests: bundled plugins load, user plugins load, broken
plugins are quarantined rather than fatal, and identity comes from the
manifest, never the directory name.
"""

from __future__ import annotations

import json
import textwrap
from pathlib import Path

from shakedown.sources import discover
from shakedown.sources.api import SettingField, SourceManifest


def _write_plugin(root: Path, dirname: str, manifest: dict, source_py: str) -> Path:
    plugin = root / dirname
    plugin.mkdir(parents=True)
    (plugin / "plugin.json").write_text(json.dumps(manifest))
    (plugin / "source.py").write_text(textwrap.dedent(source_py))
    return plugin


def test_the_three_bundled_plugins_discover(tmp_path):
    found, broken = discover([tmp_path])
    assert set(found) >= {"gt7", "sim", "replay"}
    assert broken == []
    assert all(found[p].builtin for p in ("gt7", "sim", "replay"))
    # The gt7 manifest declares its one setting, which is what the UI renders.
    assert [f.key for f in found["gt7"].manifest.settings] == ["ps5_ip"]


def test_user_plugins_load_and_dir_name_is_cosmetic(tmp_path):
    _write_plugin(
        tmp_path,
        "some-cloned-repo-main",       # the directory a git clone would leave
        {"id": "demo_game", "name": "Demo", "version": "0.1.0"},
        """
        async def run(context):
            pass
        """,
    )
    found, broken = discover([tmp_path])
    assert broken == []
    assert "demo_game" in found, "identity must come from the manifest id"
    assert not found["demo_game"].builtin


def test_a_broken_plugin_is_reported_not_fatal(tmp_path):
    _write_plugin(
        tmp_path,
        "broken",
        {"id": "broken_one", "name": "Broken", "version": "0.1.0"},
        """
        def run(context):     # not async: refuse it, loudly
            pass
        """,
    )
    found, broken = discover([tmp_path])
    assert "broken_one" not in found
    assert len(broken) == 1 and "async def run" in broken[0].error
    assert "gt7" in found, "one bad download must not take the rig down"


def test_a_later_root_shadows_an_earlier_one(tmp_path):
    """A development checkout (SHAKEDOWN_PLUGINS_DIR) wins over an install,
    and both win over a bundled plugin of the same id."""
    installed, dev = tmp_path / "installed", tmp_path / "dev"
    for root, version in ((installed, "1.0.0"), (dev, "2.0.0")):
        _write_plugin(
            root,
            "thing",
            {"id": "thing", "name": "Thing", "version": version},
            "async def run(context):\n    pass\n",
        )
    found, _ = discover([installed, dev])
    assert found["thing"].manifest.version == "2.0.0"


def test_manifest_validation_refuses_what_the_ui_cannot_render(tmp_path):
    try:
        SettingField.from_manifest({"key": "x", "type": "checkbox"})
        raise AssertionError("unknown setting types must be refused at load")
    except ValueError:
        pass
    try:
        SettingField.from_manifest({"key": "x", "type": "select"})
        raise AssertionError("a select with no options must be refused")
    except ValueError:
        pass
    try:
        SourceManifest.from_manifest({"id": "has spaces!"})
        raise AssertionError("ids namespace routes and files; junk must be refused")
    except ValueError:
        pass


if __name__ == "__main__":
    import sys
    import tempfile
    import traceback

    failures = 0
    for name, fn in sorted(globals().items()):
        if not name.startswith("test_") or not callable(fn):
            continue
        with tempfile.TemporaryDirectory() as tmp:
            try:
                fn(Path(tmp))
                print(f"  ok   {name}")
            except Exception:
                failures += 1
                print(f"  FAIL {name}")
                traceback.print_exc()
    print(f"\n{'all passed' if not failures else f'{failures} failed'}")
    sys.exit(1 if failures else 0)
