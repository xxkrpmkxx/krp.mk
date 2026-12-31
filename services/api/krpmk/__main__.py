"""Start the server: python -m krpmk"""

import argparse
import logging

import uvicorn

from .app import create_app
from .config import HOST, PORT, VERSION


def main():
    parser = argparse.ArgumentParser(prog="krpmk-server", description="KRP.MK Radio & Intelligence, the local server.")
    parser.add_argument("--host", default=HOST)
    parser.add_argument("--port", type=int, default=PORT)
    parser.add_argument("--idle-exit", type=int, default=0, metavar="SECONDS", help="stop when no window has been open for this long")
    parser.add_argument("--no-sync", action="store_true", help="show what is stored, without asking any source")
    parser.add_argument("--version", action="version", version=VERSION)
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(name)s: %(message)s")
    # Request lines would put addresses, with whatever keys are in them, in the journal.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    server: uvicorn.Server

    def stop():
        server.should_exit = True

    app = create_app(sync=not args.no_sync, idle_exit=args.idle_exit, on_idle=stop)
    server = uvicorn.Server(uvicorn.Config(app, host=args.host, port=args.port, log_level="warning", access_log=False, timeout_graceful_shutdown=2))
    server.run()


if __name__ == "__main__":
    main()
