#                _
#               | |
#   _____      _| | _____  ___ _ __
#  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
#  \__ \\ V  V /|   <  __/  __/ |_) |
#  |___/ \_/\_/ |_|\_\___|\___| .__/
#                             | |
#                             |_|
# https://github.com/swkeep

"""MCP tools for project edits, allowlisted checks, and ESP32 run control."""
from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from urllib.parse import urlencode

from mcp.server import MCPServer

ROOT = Path(__file__).resolve().parent
IGNORED_DIRS = {".git", ".venv", "venv", "node_modules", "__pycache__", ".aws"}
BLOCKED_NAMES = {"credentials.json", "secrets.json"}
PROTECTED_CONFIGS = {".mcp.json", ".cursor/mcp.json"}
ALLOWED_SUFFIXES = {
    ".py", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".html", ".css",
    ".json", ".md", ".txt", ".toml", ".yaml", ".yml", ".xml", ".svg",
}
ALLOWED_NAMES = {".gitignore", "Dockerfile", "Makefile"}
MAX_TEXT_BYTES = 2 * 1024 * 1024
MAX_CHECK_OUTPUT = 96 * 1024
MAX_CHECK_SECONDS = 180
MAX_BOARD_SECONDS = 300
MAX_BOARD_OUTPUT = 96 * 1024

_board_run_lock = threading.RLock()
_board_runs = {}

mcp = MCPServer("PySoup")


def allowed_file(path: Path) -> bool:
    return path.name in ALLOWED_NAMES or path.suffix.lower() in ALLOWED_SUFFIXES


def project_path(path: str = ".") -> Path:
    raw = str(path or ".").replace("\\", "/")
    parts = [part for part in raw.split("/") if part not in ("", ".")]
    if raw.startswith("/") or (parts and ":" in parts[0]) or any(part == ".." for part in parts):
        raise ValueError("Use a project-relative path without '..'.")
    if any(part in IGNORED_DIRS or part in BLOCKED_NAMES
           or part.lower().startswith(".env") for part in parts):
        raise ValueError("That path is excluded from agent access.")

    cursor = ROOT
    for part in parts:
        cursor = cursor / part
        if cursor.is_symlink():
            raise ValueError("Symbolic links are excluded from agent access.")
    target = cursor.resolve()
    try:
        target.relative_to(ROOT)
    except ValueError as exc:
        raise ValueError("Path is outside this project.") from exc
    return target


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def ensure_editable(target: Path) -> None:
    if target.relative_to(ROOT).as_posix() in PROTECTED_CONFIGS:
        raise ValueError("Agent connection settings are protected from agent edits.")


@mcp.tool()
def list_files(path: str = ".") -> str:
    """List editable source and documentation files in a project folder."""
    folder = project_path(path)
    if not folder.is_dir():
        raise ValueError("Folder not found.")
    entries = []
    for child in sorted(folder.iterdir(), key=lambda item: (not item.is_dir(), item.name.lower())):
        if (child.is_symlink() or child.name in IGNORED_DIRS
                or child.name in BLOCKED_NAMES or child.name.lower().startswith(".env")):
            continue
        rel = child.relative_to(ROOT).as_posix()
        if child.is_dir():
            entries.append({"path": rel, "type": "directory"})
        elif child.is_file() and allowed_file(child):
            entries.append({"path": rel, "type": "file", "bytes": child.stat().st_size})
    return json.dumps(entries, ensure_ascii=False)


@mcp.tool()
def read_file(path: str) -> str:
    """Read a project text file; returns its SHA-256 for a safe subsequent edit."""
    target = project_path(path)
    if not allowed_file(target) or not target.is_file():
        raise ValueError("Editable project text file not found.")
    data = target.read_bytes()
    if len(data) > MAX_TEXT_BYTES:
        raise ValueError("File exceeds the 2 MiB text-file limit.")
    try:
        content = data.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise ValueError("File is not UTF-8 text.") from exc
    return json.dumps(
        {"path": target.relative_to(ROOT).as_posix(), "sha256": digest(data), "content": content},
        ensure_ascii=False,
    )


@mcp.tool()
def create_file(path: str, content: str) -> str:
    """Create a new project text file; fails if the path already exists."""
    target = project_path(path)
    ensure_editable(target)
    if not allowed_file(target):
        raise ValueError("Only source, configuration, and documentation files can be created.")
    data = content.encode("utf-8")
    if len(data) > MAX_TEXT_BYTES:
        raise ValueError("File exceeds the 2 MiB text-file limit.")
    target.parent.mkdir(parents=True, exist_ok=True)
    try:
        with target.open("x", encoding="utf-8", newline="\n") as handle:
            handle.write(content)
    except FileExistsError as exc:
        raise ValueError("File already exists; read it and use write_file to update it.") from exc
    return json.dumps({"path": target.relative_to(ROOT).as_posix(), "sha256": digest(data)})


@mcp.tool()
def write_file(path: str, content: str, expected_sha256: str) -> str:
    """Update a file only if its SHA-256 still matches read_file output."""
    target = project_path(path)
    ensure_editable(target)
    if not allowed_file(target) or not target.is_file():
        raise ValueError("Editable project text file not found; use create_file for a new file.")
    current = target.read_bytes()
    if digest(current) != expected_sha256:
        raise ValueError("File changed since it was read. Read it again before updating.")
    data = content.encode("utf-8")
    if len(data) > MAX_TEXT_BYTES:
        raise ValueError("File exceeds the 2 MiB text-file limit.")

    temporary = target.with_name(target.name + ".agent-tmp")
    if temporary.exists():
        raise ValueError("Temporary update file already exists.")
    try:
        with temporary.open("x", encoding="utf-8", newline="\n") as handle:
            handle.write(content)
        if digest(target.read_bytes()) != expected_sha256:
            raise ValueError("File changed during the update. Read it again before updating.")
        os.replace(temporary, target)
    finally:
        temporary.unlink(missing_ok=True)
    return json.dumps({"path": target.relative_to(ROOT).as_posix(), "sha256": digest(data)})


def _syntax_check() -> dict:
    sources = [ROOT / "agent_server.py", ROOT / "test_delta.py"]
    sources.extend(sorted((ROOT / "backend").glob("*.py")))
    examples = ROOT / "examples"
    if examples.is_dir():
        sources.extend(sorted(examples.rglob("*.py")))
    errors = []
    for source in sources:
        try:
            compile(source.read_text(encoding="utf-8"), str(source.relative_to(ROOT)), "exec")
        except (OSError, SyntaxError, UnicodeError) as exc:
            errors.append({"path": source.relative_to(ROOT).as_posix(), "error": str(exc)})
    return {"check": "python-syntax", "status": "failed" if errors else "passed", "errors": errors}


@mcp.tool()
def run_project_check(check: str) -> str:
    """Run an allowlisted check: build, delta-tests, or python-syntax. Returns status, exit code, and captured output."""
    if check == "python-syntax":
        return json.dumps(_syntax_check(), ensure_ascii=False)
    if check == "delta-tests":
        command = [sys.executable, "test_delta.py"]
        shell = False
    elif check == "build":
        if os.name == "nt":
            command = [os.environ.get("COMSPEC", "cmd.exe"), "/d", "/s", "/c", "npm run build"]
            shell = False
        else:
            command = ["npm", "run", "build"]
            shell = False
    else:
        raise ValueError("Choose an available check: build, delta-tests, or python-syntax.")
    try:
        result = subprocess.run(
            command,
            cwd=ROOT,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=MAX_CHECK_SECONDS,
            shell=shell,
            check=False,
        )
        output = result.stdout or ""
        raw = output.encode("utf-8")
        if len(raw) > 96 * 1024:
            output = "[Earlier output omitted; showing the final 96 KiB.]\n" + raw[-96 * 1024:].decode("utf-8", "replace")
        return json.dumps({
            "check": check,
            "status": "passed" if result.returncode == 0 else "failed",
            "exit_code": result.returncode,
            "output": output,
        }, ensure_ascii=False)
    except subprocess.TimeoutExpired as exc:
        output = exc.stdout or ""
        if isinstance(output, bytes):
            output = output.decode("utf-8", "replace")
        return json.dumps({"check": check, "status": "timed_out", "timeout_seconds": MAX_CHECK_SECONDS, "output": output[-MAX_CHECK_OUTPUT:]}, ensure_ascii=False)
    except OSError as exc:
        return json.dumps({"check": check, "status": "failed", "error": str(exc)}, ensure_ascii=False)


def _workbench_request(path: str, method="GET", body=None, timeout=8, device_id="", query=None) -> dict:
    config = json.loads((ROOT / "shared" / "config.json").read_text(encoding="utf-8"))
    server = config.get("server", {})
    host = str(server.get("host", "127.0.0.1"))
    if host not in {"127.0.0.1", "localhost", "::1"}:
        raise RuntimeError("AI board controls are limited to the local PySoup server.")
    url_host = "[::1]" if host == "::1" else host
    if query:
        path += "?" + urlencode(query)
    url = "http://%s:%d%s" % (url_host, int(server.get("port", 3000)), path)
    payload = None if body is None else json.dumps(body).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    if device_id:
        headers["x-device-id"] = device_id
    request = Request(url, data=payload, method=method, headers=headers)
    try:
        with urlopen(request, timeout=timeout) as response:
            result = json.loads(response.read().decode("utf-8"))
    except HTTPError as exc:
        try:
            detail = json.loads(exc.read().decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            detail = {"error": "PySoup returned HTTP %d." % exc.code}
        raise RuntimeError(detail.get("error") or "PySoup returned HTTP %d." % exc.code) from exc
    except (URLError, TimeoutError, OSError) as exc:
        raise RuntimeError("Could not reach PySoup. Start it and connect an ESP32 first.") from exc
    if not isinstance(result, dict):
        raise RuntimeError("PySoup returned an invalid response.")
    return result


@mcp.tool()
def list_boards() -> str:
    """Discover all connected ESP32 boards. Returns each board's stable device_id, transport, address, and connection details."""
    status = _workbench_request("/api/status")
    return json.dumps({"active_device_id": status.get("active_device_id", ""),
                       "boards": status.get("devices", [])}, ensure_ascii=False)


@mcp.tool()
def list_board_files(device_id: str, path: str = "/") -> str:
    """List files and directories on a specific connected board (for example, path='/')."""
    if not device_id:
        raise ValueError("Provide a device_id from list_boards.")
    result = _workbench_request("/api/files", device_id=device_id, query={"path": path})
    return json.dumps(result, ensure_ascii=False)


@mcp.tool()
def read_board_file(device_id: str, path: str) -> str:
    """Read a UTF-8 text file from a specific board; returns SHA-256 for write_board_file."""
    result = _workbench_request("/api/file", device_id=device_id, query={"path": path, "fresh": "1"})
    content = result.get("content")
    if not isinstance(content, str):
        raise RuntimeError("Board file did not return text content.")
    data = content.encode("utf-8")
    if len(data) > MAX_TEXT_BYTES:
        raise ValueError("Board file exceeds the 2 MiB text-file limit.")
    return json.dumps({"device_id": device_id, "path": result.get("path", path),
                       "content": content, "sha256": digest(data)}, ensure_ascii=False)


@mcp.tool()
def list_board_background_tasks(device_id: str) -> str:
    """List cooperative background tasks exposed by a connected ESP32."""
    if not device_id:
        raise ValueError("Provide a device_id from list_boards.")
    result = _workbench_request("/api/background-tasks", device_id=device_id)
    return json.dumps(result, ensure_ascii=False)


@mcp.tool()
def stop_board_background_task(device_id: str, task_id: str) -> str:
    """Ask a cooperative ESP32 background task to stop at its next running-flag check."""
    if not device_id:
        raise ValueError("Provide a device_id from list_boards.")
    result = _workbench_request(
        "/api/background-tasks/stop", "POST", {"task_id": task_id}, device_id=device_id,
    )
    return json.dumps(result, ensure_ascii=False)


@mcp.tool()
def write_board_file(device_id: str, path: str, content: str, expected_sha256: str) -> str:
    """Update a UTF-8 text file on a specific board if its current SHA-256 matches read_board_file output."""
    if len(content.encode("utf-8")) > MAX_TEXT_BYTES:
        raise ValueError("Board file exceeds the 2 MiB text-file limit.")
    current = _workbench_request("/api/file", device_id=device_id,
                                 query={"path": path, "fresh": "1"}).get("content")
    if not isinstance(current, str) or digest(current.encode("utf-8")) != expected_sha256:
        raise ValueError("Board file changed since it was read. Read it again before updating.")
    result = _workbench_request("/api/file", "PUT", {"path": path, "content": content}, device_id=device_id)
    return json.dumps({"device_id": device_id, "path": result.get("saved", path),
                       "sha256": digest(content.encode("utf-8"))}, ensure_ascii=False)


def _run_board_code(run_id: str, device_id: str, code: str, timeout_seconds: int) -> None:
    try:
        result = _workbench_request(
            "/api/run",
            "POST",
            {"code": code, "timeout": timeout_seconds},
            timeout=timeout_seconds + 10,
            device_id=device_id,
        )
        # The workbench attaches a snapshot of every board global, which can
        # include saved Wi-Fi credentials. MCP run output should expose only
        # the program's stdout, stderr, and error details.
        result.pop("vars", None)
        for field in ("stdout", "stderr"):
            output = result.get(field)
            if isinstance(output, str):
                raw = output.encode("utf-8")
                if len(raw) > MAX_BOARD_OUTPUT:
                    result[field] = "[Earlier output omitted; showing the final 96 KiB.]\n" + raw[-MAX_BOARD_OUTPUT:].decode("utf-8", "replace")
        error = result.get("error")
    except Exception as exc:
        result = {"error": str(exc)}
        error = str(exc)
    with _board_run_lock:
        job = _board_runs.get(run_id)
        if job:
            job["result"] = result
            job["status"] = "stopped" if job["stop_requested"] else "failed" if error else "finished"


@mcp.tool()
def start_board_run(code: str, device_id: str = "", timeout_seconds: int = 300) -> str:
    """Execute MicroPython code on a selected connected ESP32. Use a device_id from list_boards; omitted means the active board. Returns a run_id to poll or stop."""
    if not isinstance(code, str) or not code.strip():
        raise ValueError("Provide non-empty MicroPython code.")
    if len(code.encode("utf-8")) > MAX_TEXT_BYTES:
        raise ValueError("Board code exceeds the 2 MiB limit.")
    try:
        timeout_seconds = max(1, min(MAX_BOARD_SECONDS, int(timeout_seconds)))
    except (TypeError, ValueError):
        timeout_seconds = MAX_BOARD_SECONDS
    status = _workbench_request("/api/status")
    if not device_id:
        device_id = status.get("active_device_id", "")
    if not any(board.get("id") == device_id and board.get("connected") for board in status.get("devices", [])):
        raise RuntimeError("Connect an ESP32 in PySoup before running board code.")
    with _board_run_lock:
        if any(job["status"] == "running" for job in _board_runs.values()):
            raise RuntimeError("A board run is already active. Poll or stop it before starting another.")
        run_id = "board-" + uuid.uuid4().hex
        _board_runs[run_id] = {
            "run_id": run_id,
            "device_id": device_id,
            "status": "running",
            "started": time.monotonic(),
            "result": None,
            "stop_requested": False,
        }
        worker = threading.Thread(
            target=_run_board_code,
            args=(run_id, device_id, code, timeout_seconds),
            name="agent-board-" + run_id[-8:],
            daemon=True,
        )
        worker.start()
        for old_id, old in list(_board_runs.items()):
            if old_id != run_id and old["status"] != "running" and len(_board_runs) > 12:
                del _board_runs[old_id]
                break
        return json.dumps({"run_id": run_id, "status": "running"})


@mcp.tool()
def get_board_run(run_id: str) -> str:
    """Poll an ESP32 run; when it finishes, returns stdout, stderr, and any error."""
    with _board_run_lock:
        job = _board_runs.get(run_id)
        if not job:
            raise ValueError("Unknown board run_id.")
        return json.dumps({
            "run_id": run_id,
            "status": job["status"],
            "elapsed_seconds": round(time.monotonic() - job["started"], 1),
            "result": job["result"],
        }, ensure_ascii=False)


@mcp.tool()
def stop_board_run(run_id: str) -> str:
    """Interrupt the ESP32 program started with this run_id; poll get_board_run for the final output."""
    with _board_run_lock:
        job = _board_runs.get(run_id)
        if not job:
            raise ValueError("Unknown board run_id.")
        if job["status"] != "running":
            return json.dumps({"run_id": run_id, "status": job["status"], "result": job["result"]}, ensure_ascii=False)
        job["stop_requested"] = True
    try:
        stopped = _workbench_request("/api/stop", "POST", {}, timeout=8, device_id=job["device_id"])
    except Exception:
        with _board_run_lock:
            job["stop_requested"] = False
        raise
    return json.dumps({"run_id": run_id, "stop_requested": bool(stopped.get("stopped")), "status": "stopping"})


if __name__ == "__main__":
    mcp.run()
