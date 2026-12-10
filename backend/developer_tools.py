#                _
#               | |
#   _____      _| | _____  ___ _ __
#  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
#  \__ \\ V  V /|   <  __/  __/ |_) |
#  |___/ \_/\_/ |_|\_\___|\___| .__/
#                             | |
#                             |_|
# https://github.com/swkeep

from __future__ import annotations

import json
import threading
import time
from urllib.request import Request, urlopen

from .paths import normalize_path

RESULT_MARKER = "__WORKBENCH_RESULT__:"
MIP_INDEX_URL = "https://micropython.org/pi/v2/index.json"
MIP_CATALOG_TTL = 60 * 60
_mip_catalog_lock = threading.Lock()
_mip_catalog_cache = {"expires": 0, "result": None}


def mip_catalog(refresh=False):
    with _mip_catalog_lock:
        if not refresh and _mip_catalog_cache["result"] and _mip_catalog_cache["expires"] > time.time():
            return _mip_catalog_cache["result"]

        request = Request(MIP_INDEX_URL, headers={"User-Agent": "PySoup"})
        try:
            with urlopen(request, timeout=12) as response:
                raw = response.read(8 * 1024 * 1024 + 1)
            if len(raw) > 8 * 1024 * 1024:
                raise RuntimeError("The MicroPython package index is too large.")
            index = json.loads(raw.decode("utf-8"))
        except Exception as exc:
            if _mip_catalog_cache["result"]:
                return {**_mip_catalog_cache["result"], "stale": True}
            raise RuntimeError("Could not load the MicroPython package index: %s" % exc) from exc

        entries = index.get("packages") if isinstance(index, dict) else None
        if not isinstance(entries, list):
            raise RuntimeError("The MicroPython package index has an unsupported format.")

        packages = []
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            name = entry.get("name")
            if not isinstance(name, str) or not name.strip():
                continue
            packages.append({
                "name": name.strip(),
                "description": str(entry.get("description") or "").strip(),
                "version": str(entry.get("version") or "").strip(),
            })
        packages.sort(key=lambda package: package["name"].casefold())
        result = {"packages": packages, "updated": index.get("updated")}
        _mip_catalog_cache["result"] = result
        _mip_catalog_cache["expires"] = time.time() + MIP_CATALOG_TTL
        return result


def _run_json(device, script, timeout=20):
    result = device.execute(script, timeout=timeout)
    payload = None
    output = []
    for line in result["stdout"].splitlines():
        if line.startswith(RESULT_MARKER):
            try:
                payload = json.loads(line[len(RESULT_MARKER):])
            except (TypeError, ValueError) as exc:
                raise RuntimeError("The board returned invalid tool data.") from exc
        else:
            output.append(line)
    if payload is None:
        detail = result["stderr"].strip() or "\n".join(output).strip()
        raise RuntimeError(detail or "The board did not return a result.")
    if payload.get("error"):
        raise RuntimeError(payload["error"])
    payload["output"] = "\n".join(output + result["stderr"].splitlines()).strip()
    return payload


def detect_device(device):
    """Identify the firmware, board, chip, and available MicroPython tools."""
    script = r'''import sys, os, json
_u = os.uname()
_machine = None
_chip = ""
_uid = ""
_freq = None
try:
 import machine
 _machine = machine
 try:
  _freq = machine.freq()
 except Exception:
  pass
 try:
  import ubinascii
  _uid = ubinascii.hexlify(machine.unique_id()).decode()
 except Exception:
  pass
except Exception:
 pass
try:
 import esp32
 try:
  _chip = str(esp32.chip_info())
 except Exception:
  pass
except Exception:
 pass
_mods = {}
for _name in ("network", "bluetooth", "mip", "machine", "esp32", "neopixel", "uasyncio"):
 try:
  __import__(_name)
  _mods[_name] = True
 except Exception:
  _mods[_name] = False
_impl = getattr(sys.implementation, "name", "unknown")
_framework = {"micropython": "MicroPython", "circuitpython": "CircuitPython"}.get(_impl, _impl)
_result = {
 "framework": _framework,
 "implementation": _impl,
 "version": str(getattr(sys, "version", "")),
 "platform": str(getattr(_u, "sysname", "")),
 "release": str(getattr(_u, "release", "")),
 "build": str(getattr(_u, "version", "")),
 "machine": str(getattr(_u, "machine", "")),
 "chip": _chip,
 "unique_id": _uid,
 "cpu_hz": _freq,
 "modules": _mods,
 "sys_path": list(getattr(sys, "path", [])),
}
print("__WORKBENCH_RESULT__:" + json.dumps(_result))
'''
    return _run_json(device, script, timeout=15)


def mip(device, action, package="", target=""):
    if action == "list":
        script = r'''import os, json
_files = []
try:
 _files = os.listdir("/lib")
except Exception:
 pass
_out = {"packages":sorted(_files)}
print("__WORKBENCH_RESULT__:" + json.dumps(_out))
'''
        return _run_json(device, script, timeout=12)
    if action != "install":
        raise ValueError("Unknown package action.")
    package = str(package or "").strip()
    if not package or len(package) > 400 or "\x00" in package:
        raise ValueError("Enter a package name or supported package URL.")
    target_path = normalize_path(target) if str(target or "").strip() else ""
    package_literal = json.dumps(package, ensure_ascii=True)
    if target_path:
        target_literal = json.dumps(target_path, ensure_ascii=True)
        install = "_mip.install(_package, target=_target)"
        setup = " _target = %s\n" % target_literal
    else:
        install = "_mip.install(_package)"
        setup = ""
    script = (
        "import json\n"
        "try:\n"
        " import mip as _mip\n"
        " _package = %s\n"
        "%s"
        " %s\n"
        " _out = {\"installed\":True,\"package\":_package}\n"
        "except Exception as _e:\n"
        " _out = {\"error\":str(_e)}\n"
        "print(\"__WORKBENCH_RESULT__:\" + json.dumps(_out))\n"
    ) % (package_literal, setup, install)
    return _run_json(device, script, timeout=180)
