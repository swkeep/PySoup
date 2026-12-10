#                _
#               | |
#   _____      _| | _____  ___ _ __
#  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
#  \__ \\ V  V /|   <  __/  __/ |_) |
#  |___/ \_/\_/ |_|\_\___|\___| .__/
#                             | |
#                             |_|
# https://github.com/swkeep

"""Jedi-powered language features over a mirror of the board's Python files."""
from __future__ import annotations

import atexit
import hashlib
import shutil
import tempfile
import threading
import time
from pathlib import Path

from .config import MICROPYTHON_STUBS, SD_ROOT
from .paths import normalize_path

try:
    import jedi
except ImportError: 
    jedi = None

jedi_available = jedi is not None


class LanguageService:
    """Owns the device code mirror, the Jedi project cache and its refresh."""

    HOVER_TTL = 10           # seconds a hover result is reused
    REFRESH_INTERVAL = 60    # seconds before a connected board is re-indexed
    RETRY_DELAY = 15         # back-off after a failed index attempt

    def __init__(self, device):
        self.device = device
        self.lock = threading.RLock()
        self.cache_lock = threading.RLock()
        self.projects = {}
        self.hover_cache = {}
        self._temp = None
        self.root = None
        self.session = None
        self.refresh_at = 0.0
        self.refreshing_session = None
        self.retry_at = 0.0
        self.dirty = False
        self.done = 0
        self.total = 0
        self.error = ""

    @property
    def available(self):
        return jedi is not None

    def device_session(self):
        return (self.device.port_name, self.device.session)

    def status(self):
        """Board language-index state for the UI."""
        connected = self.device.connected
        if connected:
            self.schedule(self.device_session())
        session = self.device_session()
        has_cache = self.session == session and bool(self.root)
        is_refreshing = self.refreshing_session == session
        if jedi is None:
            state = "unavailable"
        elif not connected:
            state = "disconnected"
        elif is_refreshing:
            state = "refreshing" if has_cache else "indexing"
        elif has_cache:
            state = "ready"
        elif self.error:
            state = "error"
        else:
            state = "queued"
        return {
            "state": state,
            "done": self.done,
            "total": self.total,
            "error": self.error,
        }

    def _ensure_temp(self):
        if self._temp is None:
            self._temp = tempfile.TemporaryDirectory(prefix="pysoup-esp32-")
            atexit.register(self._temp.cleanup)
        return Path(self._temp.name)

    def _session_matches(self, session):
        return self.device.connected and self.device_session() == session

    def _refresh_snapshot(self, session, cache_parent):
        """Build a complete ESP32 Python mirror off-thread, then publish it at once."""
        staging = Path(tempfile.mkdtemp(prefix="snapshot-", dir=cache_parent))
        try:
            if not self._session_matches(session):
                return
            entries = self.device.tree()

            python_paths = [entry["path"] for entry in entries
                            if not entry["directory"] and entry["path"].lower().endswith(".py")
                            and not entry["path"].startswith(SD_ROOT + "/")]
            self.done = 0
            self.total = len(python_paths)
            for remote_path in python_paths:
                if not self._session_matches(session):
                    return
                content, _cached = self.device.read_file(remote_path, progress=False)
                local_path = (staging / remote_path.lstrip("/")).resolve()
                if not local_path.is_relative_to(staging.resolve()):
                    raise ValueError("Invalid path in ESP32 language index")
                local_path.parent.mkdir(parents=True, exist_ok=True)
                local_path.write_text(content, encoding="utf-8")
                self.done += 1
            if not self._session_matches(session):
                return

            with self.lock:
                if not self._session_matches(session):
                    return
                old_root = self.root
                with self.cache_lock:
                    self.root = str(staging)
                    self.session = session
                    self.refresh_at = time.monotonic()
                    self.error = ""
                    self.hover_cache.clear()
                    self.projects.pop(old_root, None)
                if old_root and old_root != str(staging):
                    shutil.rmtree(old_root, ignore_errors=True)
                staging = None
        except Exception as exc:
            self.error = str(exc)[:240]
            print("[language] ESP32 project cache refresh failed:", exc)
        finally:
            if staging is not None:
                shutil.rmtree(staging, ignore_errors=True)
            refresh_again = False
            with self.cache_lock:
                if self.refreshing_session == session:
                    self.refreshing_session = None
                    refresh_again = self.dirty
                    self.dirty = False
            if refresh_again:
                self.schedule(session, force=True)

    def schedule(self, session, force=False):
        """Start or coalesce a full board-code refresh without blocking its caller."""
        with self.cache_lock:
            now = time.monotonic()
            if not force and self.session == session and self.root and \
                    now - self.refresh_at < self.REFRESH_INTERVAL:
                return
            if self.refreshing_session == session:
                self.dirty = self.dirty or force
                return
            if not force and now < self.retry_at:
                return
            cache_parent = self._ensure_temp()
            self.refreshing_session = session
            self.retry_at = now + self.RETRY_DELAY
            self.done = 0
            self.total = 0
            self.error = ""
            threading.Thread(
                target=self._refresh_snapshot,
                args=(session, cache_parent),
                name="esp32-language-index",
                daemon=True,
            ).start()

    def request(self, data):
        """Answer one editor language request (hover, definition, references)."""
        if jedi is None:
            raise RuntimeError(
                "Python language features require Jedi. Run: python -m pip install -r requirements.txt"
            )
        method = str(data.get("method") or "")
        if not self.device.connected and method != "signature":
            raise RuntimeError("Connect the ESP32 before using project language features.")
        session = self.device_session()
        with self.lock:
            if self.device.connected:
                self.schedule(session)
            if self.device.connected and self.session == session and self.root:
                project_root = Path(self.root)
            else:
                project_root = self._ensure_temp() / ("warming-up" if self.device.connected else "offline")
                project_root.mkdir(parents=True, exist_ok=True)
            relative_path = normalize_path(data.get("path") or "/__editor_buffer__.py")
            target = (project_root / relative_path.lstrip("/")).resolve()
            if not target.is_relative_to(project_root.resolve()):
                raise ValueError("Invalid ESP32 project path")
            if target.suffix.lower() != ".py":
                raise ValueError("Language features are available for Python files.")
            code = str(data.get("code") or "")
            line = max(1, int(data.get("line") or 1))
            column = max(0, int(data.get("column") or 0))
            root_key = str(project_root.resolve())
            hover_key = None
            if method == "hover":
                digest = hashlib.blake2b(code.encode("utf-8"), digest_size=16).digest()
                hover_key = (root_key, str(target), digest, line, column)
                cached = self.hover_cache.get(hover_key)
                if cached is not None:
                    created, results = cached
                    if time.monotonic() - created < self.HOVER_TTL:
                        return {"results": results}
                    self.hover_cache.pop(hover_key, None)
            project = self.projects.get(root_key)
            if project is None:
                added_sys_path = [str(MICROPYTHON_STUBS)] if MICROPYTHON_STUBS and \
                    MICROPYTHON_STUBS.is_dir() else []
                project = jedi.Project(
                    root_key,
                    added_sys_path=added_sys_path,
                    load_unsafe_extensions=False,
                )
                self.projects[root_key] = project
            script = jedi.Script(code=code, path=str(target), project=project)

            def describe(name):
                module_path = getattr(name, "module_path", None)
                try:
                    resolved_module = Path(module_path).resolve() if module_path else None
                    path = resolved_module.relative_to(project_root.resolve()).as_posix() \
                        if resolved_module and resolved_module.is_relative_to(
                            project_root.resolve()) else None
                    if path:
                        path = "/" + path
                except (OSError, ValueError):
                    path = None
                return {
                    "name": getattr(name, "name", ""),
                    "description": getattr(name, "description", ""),
                    "doc": (name.docstring() or "")[:1200],
                    "path": path,
                    "line": getattr(name, "line", None),
                    "column": getattr(name, "column", None),
                    "type": getattr(name, "type", ""),
                }

            if method == "definition":
                names = script.goto(line, column, follow_imports=True,
                                    follow_builtin_imports=False)
                return {"results": [describe(name) for name in names[:20]]}
            if method == "complete":
                names = script.complete(line, column)
                results = []
                for name in names[:100]:
                    results.append({
                        "name": name.name,
                        "complete": name.complete,
                        "description": name.description,
                        "doc": (name.docstring() or "")[:800],
                        "type": name.type,
                    })
                return {"results": results}
            if method == "signature":
                signatures = script.get_signatures(line, column)
                results = []
                for signature in signatures[:5]:
                    params = list(signature.params)
                    results.append({
                        "name": signature.name,
                        "params": [{"name": param.name, "description": param.description}
                                   for param in params],
                        "active_param": signature.index,
                        "doc": (signature.docstring() or "")[:800],
                    })
                return {"results": results}
            if method == "references":
                names = script.get_references(line, column, include_builtins=False,scope="project")
                return {"results": [describe(name) for name in names[:300]]}
            if method == "hover":
                names = script.help(line, column)
                if not names:
                    names = script.infer(line, column)
                results = [describe(name) for name in names[:10]]
                self.hover_cache[hover_key] = (time.monotonic(), results)
                if len(self.hover_cache) > 128:
                    self.hover_cache.pop(next(iter(self.hover_cache)))
                return {"results": results}
            raise ValueError("Unknown language feature")
