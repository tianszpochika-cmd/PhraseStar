import argparse
import asyncio
import os
import socket
from contextlib import nullcontext, suppress

import uvicorn

from .app import create_app
from .contract import HOST, PORT
from .courses import CourseGateway
from .memory import connections
from .ui_sessions import ui_sessions, monitor, control
from .worker import worker


async def serve_qwen(credentials, args):
    if not credentials:
        raise ValueError("Local session credentials required")
    with socket.socket() as listener:
        listener.bind((HOST, PORT))
        async with worker() as provider:
            api = create_app(enabled=True, access=credentials, provider=provider, timeout=90,
                             managed_ui=args.ui_sessions,
                             courses=CourseGateway() if args.remember else None,
                             memories=connections() if args.remember else None)
            server = uvicorn.Server(uvicorn.Config(api, host=HOST, port=PORT, access_log=False,
                                                   proxy_headers=False, log_level="warning"))
            watcher = asyncio.create_task(monitor(server, args.remember, provider.health)) if args.ui_sessions else None
            try:
                await server.serve(sockets=[listener])
            finally:
                if watcher:
                    watcher.cancel()
                    with suppress(asyncio.CancelledError):
                        await watcher


def main():
    parser = argparse.ArgumentParser(description="Synthetic Phase 2 loopback API (disabled by default)")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--enable-fixtures", action="store_true")
    mode.add_argument("--enable-qwen", action="store_true")
    mode.add_argument("--ui-status", action="store_true")
    mode.add_argument("--probe-ui", action="store_true")
    mode.add_argument("--stop-ui", action="store_true")
    parser.add_argument("--remember", action="store_true")
    parser.add_argument("--ui-sessions", action="store_true", help="Temporary capabilities for local dev proxy")
    args = parser.parse_args()
    if args.ui_status or args.stop_ui or args.probe_ui:
        return control(args.stop_ui, verify=args.probe_ui)
    if args.remember and not (args.enable_qwen and args.ui_sessions):
        parser.error("Persistent synthetic history requires the local Qwen UI")
    credentials = {slot: os.environ.pop(name) for slot in ("alpha", "beta", "editor")
                   if (name := "PHRASESTAR_FIXTURE_" + slot.upper()) in os.environ}
    if args.ui_sessions and credentials:
        parser.error("Provide either environment capabilities or temporary UI sessions")
    with ui_sessions() if args.ui_sessions else nullcontext(credentials) as keys:
        if args.enable_qwen:
            return asyncio.run(serve_qwen(keys, args))
        api = create_app(enabled=True, access=keys)
        uvicorn.run(api, host=HOST, port=PORT, access_log=False, proxy_headers=False, log_level="warning")


if __name__ == "__main__":
    main()
