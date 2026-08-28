"""The `shakedown` command.

Bare `shakedown` serves — that is the whole quick start: run it, open the
printed address on the phone, tap Start. Everything else is a flag on serve or
a small plugin-management subcommand for headless installs, where clicking
through a web UI over SSH is nobody's idea of a good time.

The flags deliberately shadow the environment variables in config.py rather
than replacing them: a person types flags, a service manager sets environment,
and both must be able to say everything.
"""

from __future__ import annotations

import argparse
import json
import sys

from . import __version__, paths


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="shakedown",
        description="Game telemetry in, bass-shaker audio out — synthesized on your phone.",
    )
    parser.add_argument("--version", action="version", version=f"shakedown {__version__}")
    sub = parser.add_subparsers(dest="command")

    serve = sub.add_parser("serve", help="run the server (the default)")
    serve.add_argument("--host", help="interface to listen on (default: all)")
    serve.add_argument("--port", type=int, help="HTTP port (default: 8091)")
    serve.add_argument("--data-dir", help="where settings, profiles and plugins live "
                       "(default: the platform's app-data directory)")
    serve.add_argument("--profiles", help="tuning-profiles file, if it should live "
                       "somewhere other than the data directory")
    serve.add_argument("--source", metavar="ID",
                       help="force the active telemetry source at startup")
    serve.add_argument("--sim", action="store_true",
                       help="shorthand for --source sim: synthetic telemetry, no game needed")
    serve.add_argument("--replay", metavar="PATH",
                       help="loop a recorded session (forces --source replay)")
    serve.add_argument("--record", metavar="PATH",
                       help="append every telemetry frame to a JSONL file")
    serve.add_argument("--stale-secs", type=float,
                       help="seconds of silence before a source rebuilds its connection")
    serve.add_argument("--static-dir", help="serve the client from here instead of "
                       "the copy bundled in the package")
    serve.add_argument("--no-update-check", action="store_true",
                       help="never contact GitHub, even when the settings panel asks")

    # Shared by every plugins action, so the flag works wherever it is typed —
    # `plugins list --data-dir X` and `plugins --data-dir X list` both parse.
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--data-dir", help="as for serve")

    plugins = sub.add_parser("plugins", parents=[common],
                             help="manage source plugins without the UI")
    action = plugins.add_subparsers(dest="action")
    action.add_parser("list", parents=[common],
                      help="installed sources and their versions")
    install = action.add_parser("install", parents=[common],
                                help="git-clone a plugin repository")
    install.add_argument("url", help="https git URL of the plugin")
    update = action.add_parser("update", parents=[common],
                               help="update an installed plugin")
    update.add_argument("id", help="plugin id, from `shakedown plugins list`")
    remove = action.add_parser("remove", parents=[common],
                               help="delete an installed plugin")
    remove.add_argument("id", help="plugin id, from `shakedown plugins list`")

    return parser


def _serve(args: argparse.Namespace) -> int:
    # Imported here so `shakedown --version` and the plugins subcommands work
    # without the server stack installed or importable.
    import uvicorn

    from . import config
    from .app import create_app

    cfg = config.load(
        {
            "host": args.host,
            "port": args.port,
            "data_dir": args.data_dir,
            "profiles": args.profiles,
            "source": args.source,
            "sim": args.sim,
            "replay": args.replay,
            "record": args.record,
            "stale_secs": args.stale_secs,
            "static_dir": args.static_dir,
            "no_update_check": args.no_update_check,
        }
    )
    print(f"shakedown {__version__} — data in {cfg.data_dir}")
    print(f"open http://<this-machine>:{cfg.port} on the phone")
    uvicorn.run(create_app(cfg), host=cfg.host, port=cfg.port, log_config=None)
    return 0


def _plugins(args: argparse.Namespace) -> int:
    from . import sources

    plugins_root = paths.plugins_dir(paths.data_dir(args.data_dir))

    if args.action in (None, "list"):
        found, broken = sources.discover([plugins_root, *sources.dev_roots()])
        for plugin in sorted(found.values(), key=lambda p: p.manifest.id):
            origin = "bundled" if plugin.builtin else str(plugin.path)
            print(f"{plugin.manifest.id:12} {plugin.manifest.version:10} "
                  f"{plugin.manifest.name}  ({origin})")
        for b in broken:
            print(f"{'BROKEN':12} {b.path}: {b.error}", file=sys.stderr)
        return 0

    try:
        if args.action == "install":
            manifest = sources.install_from_git(args.url, plugins_root)
            print(f"installed {manifest.id} {manifest.version} — restart shakedown to load it")
        elif args.action == "update":
            sources.update_from_git(plugins_root / args.id)
            version = json.loads(
                (plugins_root / args.id / "plugin.json").read_text()
            ).get("version", "?")
            print(f"updated {args.id} to {version} — restart shakedown to load it")
        elif args.action == "remove":
            sources.remove(plugins_root / args.id, plugins_root)
            print(f"removed {args.id}")
    except sources.InstallError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    return 0


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    parser = _build_parser()
    # Bare `shakedown` means serve, and so does `shakedown --sim --port 9000`:
    # unknown leading flags belong to serve, not to the top-level parser.
    if not argv or (argv[0].startswith("-") and argv[0] not in ("-h", "--help", "--version")):
        argv = ["serve", *argv]
    args = parser.parse_args(argv)

    if args.command == "plugins":
        return _plugins(args)
    return _serve(args)


if __name__ == "__main__":
    raise SystemExit(main())
