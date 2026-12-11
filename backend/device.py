#                _
#               | |
#   _____      _| | _____  ___ _ __
#  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
#  \__ \\ V  V /|   <  __/  __/ |_) |
#  |___/ \_/\_/ |_|\_\___|\___| .__/
#                             | |
#                             |_|
# https://github.com/swkeep

"""MicroPython raw-REPL session over USB serial or WebREPL."""
from __future__ import annotations

import base64
import functools
import ipaddress
import re
import threading
import time
import zlib

from .board_scripts import (
    MOUNT_SD_SCRIPT,
    MOVE_SCRIPT,
    UNMOUNT_SD_SCRIPT,
    WRITE_PROLOGUE,
)
from .config import BAUD, SD_DEFAULTS, SD_DRIVER_PATH, SD_DRIVER_SOURCE, SD_ROOT
from .delta import content_checksum, diff_plan
from .paths import normalize_path
from .transfers import TransferTracker

try:
    import serial
    from serial.tools import list_ports
except ImportError: 
    serial = None
    list_ports = None

serial_available = serial is not None

try:
    import websocket
except ImportError:
    websocket = None

websocket_available = websocket is not None

COMPRESS_CHUNK = 8192      # larger frames mean fewer raw-REPL round trips
COMPRESS_MIN = 256         # below this the framing overhead is not worth it


class WebReplPort:
    """A byte-stream view of MicroPython WebREPL's text WebSocket."""

    def __init__(self, ws):
        self.ws = ws
        self._read_buffer = bytearray()
        self._read_lock = threading.Lock()
        self._write_lock = threading.Lock()
        self._closed = False

    @property
    def is_open(self):
        return not self._closed and bool(getattr(self.ws, "connected", True))

    def read(self, size=1):
        if size <= 0 or not self.is_open:
            return b""
        with self._read_lock:
            while not self._read_buffer and self.is_open:
                try:
                    message = self.ws.recv()
                except websocket.WebSocketTimeoutException:
                    return b""
                except websocket.WebSocketConnectionClosedException:
                    self._closed = True
                    return b""
                if isinstance(message, str):
                    self._read_buffer.extend(message.encode("utf-8"))
                elif message:
                    self._read_buffer.extend(message)
                else:
                    return b""
            data = bytes(self._read_buffer[:size])
            del self._read_buffer[:size]
            return data

    def write(self, data):
        if not self.is_open:
            raise RuntimeError("The WebREPL connection is closed")
        try:
            message = bytes(data).decode("utf-8")
        except UnicodeDecodeError as exc:
            raise RuntimeError("WebREPL accepts UTF-8 text only") from exc
        # Bound frame size for WebREPL implementations with smaller buffers;
        # the raw REPL consumes the bytes as one stream across these frames.
        with self._write_lock:
            for start in range(0, len(message), 512):
                self.ws.send(message[start:start + 512])
        return len(data)

    def reset_input_buffer(self):
        self._read_buffer.clear()

    def close(self):
        if self._closed:
            return
        self._closed = True
        try:
            self.ws.close()
        except Exception:
            pass


def _transaction(method):
    """Hold the REPL for a whole multi-command operation.

    A script runs in the board's global namespace: uploading a file uses `_f`,
    and so does reading one. If the language index runs between two chunks, each
    side overwrites the other's handle and the file is truncated or mixed. The
    device lock is re-entrant, so the inner execute() calls still work.
    """
    @functools.wraps(method)
    def wrapper(self, *args, **kwargs):
        with self.lock:
            return method(self, *args, **kwargs)
    return wrapper


def _board_error(result):
    """The final line of a board traceback, which is the actual message."""
    lines = [line for line in str(result.get("stderr") or "").splitlines() if line.strip()]
    return (lines[-1] if lines else "the board did not say why")[:160]


class Device:
    """MicroPython raw-REPL session over USB serial or WebREPL."""

    CACHE_LIMIT = 64
    # Files are streamed through a single open handle, the way Thonny does it:
    # open once, send base64 blocks, close, then check the byte count. One
    # round trip per block instead of an open/write/close per 384 bytes.
    WRITE_BLOCK = 8192  # base64 characters, a multiple of 4

    def __init__(self, transfers=None):
        self.lock = threading.RLock()
        self.transfers = transfers or TransferTracker()
        self.port = None
        self.port_name = ""
        self.transport = ""
        self.baud = BAUD
        self._buffer = bytearray()
        self.cache = {}
        self.sd_mounted = False
        self.sd_path = SD_ROOT
        self.sd_managed = False
        self._zlib = None      # None = not probed yet, then True/False
        self.device_info = None
        self.session = 0       # bumped on connect; stale entries get re-checked

    @property
    def connected(self):
        return bool(self.port and getattr(self.port, "is_open", False))

    def connect(self, port_name, baud=BAUD):
        if serial is None:
            raise RuntimeError("pyserial is missing. Run: python -m pip install -r requirements.txt")
        if not port_name:
            raise ValueError("Choose a serial port first")
        self.disconnect()
        try:
            port = serial.Serial(port_name, int(baud), timeout=0.02, write_timeout=10)
        except Exception as exc:
            raise RuntimeError("Could not open %s: %s" % (port_name, exc)) from exc
        self.port, self.port_name, self.transport, self.baud = port, port_name, "serial", int(baud)
        self._buffer.clear()
        if not self._enter_raw_repl():
            self.disconnect()
            raise RuntimeError(
                "No MicroPython raw REPL on %s. Check the cable, firmware and baud rate, "
                "close Thonny or any other serial monitor, and make sure the board's "
                "program lets Ctrl-C interrupt it." % port_name
            )
        # Keep cached bytes across reconnects: they are re-validated against the
        # board's checksum before use, so a reconnect never costs a full
        # rewrite just because the PC forgot what the file looked like.
        self.session += 1
        self._zlib = None
        # A card mounted by boot.py should appear without helper mounting.
        detected_sd = self._detect_sd()
        self.sd_path = detected_sd or SD_ROOT
        self.sd_mounted = bool(detected_sd)
        self.sd_managed = False
        return {"connected": True, "port": port_name}

    def disconnect(self):
        with self.lock:
            port, self.port = self.port, None
            self.port_name = ""
            self.transport = ""
            self.device_info = None
            self._buffer.clear()
            self._zlib = None
            self.sd_mounted = False
            self.sd_managed = False
            self.sd_path = SD_ROOT
            if port:
                try:
                    port.close()
                except Exception:
                    pass

    def connect_webrepl(self, host, password, port=8266):
        """Connect to the board's official WebREPL terminal over Wi-Fi."""
        if websocket is None:
            raise RuntimeError(
                "WebREPL support is missing. Run: python -m pip install -r requirements.txt"
            )
        host = str(host or "").strip().strip("[]")
        password = str(password or "")
        if not host:
            raise ValueError("Enter the ESP32 IP address or hostname")
        if not password or "\n" in password or "\r" in password:
            raise ValueError("Enter the WebREPL password on one line")
        try:
            port = int(port)
        except (TypeError, ValueError) as exc:
            raise ValueError("WebREPL port must be a number") from exc
        if not 1 <= port <= 65535:
            raise ValueError("WebREPL port must be between 1 and 65535")
        try:
            address = ipaddress.ip_address(host)
            authority = "[%s]" % host if address.version == 6 else host
        except ValueError:
            label = r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
            if len(host) > 253 or not re.fullmatch(r"%s(?:\.%s)*\.?" % (label, label), host):
                raise ValueError("Enter an IP address or hostname without a URL or path")
            authority = host

        self.disconnect()
        ws = None
        endpoint = "ws://%s:%d/" % (authority, port)
        try:
            ws = websocket.create_connection(
                endpoint,
                timeout=5,
                enable_multithread=True,
                suppress_origin=True,
            )
            # WebREPL asks for its password before forwarding the normal REPL
            # stream. Read only through that prompt, leaving later frames for
            # the raw-REPL handshake.
            prompt = bytearray()
            deadline = time.monotonic() + 6
            while b": " not in prompt and time.monotonic() < deadline:
                try:
                    message = ws.recv()
                except websocket.WebSocketTimeoutException:
                    continue
                if not message:
                    break
                prompt.extend(message.encode("utf-8") if isinstance(message, str) else message)
                if len(prompt) > 8192:
                    break
            if b": " not in prompt:
                raise RuntimeError("The board did not show the WebREPL password prompt")
            ws.send(password + "\n")
            ws.settimeout(0.05)
        except Exception as exc:
            if ws is not None:
                try:
                    ws.close()
                except Exception:
                    pass
            if isinstance(exc, (ValueError, RuntimeError)):
                raise
            raise RuntimeError("Could not open WebREPL at %s:%d: %s" % (host, port, exc)) from exc

        connection_name = "Wi-Fi %s:%d" % (host, port)
        self.port = WebReplPort(ws)
        self.port_name = connection_name
        self.transport = "webrepl"
        self.baud = 0
        self._buffer.clear()
        if not self._enter_raw_repl(timeout=10):
            self.disconnect()
            raise RuntimeError(
                "Could not enter the ESP32 raw REPL over WebREPL. Check the password, "
                "the board's MicroPython firmware, and that WebREPL is enabled."
            )
        self.session += 1
        self._zlib = None
        detected_sd = self._detect_sd()
        self.sd_path = detected_sd or SD_ROOT
        self.sd_mounted = bool(detected_sd)
        self.sd_managed = False
        return {"connected": True, "port": connection_name}

    def _enter_raw_repl(self, timeout=8):
        """Interrupt whatever runs on the board until a command really works.

        Boards that run their own program (a web server, for example) need more
        than one Ctrl-C, and "you are in the raw REPL" cannot be inferred from a
        ">" alone because the friendly prompt ends in ">>>". A throwaway
        command is the only proof that commands are accepted.
        """
        if not self.connected:
            return False
        end = time.time() + timeout
        while time.time() < end:
            try:
                self.port.reset_input_buffer()
                self._buffer.clear()
                self.port.write(b"\x03")
                time.sleep(0.2)
                self.port.write(b"\x03\x03\x01")
                if b">" not in self._read_until(b">", 1.5):
                    continue
                probe = self.execute("print('ok')\n", timeout=4, _recovering=True)
                if "ok" in probe["stdout"]:
                    return True
            except Exception:
                pass
        return False

    def _read_until(self, marker, timeout, on_data=None, on_chunk=None,
                    discard_streamed=False):
        """Read up to and including marker, keeping anything that followed it."""
        end = time.time() + timeout
        buffer = self._buffer
        streamed = 0

        def stream_ready():
            nonlocal streamed
            index = buffer.find(marker)
            stream_end = index if index != -1 else len(buffer)
            if on_chunk is not None and stream_end > streamed:
                on_chunk(bytes(buffer[streamed:stream_end]))
                streamed = stream_end
            if discard_streamed and streamed:
                del buffer[:streamed]
                streamed = 0

        while marker not in buffer and time.time() < end:
            stream_ready()
            try:
                chunk = self.port.read(512)
            except Exception:
                break
            if chunk:
                buffer.extend(chunk)
                if on_data is not None:
                    on_data(len(buffer))
        index = buffer.find(marker)
        stream_ready()
        index = buffer.find(marker)
        if index == -1:
            data = bytes(buffer)
            buffer.clear()
            return data
        cut = index + len(marker)
        data = bytes(buffer[:cut])
        del buffer[:cut]
        return data

    def _require(self):
        if not self.connected:
            raise RuntimeError("Choose an ESP32 port in the toolbar and connect first.")

    def execute(self, code, mode="exec", timeout=30, on_output=None, on_chunk=None,
                discard_output=False, _recovering=False):
        with self.lock:
            self._require()
            payload = code
            if mode == "eval":
                payload = (
                    "try:\n"
                    "    print(repr(eval(%r)))\n"
                    "except SyntaxError:\n"
                    "    exec(%r)\n" % (code, code)
                )
            try:
                self.port.write(payload.encode("utf-8") + b"\x04")
            except Exception as exc:
                raise RuntimeError("Serial write failed: %s" % exc) from exc
            accepted = self._read_until(b"OK", 4)
            if b"OK" not in accepted:
                text = accepted.decode("utf-8", "replace").strip()
                if not _recovering and self.connected:
                    self._enter_raw_repl(timeout=5)
                raise RuntimeError("The board did not accept the command. " + (text or "Try reconnecting."))
            out = self._read_until(
                b"\x04", timeout, on_output, on_chunk,
                discard_streamed=discard_output,
            )
            if not out.endswith(b"\x04"):
                # The command is still occupying the raw REPL. Interrupt it
                # and re-enter raw mode before releasing the device lock.
                try:
                    recovered = self._enter_raw_repl(timeout=5)
                except Exception:
                    recovered = False
                if recovered:
                    raise RuntimeError(
                        "ESP32 command timed out after %s seconds; it was interrupted."
                        % timeout
                    )
                raise RuntimeError(
                    "ESP32 command timed out after %s seconds and the raw REPL could not be "
                    "recovered. Reconnect to the board."
                    % timeout
                )
            err = self._read_until(b"\x04", 5)
            self._read_until(b">", 3)
            return {
                "stdout": out.replace(b"\x04", b"").decode("utf-8", "replace"),
                "stderr": err.replace(b"\x04", b"").decode("utf-8", "replace"),
                "error": None,
                "vars": [],
            }

    def send_input_line(self, line):
        """Send one line to a running program that is waiting on stdin."""
        self._require()
        line = str(line)
        if "\n" in line or "\r" in line or "\x04" in line or "\x00" in line:
            raise ValueError("Enter one line of input")
        try:
            # MicroPython's serial REPL uses carriage return for Enter.
            self.port.write(line.encode("utf-8") + b"\r")
        except Exception as exc:
            raise RuntimeError("Could not send input to the board: %s" % exc) from exc

    def interrupt(self):
        # No lock: this must be able to cut short a running execute() call.
        self._require()
        try:
            self._buffer.clear()
            self.port.write(b"\x03\x03")
            self.port.write(b"\x01")
        except Exception as exc:
            raise RuntimeError("Could not interrupt the board: %s" % exc) from exc

    def restart(self):
        with self.lock:
            self._require()
            self._buffer.clear()
            self.port.write(b"\x03\x03\x02")
            time.sleep(0.2)
            self.port.write(b"\x04")          # soft reboot
            time.sleep(0.7)
            self.port.reset_input_buffer()
            self.port.write(b"\x03\x03\x01")  # back into the raw REPL
            self._read_until(b">", 6)
            # A soft reboot resets board globals and may run boot.py code that
            # changes files. Force cached files to be fingerprinted before reuse.
            self.session += 1
            self._zlib = None
            detected_sd = self._detect_sd()
            self.sd_path = detected_sd or SD_ROOT
            self.sd_mounted = bool(detected_sd)
            self.sd_managed = False

    def variables(self):
        script = (
            "_out=[]\n"
            "for _k in sorted(globals()):\n"
            " if _k.startswith('_'): continue\n"
            " try: _out.append('%s\\t%s\\t%s' % (_k, type(globals()[_k]).__name__, repr(globals()[_k])[:120]))\n"
            " except Exception: pass\n"
            "print('\\n'.join(_out))\n"
        )
        try:
            result = self.execute(script, timeout=10)
        except Exception:
            return []
        items = []
        for line in result["stdout"].splitlines():
            parts = line.split("\t", 2)
            if len(parts) == 3:
                items.append({"name": parts[0], "type": parts[1], "repr": parts[2]})
        return items[:300]

    def background_tasks(self):
        """List cooperative workers with top-level or _shared running flags."""
        script = (
            "_task_sources=[('',globals())]\n"
            "_task_shared=globals().get('_shared')\n"
            "if isinstance(_task_shared,dict):\n"
            " _task_sources.append(('_shared',_task_shared))\n"
            "for _task_source,_task_values in _task_sources:\n"
            " for _task_key in sorted(_task_values):\n"
            "  if _task_key.endswith('_running') and isinstance(_task_values[_task_key],bool) and _task_values[_task_key]:\n"
            "   _task_base=_task_key[:-8].strip('_')\n"
            "   _task_name=_task_base.replace('_',' ')\n"
            "   _task_name=_task_name[:1].upper()+_task_name[1:]\n"
            "   _task_details=[]\n"
            "   if _task_source:\n"
            "    for _task_suffix in ('value','count'):\n"
            "     _task_detail_key=_task_base+'_'+_task_suffix\n"
            "     if _task_detail_key in _task_values:\n"
            "      _task_details.append(_task_suffix+'='+repr(_task_values[_task_detail_key])[:48])\n"
            "   _task_id=(_task_source and 'dict:'+_task_source+':'+_task_key) or _task_key\n"
            "   print(_task_id+'\\t'+_task_name+'\\t'+', '.join(_task_details))\n"
        )
        result = self.execute(script, timeout=10)
        if result["stderr"].strip():
            raise RuntimeError(_board_error(result))
        tasks = []
        for line in result["stdout"].splitlines():
            flag, separator, remainder = line.partition("\t")
            if separator and flag.endswith("_running"):
                name, _, details = remainder.partition("\t")
                tasks.append({"id": flag, "name": name or flag[:-8], "details": details})
        return tasks

    def stop_background_task(self, task_id):
        """Ask one cooperative background worker to stop at its next flag check."""
        task_id = str(task_id or "")
        global_flag = re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*_running", task_id)
        shared_flag = re.fullmatch(r"dict:_shared:[A-Za-z_][A-Za-z0-9_]*_running", task_id)
        if not global_flag and not shared_flag:
            raise ValueError("Invalid background task id.")
        task_flag = task_id.split(":", 2)[2] if shared_flag else task_id
        task_source = "_shared" if shared_flag else ""
        script = (
            "_task_flag=%r\n"
            "_task_source=%r\n"
            "_task_mapping=globals()\n"
            "if _task_source:\n"
            " _task_mapping=globals().get(_task_source)\n"
            "_task_value=None\n"
            "if isinstance(_task_mapping,dict):\n"
            " _task_value=_task_mapping.get(_task_flag)\n"
            "if isinstance(_task_value,bool) and _task_value:\n"
            " _task_mapping[_task_flag]=False\n"
            " print('stopping\\t'+_task_flag)\n"
            "else:\n"
            " print('not-running\\t'+_task_flag)\n"
            % (task_flag, task_source)
        )
        result = self.execute(script, timeout=10)
        if result["stderr"].strip():
            raise RuntimeError(_board_error(result))
        return result["stdout"].strip().startswith("stopping\t")

    def complete(self, expr):
        """Attribute names for a dotted expression, evaluated on the board."""
        script = (
            "try:\n"
            " _o=%s\n"
            " print('\\n'.join([_n for _n in dir(_o) if not _n.startswith('_')]))\n"
            "except Exception:\n"
            " pass\n" % expr
        )
        try:
            result = self.execute(script, timeout=10)
        except Exception:
            return []
        names = [line.strip() for line in result["stdout"].splitlines() if line.strip()]
        return [{"name": name, "type": "property"} for name in names[:200]]

    # -- device filesystem -------------------------------------------------
    def files(self, path="/", strict=False):
        folder = normalize_path(path)
        script = (
            "import os\n"
            "_p=%r\n"
            "for _n in sorted(os.listdir(_p)):\n"
            " _q=(_p.rstrip('/')+'/'+_n) if _p!='/' else '/'+_n\n"
            " try:\n"
            "  _s=os.stat(_q); _d=bool(_s[0]&0x4000); print(('D' if _d else 'F')+'\\t'+_n+'\\t'+str(_s[6]))\n"
            " except Exception: print('F\\t'+_n+'\\t0')\n" % folder
        )
        result = self.execute(script, timeout=15)
        if strict and result["stderr"].strip():
            raise RuntimeError("Could not list %s: %s" % (folder, _board_error(result)))
        entries = []
        for line in result["stdout"].splitlines():
            bits = line.split("\t", 2)
            if len(bits) == 3 and bits[0] in ("D", "F"):
                entries.append({
                    "name": bits[1],
                    "directory": bits[0] == "D",
                    "size": int(bits[2] or 0),
                    "path": (folder.rstrip("/") + "/" + bits[1]) or "/",
                })
        entries.sort(key=lambda item: (not item["directory"], item["name"].lower()))
        return entries

    @_transaction
    def walk(self, strict=False):
        """List every board file and directory without a whole-tree output cap.

        With strict=True a folder that cannot be listed raises instead of
        disappearing from the result, so a backup never silently drops files.
        """
        entries = []
        folders = ["/"]
        while folders:
            folder = folders.pop()
            children = self.files(folder, strict=strict)
            entries.extend(children)
            folders.extend(entry["path"] for entry in children if entry["directory"])
        return entries

    def tree(self):
        """List every board path, one directory at a time to avoid output caps."""
        return self.walk()

    @_transaction
    def _read_bytes(self, path, progress=True):
        target = normalize_path(path)
        script = (
            "import ubinascii\n"
            "_f=open(%r,'rb')\n"
            "while True:\n"
            " _b=_f.read(1024)\n"
            " if not _b: break\n"
            " print(ubinascii.b2a_base64(_b).decode().strip())\n"
            "_f.close()\n" % target
        )
        size = 0
        try:
            stat = self.execute("import os\nprint(os.stat(%r)[6])\n" % target, timeout=10)
            size = int(stat["stdout"].strip() or 0)
        except Exception:
            size = 0
        if progress:
            self.transfers.begin("read", target, size)
        try:
            streamed = None
            if progress:
                streamed = lambda count: self.transfers.update(
                    min(size, count * 3 // 4) if size else count
                )
            result = self.execute(script, timeout=60, on_output=streamed)
            return b"".join(
                base64.b64decode(line) for line in result["stdout"].splitlines() if line.strip()
            )
        finally:
            if progress:
                self.transfers.finish()

    @_transaction
    def stream_file(self, path, sink, block=8192, on_progress=None):
        """Read a board file block by block and hand each block to sink.

        One execute() per block keeps every raw-REPL call short, so a large
        file cannot hit the single-command timeout that used to cut backups
        short. Returns the number of bytes read.
        """
        target = normalize_path(path)
        try:
            stat = self.execute("import os\nprint(os.stat(%r)[6])\n" % target, timeout=10)
            size = int(stat["stdout"].strip() or 0)
        except Exception:
            size = 0
        if size <= 0:
            data = self._read_bytes(target, progress=False)
            if data:
                sink(data)
            return len(data)
        done = 0
        while done < size:
            script = (
                "import ubinascii\n"
                "_f=open(%r,'rb')\n"
                "_f.seek(%d)\n"
                "print(ubinascii.b2a_base64(_f.read(%d)).decode().strip())\n"
                "_f.close()\n" % (target, done, block)
            )
            result = self.execute(script, timeout=30)
            data = b"".join(
                base64.b64decode(line) for line in result["stdout"].splitlines() if line.strip()
            )
            if not data:
                break
            sink(data)
            done += len(data)
            if on_progress:
                on_progress(done)
        return done

    def fingerprint(self, path):
        """Size and rolling checksum of a file, computed on the board."""
        target = normalize_path(path)
        script = (
            "import os\n"
            "_p=%r\n"
            "_s=os.stat(_p)\n"
            "_h=0\n"
            "_f=open(_p,'rb')\n"
            "while True:\n"
            " _b=_f.read(512)\n"
            " if not _b: break\n"
            " for _c in _b: _h=((_h<<5)-_h+_c)&0xFFFFFFFF\n"
            "_f.close()\n"
            "print(str(_s[6])+'\\t'+str(_h))\n" % target
        )
        try:
            result = self.execute(script, timeout=20)
        except Exception:
            return None
        parts = result["stdout"].strip().split("\t")
        if len(parts) != 2 or not parts[0].isdigit() or not parts[1].isdigit():
            return None
        return {"size": int(parts[0]), "checksum": int(parts[1])}

    def stats(self):
        """Read lightweight runtime, filesystem, and CPU stats in one REPL call."""
        script = (
            "_v=[]\n"
            "try:\n import gc\n _v.extend([str(gc.mem_free()),str(gc.mem_alloc())])\n"
            "except Exception:\n _v.extend(['',''])\n"
            "try:\n import os\n _s=os.statvfs('/')\n"
            " _v.extend([str(_s[0]*_s[2]),str(_s[0]*_s[4])])\n"
            "except Exception:\n _v.extend(['',''])\n"
            "try:\n import machine\n _v.append(str(machine.freq()))\n"
            "except Exception:\n _v.append('')\n"
            "print('|'.join(_v))\n"
        )
        result = self.execute(script, timeout=10)
        parts = result["stdout"].strip().split("|")
        if len(parts) != 5:
            raise RuntimeError("Could not read ESP32 stats")
        values = [int(part) if part.isdigit() else None for part in parts]
        return {
            "heap_free": values[0], "heap_alloc": values[1],
            "flash_total": values[2], "flash_free": values[3],
            "cpu_hz": values[4], "port": self.port_name, "baud": self.baud,
        }

    def remember(self, target, raw):
        self.cache[target] = {"raw": raw, "size": len(raw),
                              "checksum": content_checksum(raw), "session": self.session}
        while len(self.cache) > self.CACHE_LIMIT:
            self.cache.pop(next(iter(self.cache)))

    def cached_bytes(self, target):
        """Cached copy of a board file, or None when it is missing or stale."""
        cached = self.cache.get(target)
        if not cached:
            return None
        if cached.get("session") == self.session:
            return cached["raw"]          # written or read by this connection
        current = self.fingerprint(target)
        if (current and current["size"] == cached["size"]
                and current["checksum"] == cached["checksum"]):
            cached["session"] = self.session
            return cached["raw"]
        self.cache.pop(target, None)
        return None

    def read_bytes(self, path, progress=True, fresh=False):
        """Raw bytes of a board file, using the cache when it is valid."""
        target = normalize_path(path)
        cached = None if fresh else self.cached_bytes(target)
        if cached is not None:
            return cached
        raw = self._read_bytes(target, progress=progress)
        self.remember(target, raw)
        return raw

    @_transaction
    def read_bytes_range(self, path, offset, length):
        """Read one bounded byte range without retaining the entire file."""
        target = normalize_path(path)
        offset = max(0, int(offset))
        length = max(0, min(int(length), 32768))
        if length == 0:
            stat = self.execute("import os\nprint(os.stat(%r)[6])\n" % target, timeout=10)
            return b"", int(stat["stdout"].strip() or 0)
        script = (
            "import ubinascii\n"
            "_f=open(%r,'rb')\n"
            "_f.seek(%d)\n"
            "_n=%d\n"
            "while _n:\n"
            " _b=_f.read(min(8192,_n))\n"
            " if not _b: break\n"
            " print(ubinascii.b2a_base64(_b).decode().strip())\n"
            " _n -= len(_b)\n"
            "_f.close()\n" % (target, offset, length)
        )
        result = self.execute(script, timeout=30)
        raw = b"".join(
            base64.b64decode(line) for line in result["stdout"].splitlines() if line.strip()
        )
        return raw, None

    @_transaction
    def read_file(self, path, progress=True, fresh=False):
        target = normalize_path(path)
        cached = None if fresh else self.cached_bytes(target)
        if cached is not None:
            return cached.decode("utf-8", "replace"), True
        raw = self._read_bytes(target, progress=progress)
        self.remember(target, raw)
        return raw.decode("utf-8", "replace"), False

    def has_zlib(self):
        """Probe the board once: does it really decompress what we compress?"""
        if self._zlib is None:
            sample = b"micropython-zlib-probe"
            payload = base64.b64encode(zlib.compress(sample, 6)).decode()
            script = (
                "import ubinascii\n"
                "try:\n"
                " import zlib\n"
                " print(ubinascii.hexlify(zlib.decompress(ubinascii.a2b_base64(%r))).decode())\n"
                "except Exception as _e:\n"
                " print('err:' + str(_e))\n" % payload
            )
            try:
                out = self.execute(script, timeout=10)["stdout"].strip().lower()
                self._zlib = out == sample.hex()
            except Exception:
                self._zlib = False
        return self._zlib

    def _chunk_size(self, total):
        return COMPRESS_CHUNK if total >= COMPRESS_MIN and self.has_zlib() \
            else self.WRITE_BLOCK * 3 // 4

    def _write_command(self, handle, chunk, prefix=""):
        """One write command for a chunk, deflated when that actually shrinks it."""
        if len(chunk) >= COMPRESS_MIN and self.has_zlib():
            packed = zlib.compress(chunk, 6)
            if len(packed) < len(chunk):
                payload = base64.b64encode(packed).decode()
                return (prefix + "%s.write(zlib.decompress(ubinascii.a2b_base64(%r)))\n"
                        % (handle, payload)), True
        payload = base64.b64encode(chunk).decode()
        return (prefix + "%s.write(ubinascii.a2b_base64(%r))\n" % (handle, payload)), False

    def _send(self, line, compressed):
        result = self.execute(line, timeout=10 + len(line) // 1000)
        if compressed and result["stderr"].strip():
            # The board cannot decode this stream: drop compression for the
            # rest of the session and let the caller fall back to a raw write.
            self._zlib = False
            raise RuntimeError("The board failed to decompress the transfer: "
                               + result["stderr"].strip())

    def _write_chunks(self, handle, data, on_progress=None):
        step = self._chunk_size(len(data))
        done = 0
        for start in range(0, len(data), step):
            chunk = data[start:start + step]
            line, compressed = self._write_command(handle, chunk)
            self._send(line, compressed)
            done += len(chunk)
            if on_progress:
                on_progress(done)
        return done

    @_transaction
    def _write_full(self, target, data):
        self.transfers.begin("write", target, len(data))
        try:
            self.execute(WRITE_PROLOGUE + "_f=open(%r,'wb')\n" % target, timeout=10)
            try:
                self._write_chunks("_f", data,
                                   lambda done: self.transfers.update(min(len(data), done)))
            finally:
                self.execute("try:\n _f.close()\nexcept Exception:\n pass\ndel _f\n", timeout=10)
        finally:
            self.transfers.finish()
        return len(data)

    @_transaction
    def _write_plan(self, target, plan):
        self.transfers.begin("write", target, plan["total"])
        try:
            self.execute(WRITE_PROLOGUE + "_f=open(%r,'r+b')\n" % target, timeout=10)
            try:
                step = self._chunk_size(plan["total"])
                done = 0
                for item in plan["ranges"]:
                    data = item["data"]
                    for pos in range(0, len(data), step):
                        chunk = data[pos:pos + step]
                        line, compressed = self._write_command(
                            "_f", chunk, "_f.seek(%d)\n" % (item["offset"] + pos))
                        self._send(line, compressed)
                        done += len(chunk)
                        self.transfers.update(done)
                if plan.get("truncate") is not None:
                    self.execute("_f.truncate(%d)\n" % plan["truncate"], timeout=10)
            finally:
                self.execute("try:\n _f.close()\nexcept Exception:\n pass\ndel _f\n", timeout=10)
        finally:
            self.transfers.finish()
        return plan["total"]

    def _verify(self, target, data):
        current = self.fingerprint(target)
        return bool(
            current
            and current["size"] == len(data)
            and current["checksum"] == content_checksum(data)
        )

    def _remove(self, path):
        try:
            self.execute("import os\ntry:\n os.remove(%r)\nexcept Exception:\n pass\n" % path,
                         timeout=10)
        except Exception:
            pass

    # Out-of-place application of an rsync delta: the board rebuilds the file
    # into a temporary name (copying unchanged blocks locally, writing only the
    # literal bytes we send) and then swaps it in. Nothing is destroyed until
    # the new file is complete, and the caller still verifies the result.
    @_transaction
    def _write_patch(self, target, plan):
        temp = target + ".__new"
        self.transfers.begin("write", target, plan["total"])
        sent = 0

        def progress(done):
            self.transfers.update(min(plan["total"], sent + done))

        try:
            self.execute(WRITE_PROLOGUE + "_s=open(%r,'rb')\n_d=open(%r,'wb')\n"
                         % (target, temp), timeout=10)
            try:
                for op in plan["ops"]:
                    if op[0] == "copy":
                        self.execute(
                            "_s.seek(%d)\n_n=%d\nwhile _n>0:\n"
                            " _b=_s.read(1024 if _n>1024 else _n)\n"
                            " if not _b: break\n"
                            " _d.write(_b)\n _n-=len(_b)\n" % (op[1], op[2]),
                            timeout=10 + op[2] // 500,
                        )
                    else:
                        self._write_chunks("_d", op[1], progress)
                        sent += len(op[1])
            finally:
                self.execute(
                    "try:\n _s.close()\nexcept Exception:\n pass\n"
                    "try:\n _d.close()\nexcept Exception:\n pass\ndel _s\ndel _d\n",
                    timeout=10)
            self.execute(
                "import os\n"
                "try:\n os.rename(%r,%r)\nexcept Exception:\n"
                " try:\n  os.remove(%r)\n except Exception:\n  pass\n"
                " os.rename(%r,%r)\n" % (temp, target, target, temp, target),
                timeout=10)
        except Exception:
            self._remove(temp)
            raise
        finally:
            self.transfers.finish()
        return plan["total"]

    @_transaction
    def write_file(self, path, content):
        target = normalize_path(path)
        data = content.encode("utf-8")
        old = self.cached_bytes(target)
        plan = diff_plan(old, data)
        mode = plan["mode"]
        reason = ""
        if mode == "full":
            reason = "no cached copy" if old is None else "patch would not save bytes"
        written = 0
        if mode == "full":
            written = self._write_full(target, data)
        elif mode in ("ranges", "patch"):
            try:
                if mode == "ranges":
                    written = self._write_plan(target, plan)
                else:
                    written = self._write_patch(target, plan)
            except Exception as exc:
                mode, reason = "full", "patch failed: %s" % exc
                written = self._write_full(target, data)
        if not self._verify(target, data):
            mode, reason = "full", "checksum mismatch"
            written = self._write_full(target, data)
            if not self._verify(target, data):
                raise RuntimeError(
                    "The board stored the wrong file contents. Check free space on the device."
                )
        self.remember(target, data)
        return {"written": written, "mode": mode, "reason": reason}

    def make_dir(self, path):
        target = normalize_path(path)
        self._checked("import os\nos.mkdir(%r)\n" % target, timeout=15)

    # -- SD card ------------------------------------------------------------
    def _checked(self, script, timeout=30):
        """Run a board script and raise the board's own error message on failure."""
        result = self.execute(script, timeout)
        message = result["stderr"].strip()
        if message:
            lines = [line for line in message.splitlines() if line.strip()]
            raise RuntimeError(lines[-1][:240] if lines else "The board rejected the command.")
        return result

    def _detect_sd(self):
        """Find an immediate root directory on a filesystem distinct from flash."""
        try:
            result = self.execute(
                "import os\n"
                "try: _root=os.statvfs('/')[0]*os.statvfs('/')[2]\n"
                "except Exception: _root=0\n"
                "try: _names=os.listdir('/')\n"
                "except Exception: _names=[]\n"
                "for _n in _names:\n"
                " _p='/' + _n\n"
                " try:\n"
                "  _s=os.statvfs(_p); _v=_s[0]*_s[2]\n"
                "  if _root and _v and _v!=_root: print(_p); break\n"
                " except Exception: pass\n",
                timeout=8,
            )
            path = result["stdout"].strip().splitlines()[-1:]
            return normalize_path(path[0]) if path and path[0].startswith("/") else None
        except Exception:
            return None

    def _recover(self, timeout=10):
        """Re-enter the raw REPL after a board reset, e.g. during an SD mount."""
        if not self._enter_raw_repl(timeout):
            return False
        # The board restarted: runtime state is gone, and cached files must be
        # re-validated before reuse.
        self.session += 1
        self._zlib = None
        self.sd_mounted = False
        self.sd_managed = False
        self.sd_path = SD_ROOT
        return True

    def sd_status(self):
        return {"mounted": bool(self.sd_mounted), "path": self.sd_path,
                "managed": bool(self.sd_managed)}

    def _ensure_sd_driver(self):
        """Make sure the SPI block driver is on the board; upload it once if not."""
        try:
            result = self.execute("import os\nprint(os.stat(%r)[6])\n" % SD_DRIVER_PATH, timeout=10)
            if not result["stderr"].strip() and int(result["stdout"].strip() or 0) > 0:
                return False
        except Exception:
            pass
        source = SD_DRIVER_SOURCE.read_text(encoding="utf-8")
        self.write_file(SD_DRIVER_PATH, source)
        return True

    def mount_sd(self, options=None):
        """Mount the SD card at /sd over the configured SPI pins."""
        self._require()
        if self.sd_mounted:
            return self.sd_status() | {"config": "already mounted"}
        settings = dict(SD_DEFAULTS)
        settings.update({key: value for key, value in (options or {}).items() if key in SD_DEFAULTS})
        settings["path"] = normalize_path((options or {}).get("path", SD_ROOT))
        uploaded = self._ensure_sd_driver()
        if not self.connected:
            raise RuntimeError(
                "The serial connection dropped while uploading sdcard.py to the board. "
                "Reconnect the port and press the SD card button again."
            )
        try:
            result = self.execute(MOUNT_SD_SCRIPT % settings, timeout=30)
        except Exception as exc:
            if self._recover():
                raise RuntimeError(
                    "The board restarted while starting the SD card. Check that a card is "
                    "inserted and that the SPI pins match the wiring. (%s)" % exc
                ) from exc
            raise
        if result["stderr"].strip() or "mounted" not in result["stdout"]:
            raise RuntimeError(
                "Could not mount the SD card: %s. Check that a card is inserted, that it is "
                "FAT-formatted, and that the SPI pins in File -> SD card settings match the "
                "wiring." % _board_error(result)
            )
        self.sd_mounted = True
        self.sd_path = settings["path"]
        self.sd_managed = True
        return {
            "mounted": True,
            "path": self.sd_path,
            "managed": True,
            "driver": "uploaded" if uploaded else "existing",
            "config": "SPI %(spi)d · sck %(sck)d · mosi %(mosi)d · miso %(miso)d · cs %(cs)d" % settings,
        }

    def unmount_sd(self):
        self._require()
        if not self.sd_managed:
            return self.sd_status()
        self._checked(UNMOUNT_SD_SCRIPT % {"path": self.sd_path}, timeout=15)
        self.sd_mounted = False
        self.sd_managed = False
        self.sd_path = SD_ROOT
        return self.sd_status()

    # -- rename and delete --------------------------------------------------
    def _forget(self, path):
        """Drop cached copies at path and below after it is moved or deleted."""
        for key in [key for key in self.cache if key == path or key.startswith(path + "/")]:
            self.cache.pop(key, None)

    def move(self, source, destination):
        src, dst = normalize_path(source), normalize_path(destination)
        if src == "/" or dst == "/":
            raise ValueError("Cannot move the board root")
        if dst == src or dst.startswith(src + "/"):
            raise ValueError("Cannot move a folder into itself")
        result = self._checked(MOVE_SCRIPT % (src, dst), timeout=60)
        self._forget(src)
        self._forget(dst)
        return {"from": src, "to": dst, "method": result["stdout"].strip() or "renamed"}

    def delete(self, path):
        target = normalize_path(path)
        if target == "/":
            raise ValueError("Cannot delete the board root")
        self._checked(
            "import os\n"
            "_p=%r\n"
            "def _rm(p):\n"
            " try:\n"
            "  _names=os.listdir(p)\n"
            " except Exception:\n"
            "  _names=None\n"
            " if _names is None:\n"
            "  os.remove(p)\n"
            "  return\n"
            " for _n in _names:\n"
            "  _rm(p+'/'+_n)\n"
            " os.rmdir(p)\n"
            "_rm(_p)\n" % target,
            timeout=30,
        )
        self._forget(target)
        return {"deleted": target}
