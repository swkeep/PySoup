#                _
#               | |
#   _____      _| | _____  ___ _ __
#  / __\ \ /\ / / |/ / _ \/ _ \\ '_ \
#  / __ \ V  V /|   <  __/  __/ |_) |
#  \___/ \_/\_/ |_|\_\___|_| .__/
#                             | |
# https://github.com/swkeep

"""Application state shared by the request handlers."""
from __future__ import annotations

import threading

from .config import BUILD, SERVER_SESSION
from .device import Device, list_ports, serial_available, websocket_available
from .language import LanguageService
from .transfers import TransferTracker


class DeviceSession:
    """One independent connection and its board-scoped services."""

    def __init__(self, device_id, transport, device=None, transfers=None):
        self.id = device_id
        self.transport = transport
        self.device = device or Device(transfers or TransferTracker())
        self.transfers = self.device.transfers
        self.language = LanguageService(self.device)
        self.shell_lock = threading.RLock()
        self.shell_session = None
        self.host = ""
        self.address = ""

    def public(self):
        return {
            "id": self.id,
            "connected": self.device.connected,
            "port": self.device.port_name or self.address,
            "transport": self.transport,
            "host": self.host,
            "device_info": self.device.device_info,
            "sd": self.device.sd_status(),
            "language_cache": self.language.status(),
        }


class Workbench:
    """One workbench with multiple independently connected board sessions."""

    def __init__(self, device=None, transfers=None):
        self._lock = threading.RLock()
        self.sessions = {}
        self.active_device_id = ""
        self._empty_device = device or Device(transfers or TransferTracker())
        self.session = SERVER_SESSION

        # Preserve dependency-injected connected devices used by embedders.
        if device and device.connected:
            transport = getattr(device, "transport", "serial") or "serial"
            device_id = self.device_id(transport, device.port_name)
            self.sessions[device_id] = DeviceSession(device_id, transport, device=device)
            self.active_device_id = device_id

    @staticmethod
    def device_id(transport, address, port=8266):
        if transport == "webrepl":
            return "webrepl:%s:%s" % (str(address).strip().strip("[]").lower(), int(port))
        return "serial:%s" % str(address).strip()

    @property
    def device(self):
        session = self.get_session(self.active_device_id, required=False)
        return session.device if session else self._empty_device

    @property
    def transfers(self):
        session = self.get_session(self.active_device_id, required=False)
        return session.transfers if session else self._empty_device.transfers

    @property
    def language(self):
        session = self.get_session(self.active_device_id, required=False)
        return session.language if session else LanguageService(self._empty_device)

    def get_session(self, device_id=None, required=True):
        with self._lock:
            selected = self.active_device_id if device_id in (None, "") else str(device_id)
            session = self.sessions.get(selected)
        if session is None and required:
            raise RuntimeError("Select a connected ESP32 first.")
        if session is not None and not session.device.connected and required:
            raise RuntimeError("The selected ESP32 is disconnected. Reconnect it before using the board.")
        return session

    def request_session(self, request, required=True):
        return self.get_session(request.headers.get("x-device-id", ""), required=required)

    def connected_sessions(self):
        with self._lock:
            return [session for session in self.sessions.values() if session.device.connected]

    def connect(self, transport, address, password="", port=8266, baud=115200):
        device_id = self.device_id(transport, address, port)
        with self._lock:
            existing = self.sessions.get(device_id)
            if existing and existing.device.connected:
                self.active_device_id = device_id
                return existing

        session = DeviceSession(device_id, transport)
        session.address = str(address).strip().strip("[]")
        try:
            if transport == "webrepl":
                session.device.connect_webrepl(address, password, port)
                session.host = str(address).strip().strip("[]")
            else:
                session.device.connect(address, baud)
        except Exception:
            session.device.disconnect()
            raise

        with self._lock:
            self.sessions[device_id] = session
            self.active_device_id = device_id
        return session

    def select(self, device_id):
        session = self.get_session(device_id)
        with self._lock:
            self.active_device_id = session.id
        return session

    def disconnect_port(self, port):
        """Close any serial sessions on a port, e.g. before esptool flashes it."""
        removed = []
        with self._lock:
            for session in list(self.sessions.values()):
                if session.transport == "serial" and session.device.port_name == port:
                    self.sessions.pop(session.id, None)
                    session.device.disconnect()
                    removed.append(session.id)
            if self.active_device_id in removed:
                connected = [item for item in self.sessions.values() if item.device.connected]
                self.active_device_id = connected[-1].id if connected else ""
        return removed

    def disconnect(self, device_id=None):
        session = self.get_session(device_id)
        with self._lock:
            self.sessions.pop(session.id, None)
            session.device.disconnect()
            if self.active_device_id == session.id:
                connected = [item for item in self.sessions.values() if item.device.connected]
                self.active_device_id = connected[-1].id if connected else ""
        return self.status()

    def status(self):
        # A serial handle can remain marked open after a USB cable is removed.
        # Compare it with the OS port list so API status reflects the physical
        # disconnect promptly. WebREPL exposes socket closure through is_open.
        try:
            available_ports = {item.device for item in list_ports.comports()} if list_ports else None
        except Exception:
            available_ports = None
        with self._lock:
            sessions = list(self.sessions.values())
            for session in sessions:
                if (session.transport == "serial" and session.device.connected
                        and available_ports is not None and session.address not in available_ports):
                    session.device.disconnect()
            devices = [session.public() for session in sessions]
            active_id = self.active_device_id
            active = self.sessions.get(active_id)
        if active and not active.device.connected:
            active = None
        return {
            "build": BUILD,
            "active_device_id": active.id if active else "",
            "devices": devices,
            "device": {
                "id": active.id if active else "",
                "connected": bool(active),
                "port": active.device.port_name if active else "",
                "transport": active.transport if active else "",
            },
            "device_info": active.device.device_info if active else None,
            "sd": active.device.sd_status() if active else None,
            "pyserial": serial_available,
            "webrepl": websocket_available,
            "language_service": "jedi" if active and active.language.available else None,
            "language_cache": active.language.status() if active else None,
            "session": SERVER_SESSION,
        }
