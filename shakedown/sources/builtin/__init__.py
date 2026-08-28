"""Plugins that ship with Shakedown: gt7 (live console), sim, replay.

Ordinary plugins that happen to live inside the package — same manifest, same
entry point, no private hooks. If one of these ever needs something a
third-party plugin cannot have, the plugin API has failed and should grow the
capability instead.
"""
