#                _
#               | |
#   _____      _| | _____  ___ _ __
#  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
#  \__ \\ V  V /|   <  __/  __/ |_) |
#  |___/ \_/\_/ |_|\_\___|\___| .__/
#                             | |
#                             |_|
# https://github.com/swkeep

"""Progress for device file transfers, polled by the UI while it waits."""
from __future__ import annotations

import threading
import time


class TransferTracker:
    """Thread-safe snapshot of the transfer currently running on a device."""

    def __init__(self):
        self._lock = threading.Lock()
        self._state = {
            "active": False, "kind": "", "path": "", "done": 0, "total": 0, "started": 0.0,
        }

    def begin(self, kind, path, total):
        with self._lock:
            self._state.update(
                active=True, kind=kind, path=path, done=0,
                total=int(total or 0), started=time.time(),
            )

    def update(self, done, path=None):
        with self._lock:
            self._state["done"] = max(self._state["done"], int(done or 0))
            if path is not None:
                self._state["path"] = path

    def finish(self):
        with self._lock:
            self._state.update(active=False, done=self._state["total"])

    def snapshot(self):
        with self._lock:
            return dict(self._state)
