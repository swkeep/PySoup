#                _
#               | |
#   _____      _| | _____  ___ _ __
#  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
#  \__ \\ V  V /|   <  __/  __/ |_) |
#  |___/ \_/\_/ |_|\_\___|\___| .__/
#                             | |
#                             |_|
# https://github.com/swkeep

"""HTTP routes for the API and the built frontend.
"""
from __future__ import annotations

import base64
import codecs
from collections import deque
from itertools import islice
import re
import secrets
import shutil
import threading

from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool
from starlette.responses import FileResponse, JSONResponse, PlainTextResponse
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

from .config import BAUD, SD_DEFAULTS, SD_LIMITS, SD_ROOT, UI_DIR, UI_FILE
from .device import list_ports
from .developer_tools import detect_device, mip, mip_catalog
from .http import NO_STORE, json_endpoint, query_param
from .linting import lint_code
from .maintenance import compile_mpy, create_board_backup
from .paths import normalize_path

COMPLETE_EXPR = re.compile(r"^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$")

def workbench(request):
    return request.app.state.workbench


def refresh_language_for(state, *paths):
    """Re-index the board when a change touched Python source."""
    if any(str(path).lower().endswith(".py") for path in paths):
        state.language.schedule(state.language.device_session(), force=True)


# -- GET --------------------------------------------------------------------
@json_endpoint
def api_status(request, body):
    return workbench(request).status()


@json_endpoint
def api_device_stats(request, body):
    return workbench(request).device.stats()


@json_endpoint
def api_ports(request, body):
    if list_ports is None:
        return {"ports": [], "error": "pyserial is not installed."}
    return {"ports": [{"device": port.device, "description": port.description}
                      for port in list_ports.comports()]}


@json_endpoint
def api_files(request, body):
    path = query_param(request, "path", "/")
    return {"path": path, "entries": workbench(request).device.files(path or "/")}


async def api_board_backup(request):
    state = workbench(request)
    try:
        archive_path, work_dir, filename = await run_in_threadpool(
            create_board_backup, state.device, state.transfers
        )
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=400, headers=NO_STORE)
    return FileResponse(
        archive_path,
        media_type="application/zip",
        filename=filename,
        headers=NO_STORE,
        background=BackgroundTask(shutil.rmtree, work_dir, ignore_errors=True),
    )


@json_endpoint
def api_file_read(request, body):
    state = workbench(request)
    path = query_param(request, "path")
    if query_param(request, "raw") == "1":
        raw = state.device.read_bytes(path, fresh=query_param(request, "fresh") == "1")
        return {"path": path, "base64": base64.b64encode(raw).decode("ascii")}
    content, cached = state.device.read_file(path, fresh=query_param(request, "fresh") == "1")
    return {"path": path, "content": content, "cached": cached}


@json_endpoint
def api_variables(request, body):
    return {"vars": workbench(request).device.variables()}


@json_endpoint
def api_tree(request, body):
    return {"entries": workbench(request).device.tree()}


@json_endpoint
def api_transfer(request, body):
    return workbench(request).transfers.snapshot()


# -- POST -------------------------------------------------------------------
@json_endpoint
def api_interpreter(request, body):
    state = workbench(request)
    if body.get("transport") == "webrepl":
        state.device.connect_webrepl(
            body.get("host", ""),
            body.get("password", ""),
            body.get("webrepl_port", 8266),
        )
    else:
        state.device.connect(body.get("port", ""), body.get("baud", BAUD))
    try:
        state.device.device_info = detect_device(state.device)
    except Exception as exc:
        state.device.device_info = {"error": str(exc)}
    state.language.schedule(state.language.device_session(), force=True)
    return state.status()


@json_endpoint
def api_disconnect(request, body):
    state = workbench(request)
    state.device.disconnect()
    state.language.schedule(state.language.device_session(), force=True)
    return state.status()


@json_endpoint
def api_device_info(request, body):
    state = workbench(request)
    state.device.device_info = detect_device(state.device)
    return state.device.device_info


@json_endpoint
def api_mip(request, body):
    return mip(
        workbench(request).device,
        str(body.get("action") or "list"),
        str(body.get("package") or ""),
        str(body.get("target") or ""),
    )


@json_endpoint
def api_mip_catalog(request, body):
    return mip_catalog(refresh=query_param(request, "refresh") == "1")


@json_endpoint
def api_complete(request, body):
    state = workbench(request)
    expr = str(body.get("expr") or "").strip()
    if not COMPLETE_EXPR.match(expr):
        return {"completions": []}
    if not state.device.connected:
        return {"completions": [], "source": "esp32"}
    return {"completions": state.device.complete(expr), "source": "esp32"}


@json_endpoint
def api_language(request, body):
    return workbench(request).language.request(body)


@json_endpoint
def api_lint(request, body):
    return lint_code(str(body.get("code") or ""))


@json_endpoint
def api_run(request, body):
    state = workbench(request)
    try:
        timeout = int(body.get("timeout", 30))
    except (TypeError, ValueError):
        timeout = 30
    timeout = max(1, min(timeout, 300))
    result = state.device.execute(body.get("code", ""), "exec", timeout)
    result["vars"] = state.device.variables()
    return result


@json_endpoint
def api_shell(request, body):
    state = workbench(request)
    result = state.device.execute(body.get("code", ""), "eval", 20)
    result["vars"] = state.device.variables()
    return result


def _run_shell_session(state, session, code):
    decoder = codecs.getincrementaldecoder("utf-8")("replace")

    def append_output(data):
        text = decoder.decode(data)
        if text:
            with state.shell_lock:
                session["output"].append(text)
                session["output_size"] += len(text)
                while session["output_size"] > 1024 * 1024 and session["output"]:
                    session["output_size"] -= len(session["output"].popleft())
                    session["output_base"] += 1

    try:
        result = state.device.execute(
            code, "eval", 86400, on_chunk=append_output, discard_output=True
        )
        completion = {
            "vars": state.device.variables(),
            "stderr": result.get("stderr", ""),
            "error": result.get("error"),
        }
    except Exception as exc:
        completion = {"vars": [], "stderr": "", "error": str(exc)}

    tail = decoder.decode(b"", final=True)
    with state.shell_lock:
        if tail:
            session["output"].append(tail)
        session["result"] = completion
        session["done"] = True


@json_endpoint
def api_shell_start(request, body):
    state = workbench(request)
    code = str(body.get("code") or "")
    if not code.strip():
        return {"error": "Enter a MicroPython command."}, 400
    with state.shell_lock:
        current = state.shell_session
        if current and not current["done"]:
            return {"error": "The Shell is already running. Send input or stop it first."}, 409
        session = {
            "id": secrets.token_urlsafe(18),
            "output": deque(),
            "output_base": 0,
            "output_size": 0,
            "done": False,
            "result": None,
        }
        state.shell_session = session
    worker = threading.Thread(
        target=_run_shell_session,
        args=(state, session, code),
        name="micro-python-shell",
        daemon=True,
    )
    worker.start()
    return {"session": session["id"]}


@json_endpoint
def api_shell_poll(request, body):
    state = workbench(request)
    session_id = str(body.get("session") or "")
    try:
        cursor = max(0, int(body.get("cursor", 0)))
    except (TypeError, ValueError):
        cursor = 0
    with state.shell_lock:
        session = state.shell_session
        if not session or session["id"] != session_id:
            return {"error": "This Shell session is no longer available."}, 404
        truncated = cursor < session["output_base"]
        if truncated:
            cursor = session["output_base"]
        chunks = list(islice(session["output"], cursor - session["output_base"], None))
        result = session["result"] if session["done"] else None
        return {
            "chunks": chunks,
            "cursor": session["output_base"] + len(session["output"]),
            "truncated": truncated,
            "done": session["done"],
            "result": result,
        }


@json_endpoint
def api_shell_input(request, body):
    state = workbench(request)
    session_id = str(body.get("session") or "")
    line = str(body.get("line") or "")
    with state.shell_lock:
        session = state.shell_session
        if not session or session["id"] != session_id or session["done"]:
            return {"error": "There is no running Shell program waiting for input."}, 409
    state.device.send_input_line(line)
    return {"sent": True}


@json_endpoint
def api_stop(request, body):
    workbench(request).device.interrupt()
    return {"stopped": True}


@json_endpoint
def api_restart(request, body):
    workbench(request).device.restart()
    return {"restarted": True}


@json_endpoint
def api_compile_mpy(request, body):
    return compile_mpy(
        str(body.get("code") or ""),
        str(body.get("filename") or "main.py"),
    )


@json_endpoint
def api_mkdir(request, body):
    path = body.get("path", "")
    workbench(request).device.make_dir(path)
    return {"created": path}


@json_endpoint
def api_file_move(request, body):
    state = workbench(request)
    result = state.device.move(str(body.get("from") or ""), str(body.get("to") or ""))
    refresh_language_for(state, result["from"], result["to"])
    return result


@json_endpoint
def api_file_delete(request, body):
    state = workbench(request)
    path = str(body.get("path") or "")
    result = state.device.delete(path)
    refresh_language_for(state, path)
    return result


@json_endpoint
def api_sd(request, body):
    return workbench(request).device.sd_status()


def sd_options(body):
    """Clamp the SPI settings from the UI to values the board can accept."""
    def number(name):
        low, high = SD_LIMITS[name]
        try:
            value = int(body.get(name, SD_DEFAULTS[name]))
        except (TypeError, ValueError):
            value = SD_DEFAULTS[name]
        return max(low, min(high, value))

    path = normalize_path(body.get("path", SD_ROOT))
    if path == "/":
        path = SD_ROOT
    return {"path": path, **{name: number(name) for name in SD_DEFAULTS}}


@json_endpoint
def api_sd_mount(request, body):
    return workbench(request).device.mount_sd(sd_options(body))


@json_endpoint
def api_sd_unmount(request, body):
    return workbench(request).device.unmount_sd()


# -- PUT --------------------------------------------------------------------
@json_endpoint
def api_file_write(request, body):
    state = workbench(request)
    path = query_param(request, "path", str(body.get("path", "")))
    result = state.device.write_file(path, body.get("content", ""))
    refresh_language_for(state, path)
    return {"saved": path, **result}


# -- UI ---------------------------------------------------------------------
async def ui_page(request):
    if not UI_FILE.is_file():
        return PlainTextResponse(
            "The frontend is not built.\n\nRun: npm install && npm run build\n",
            status_code=503,
        )
    return FileResponse(UI_FILE)


ROUTES = [
    Route("/", ui_page),
    Route("/index.html", ui_page),
    Route("/api/status", api_status),
    Route("/api/device-stats", api_device_stats),
    Route("/api/ports", api_ports),
    Route("/api/files", api_files),
    Route("/api/backup.zip", api_board_backup),
    Route("/api/file", api_file_read, methods=["GET"]),
    Route("/api/file", api_file_write, methods=["PUT"]),
    Route("/api/variables", api_variables, methods=["GET", "POST"]),
    Route("/api/tree", api_tree),
    Route("/api/transfer", api_transfer),
    Route("/api/interpreter", api_interpreter, methods=["POST"]),
    Route("/api/disconnect", api_disconnect, methods=["POST"]),
    Route("/api/device-info", api_device_info, methods=["POST"]),
    Route("/api/mip", api_mip, methods=["POST"]),
    Route("/api/mip/catalog", api_mip_catalog, methods=["GET"]),
    Route("/api/complete", api_complete, methods=["POST"]),
    Route("/api/language", api_language, methods=["POST"]),
    Route("/api/lint", api_lint, methods=["POST"]),
    Route("/api/run", api_run, methods=["POST"]),
    Route("/api/shell", api_shell, methods=["POST"]),
    Route("/api/shell/start", api_shell_start, methods=["POST"]),
    Route("/api/shell/poll", api_shell_poll, methods=["POST"]),
    Route("/api/shell/input", api_shell_input, methods=["POST"]),
    Route("/api/stop", api_stop, methods=["POST"]),
    Route("/api/restart", api_restart, methods=["POST"]),
    Route("/api/compile-mpy", api_compile_mpy, methods=["POST"]),
    Route("/api/mkdir", api_mkdir, methods=["POST"]),
    Route("/api/move", api_file_move, methods=["POST"]),
    Route("/api/delete", api_file_delete, methods=["POST"]),
    Route("/api/sd", api_sd),
    Route("/api/sd/mount", api_sd_mount, methods=["POST"]),
    Route("/api/sd/unmount", api_sd_unmount, methods=["POST"]),
    Mount("/", app=StaticFiles(directory=UI_DIR, html=True, check_dir=False)),
]
