#                _
#               | |
#   _____      _| | _____  ___ _ __
#  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
#  \__ \\ V  V /|   <  __/  __/ |_) |
#  |___/ \_/\_/ |_|\_\___|\___| .__/
#                             | |
#                             |_|
# https://github.com/swkeep

"""Starlette application and uvicorn entry point."""
from __future__ import annotations

import mimetypes
import socket

import uvicorn
from starlette.applications import Starlette
from starlette.middleware import Middleware

from .config import HOST, PORT, UI_FILE
from .http import NoStoreMiddleware
from .routes import ROUTES
from .runtime import Workbench

mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("application/wasm", ".wasm")


def create_app(workbench=None):
    app = Starlette(
        routes=ROUTES,
        middleware=[Middleware(NoStoreMiddleware)],
    )
    app.state.workbench = workbench or Workbench()
    return app


app = create_app()


def run_server():
    from .device import serial_available, websocket_available

    if not serial_available:
        print("pyserial is not installed: USB serial connections will be unavailable.")
    if not websocket_available:
        print("websocket-client is not installed: WebREPL Wi-Fi connections will be unavailable.")
    if not serial_available or not websocket_available:
        print("Install it with: python -m pip install -r requirements.txt")
    if not UI_FILE.is_file():
        print("The frontend is not built yet. Run: npm install && npm run build")
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 0)
    try:
        sock.bind((HOST, PORT))
        sock.listen(128)       
        sock.setblocking(False)  
    except OSError as exc:
        sock.close()
        print("Could not listen on http://%s:%d/ — another PySoup server is probably "
              "already running. Close it first. (%s)" % (HOST, PORT, exc))
        raise SystemExit(1)
    config = uvicorn.Config(
        app,
        host=HOST,
        port=PORT,
        access_log=False,
        log_level="warning",
        server_header=False,
        timeout_graceful_shutdown=2,
    )
    print("PySoup running at http://127.0.0.1:%d/" % PORT)
    uvicorn.Server(config).run(sockets=[sock])
