#                _
#               | |
#   _____      _| | _____  ___ _ __
#  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
#  \__ \\ V  V /|   <  __/  __/ |_) |
#  |___/ \_/\_/ |_|\_\___|\___| .__/
#                             | |
#                             |_|
# https://github.com/swkeep

"""HTTP plumbing shared by the API routes."""
from __future__ import annotations

import functools
import json

from starlette.concurrency import run_in_threadpool
from starlette.responses import JSONResponse

NO_STORE = {"Cache-Control": "no-store"}


def query_param(request, name, default=""):
    """Read a query value, treating a missing or empty one as the default."""
    value = request.query_params.get(name)
    return default if value in (None, "") else value


def json_endpoint(handler):
    """Turn a blocking (request, body) function into an async JSON endpoint.

    The handler runs in Starlette's threadpool, so serial and interpreter calls
    never stall the event loop. Exceptions become the same {"error": ...} 400
    response the frontend already understands; returning a (payload, status)
    tuple overrides the status code.
    """
    @functools.wraps(handler)
    async def endpoint(request):
        try:
            raw = await request.body()
            body = json.loads(raw) if raw else {}
            if not isinstance(body, dict):
                body = {}
            result = await run_in_threadpool(handler, request, body)
            payload, status = result if isinstance(result, tuple) else (result, 200)
            return JSONResponse(payload, status_code=status, headers=NO_STORE)
        except Exception as exc:
            return JSONResponse({"error": str(exc)}, status_code=400, headers=NO_STORE)
    return endpoint


class NoStoreMiddleware:
    """Keep the UI, its bundle and its stylesheets from being cached.

    Without this a restart can hand the browser a stale index.html or bundle.
    """

    NO_STORE_PATHS = ("/", "/index.html")

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        path = scope.get("path", "")
        if scope["type"] != "http" or not (
            path in self.NO_STORE_PATHS or path.endswith((".html", ".js", ".css"))
        ):
            return await self.app(scope, receive, send)

        async def send_with_no_store(message):
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                headers.append((b"cache-control", b"no-store"))
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_with_no_store)
