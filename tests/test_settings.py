"""Tests for the settings store: precedence, migration, and not losing data.

The precedence rule — stored beats environment — is what lets an edit made
from the phone survive a restart of a compose deployment that still sets
PS5_IP. Get it backwards and the UI silently reverts people's changes.
"""

from __future__ import annotations

import json
from pathlib import Path

from shakedown.settings import SettingsStore


def test_stored_value_beats_environment_default(tmp_path):
    store = SettingsStore(
        tmp_path / "config.json",
        env_plugin_defaults={"gt7": {"ps5_ip": "10.0.0.1"}},
    )
    assert store.plugin_settings("gt7")["ps5_ip"] == "10.0.0.1"
    assert store.value_source("gt7", "ps5_ip") == "environment"

    store.update_plugin("gt7", {"ps5_ip": "10.0.0.2"})
    assert store.plugin_settings("gt7")["ps5_ip"] == "10.0.0.2"
    assert store.value_source("gt7", "ps5_ip") == "stored"

    store.clear_plugin_value("gt7", "ps5_ip")
    assert store.plugin_settings("gt7")["ps5_ip"] == "10.0.0.1"


def test_legacy_single_plugin_file_is_migrated(tmp_path):
    """The pre-plugin era stored a bare {"ps5_ip": …}; a data directory from
    then must upgrade in place, keeping the address."""
    path = tmp_path / "config.json"
    path.write_text(json.dumps({"ps5_ip": "192.168.1.50"}))
    store = SettingsStore(path)
    assert store.plugin_settings("gt7")["ps5_ip"] == "192.168.1.50"
    assert store.value_source("gt7", "ps5_ip") == "stored"


def test_active_source_defaults_and_persists(tmp_path):
    path = tmp_path / "config.json"
    store = SettingsStore(path)
    assert store.active_source == "gt7", "the plugin this project was born from"
    store.set_active_source("sim")
    assert SettingsStore(path).active_source == "sim", "the choice survives a restart"


def test_boot_force_wins_until_the_user_chooses(tmp_path):
    """--source / SIM=1 exist for development and compose; a deliberate switch
    from the UI is newer information and lifts the force for this process."""
    path = tmp_path / "config.json"
    SettingsStore(path).set_active_source("gt7")
    store = SettingsStore(path, env_active_source="sim")
    assert store.active_source == "sim"
    assert store.source_forced is True
    store.set_active_source("replay")
    assert store.active_source == "replay"
    assert store.source_forced is False


def test_settings_survive_per_plugin(tmp_path):
    path = tmp_path / "config.json"
    store = SettingsStore(path)
    store.update_plugin("gt7", {"ps5_ip": "10.1.1.1"})
    store.update_plugin("replay", {"path": "/laps/monza.jsonl"})
    reread = SettingsStore(path)
    assert reread.plugin_settings("gt7") == {"ps5_ip": "10.1.1.1"}
    assert reread.plugin_settings("replay") == {"path": "/laps/monza.jsonl"}


def test_write_is_atomic_and_write_failure_surfaces(tmp_path):
    store = SettingsStore(tmp_path / "config.json")
    store.update_plugin("gt7", {"ps5_ip": "10.1.1.1"})
    assert list(tmp_path.glob("*.tmp")) == []
    # A data directory the server cannot write to must raise, not log-and-lose:
    # the UI turns the error into "could not save" instead of a cheerful lie.
    blocked = SettingsStore(tmp_path / "config.json" / "impossible" / "x.json")
    try:
        blocked.update_plugin("gt7", {"ps5_ip": "10.1.1.2"})
        raise AssertionError("expected the write to raise")
    except OSError:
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
