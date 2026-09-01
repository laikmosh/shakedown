"""Shakedown: game telemetry in, bass-shaker audio out — synthesized on the phone.

The server ships telemetry, never audio and never effect parameters. Everything
that decides how the rig *feels* lives in the client, so retuning never touches
this process. See docs/ARCHITECTURE.md for why each half is shaped the way it is.

This file is the single source of the version: pyproject.toml reads it from
here, the update manager compares against it, and /health reports it.
"""

__version__ = "2.2.0"
