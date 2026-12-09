#                _
#               | |
#   _____      _| | _____  ___ _ __
#  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
#  \__ \\ V  V /|   <  __/  __/ |_) |
#  |___/ \_/\_/ |_|\_\___|\___| .__/
#                             | |
#                             |_|
# https://github.com/swkeep

"""Flash an ESP32 firmware image over USB serial with esptool."""
from __future__ import annotations

import base64
import binascii
import os
import re
import shutil
import subprocess
import sys
import tempfile

ADDRESS = re.compile(r"^0x[0-9a-fA-F]{1,8}$")
MAX_IMAGE = 16 * 1024 * 1024
FLASH_TIMEOUT = 300


def _esptool_command():
    """Prefer the installed module, then fall back to a command on PATH."""
    try:
        import esptool  # noqa: F401
        return [sys.executable, "-m", "esptool"]
    except Exception:
        pass
    executable = shutil.which("esptool.py") or shutil.which("esptool")
    return [executable] if executable else None


def flash_firmware(workbench, body):
    """Write a base64 firmware payload to the board's flash.

    The caller's existing serial session on that port is closed first, so the
    raw REPL cannot fight esptool for the port.
    """
    port = str(body.get("port") or "").strip()
    if not port:
        raise ValueError("Choose the USB serial port of the board")

    address = str(body.get("address") or "0x0").strip().lower()
    if not ADDRESS.match(address):
        raise ValueError("Flash address must look like 0x0")

    try:
        baud = int(body.get("baud", 460800))
    except (TypeError, ValueError) as exc:
        raise ValueError("Flash baud must be a number") from exc
    baud = max(9600, min(921600, baud))

    try:
        data = base64.b64decode(str(body.get("base64") or ""), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("The firmware file could not be read") from exc
    if not data:
        raise ValueError("Choose a firmware .bin file first")
    if len(data) > MAX_IMAGE:
        raise ValueError("Firmware images larger than 16 MB are not supported")

    command = _esptool_command()
    if command is None:
        raise RuntimeError(
            "esptool is not installed. Run: python -m pip install -r requirements.txt"
        )

    filename = os.path.basename(str(body.get("filename") or "firmware.bin"))[:80]
    workbench.disconnect_port(port)

    handle, path = tempfile.mkstemp(prefix="pysoup-fw-", suffix=".bin")
    try:
        with os.fdopen(handle, "wb") as stream:
            stream.write(data)
        args = command + [
            "--port", port,
            "--baud", str(baud),
            "write_flash", address, path,
        ]
        try:
            completed = subprocess.run(
                args,
                capture_output=True,
                text=True,
                timeout=FLASH_TIMEOUT,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except FileNotFoundError as exc:
            raise RuntimeError(
                "esptool could not be started. Reinstall it with: "
                "python -m pip install -r requirements.txt"
            ) from exc
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError(
                "Flashing timed out after 5 minutes. Check the USB cable and baud rate."
            ) from exc

        output = (completed.stdout or "") + (completed.stderr or "")
        tail = "\n".join([line for line in output.splitlines() if line.strip()][-8:])
        if completed.returncode != 0:
            raise RuntimeError(
                "esptool failed: " + (tail or "exit code %d" % completed.returncode)
            )
        return {
            "flashed": True,
            "port": port,
            "address": address,
            "baud": baud,
            "bytes": len(data),
            "filename": filename,
            "output": tail,
        }
    finally:
        try:
            os.remove(path)
        except OSError:
            pass
