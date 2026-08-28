"""Shakedown's server-side tests.

Runnable two ways, deliberately: `pytest` if you have it, or dependency-free as
modules — `python3 -m tests.test_packet` — because the test run should not need
more toolchain than the app does. Each file carries the same `__main__` runner.
Client tests live in client/test and run with `npm test`.
"""
