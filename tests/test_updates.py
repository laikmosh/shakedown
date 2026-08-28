"""Update-manager tests — the parts that must be right without a network.

Checking upstream is a straightforward HTTP GET; what actually decides whether
a user is told to update is the version comparison, and "2.10.0 < 2.9.0" is
the classic way string comparison gets that wrong.
"""

from __future__ import annotations

from shakedown.updates import detect_channel, is_newer


def test_numeric_ordering_not_string_ordering():
    assert is_newer("2.10.0", "2.9.0")
    assert not is_newer("2.9.0", "2.10.0")
    assert is_newer("10.0.0", "9.99.99")


def test_equal_and_older_are_not_newer():
    assert not is_newer("2.0.0", "2.0.0")
    assert not is_newer("1.9.9", "2.0.0")


def test_tag_prefixes_and_odd_tags_do_not_crash():
    assert is_newer("v2.1.0", "2.0.0")
    assert not is_newer("", "2.0.0")
    is_newer("2.0.0-rc1", "2.0.0")  # whatever the verdict, it must not raise


def test_channel_detection_returns_a_known_channel():
    assert detect_channel() in ("docker", "git", "pip")


if __name__ == "__main__":
    passed = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            passed += 1
            print(f"ok - {name}")
    print(f"\n{passed} passed")
