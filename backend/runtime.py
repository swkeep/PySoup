#                _
#               | |
#   _____      _| | _____  ___ _ __
#  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
#  \__ \\ V  V /|   <  __/  __/ |_) |
#  |___/ \_/\_/ |_|\_\___|\___| .__/
#                             | |
#                             |_|
# https://github.com/swkeep

"""Application state shared by the request handlers."""
from __future__ import annotations

import threading

from .config import BUILD, SERVER_SESSION
from .device import Device, serial_available, websocket_available
from .language import LanguageService
from .transfers import TransferTracker


class Workbench:
    """One backend process: a device session, transfer tracker and indexer."""

    def __init__(self, device=None, transfers=None):
        if device is None:
            transfers = transfers or TransferTracker()
            device = Device(transfers)
        self.device = device
        self.transfers = transfers or device.transfers
        self.language = LanguageService(device)
        self.session = SERVER_SESSION
        self.shell_lock = threading.RLock()
        self.shell_session = None

    def status(self):
        """Connection and board language-index state for the UI."""
        return {
            "build": BUILD,
            "device": {
                "connected": self.device.connected,
                "port": self.device.port_name,
                "transport": getattr(self.device, "transport", ""),
            },
            "device_info": getattr(self.device, "device_info", None),
            "sd": self.device.sd_status(),
            "pyserial": serial_available,
            "webrepl": websocket_available,
            "language_service": "jedi" if self.language.available else None,
            "language_cache": self.language.status(),
            "session": SERVER_SESSION,
        }
