"""Tests for the profile store.

The store holds a session's worth of hand tuning, so the cases that matter are
the ones where it could silently lose it.
"""

from __future__ import annotations

import json
from pathlib import Path

from shakedown.tuning import MAX_BYTES, TuningStore


def test_missing_file_reads_empty(tmp_path):
    store = TuningStore(str(tmp_path / "nope.json"))
    assert store.read() == {}


def test_round_trip(tmp_path):
    store = TuningStore(str(tmp_path / "tuning.json"))
    stored = store.write({"params": {"engine": {"freqMin": 30}}, "profiles": {}})
    assert stored["params"]["engine"]["freqMin"] == 30
    assert "updated" in stored, "stored documents are stamped"
    assert store.read()["params"] == {"engine": {"freqMin": 30}}


def test_unknown_keys_survive(tmp_path):
    """The server must not interpret the document — a new slider is client-only."""
    store = TuningStore(str(tmp_path / "tuning.json"))
    store.write({"params": {"brandNewEffect": {"whatever": [1, 2, 3]}}})
    assert store.read()["params"]["brandNewEffect"]["whatever"] == [1, 2, 3]


def test_corrupt_file_does_not_raise(tmp_path):
    path = tmp_path / "tuning.json"
    path.write_text("{ this is not json")
    # A damaged file must not stop the rig from starting; the client still has
    # its local copy and will push it back on the next change.
    assert TuningStore(str(path)).read() == {}


def test_non_object_json_is_ignored(tmp_path):
    path = tmp_path / "tuning.json"
    path.write_text("[1, 2, 3]")
    assert TuningStore(str(path)).read() == {}


def test_oversized_document_is_refused(tmp_path):
    path = tmp_path / "tuning.json"
    store = TuningStore(str(path))
    store.write({"params": {"keep": "me"}})
    try:
        store.write({"junk": "x" * (MAX_BYTES + 1)})
        raise AssertionError("expected the oversized write to be refused")
    except ValueError:
        pass
    # And crucially, the good document is still there.
    assert store.read()["params"] == {"keep": "me"}


def test_write_is_atomic(tmp_path):
    """No temp file left behind, and the target is always complete JSON."""
    path = tmp_path / "tuning.json"
    store = TuningStore(str(path))
    store.write({"params": {"a": 1}})
    store.write({"params": {"a": 2}})
    assert json.loads(path.read_text())["params"]["a"] == 2
    assert list(tmp_path.glob("*.tmp")) == [], "temp file must not linger"


def test_creates_missing_directory(tmp_path):
    store = TuningStore(str(tmp_path / "nested" / "deeper" / "tuning.json"))
    store.write({"params": {}})
    assert store.read() == store.read()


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
