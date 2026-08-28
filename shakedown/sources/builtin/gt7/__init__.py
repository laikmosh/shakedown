"""The bundled Gran Turismo 7 source — and the reference plugin.

Anyone writing a source for another game should read this package in order:
`plugin.json` (the manifest and its settings declaration), `source.py` (the
lifecycle: connect, negotiate, watch, recover), `packet.py` (turning a game's
own struct into the wire protocol), `crypto.py` (the one GT7-specific
obstacle). docs/PLUGINS.md walks through the same files with commentary.
"""
