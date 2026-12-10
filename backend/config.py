#                _
#               | |
#   _____      _| | _____  ___ _ __
#  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
#  \__ \\ V  V /|   <  __/  __/ |_) |
#  |___/ \_/\_/ |_|\_\___|\___| .__/
#                             | |
#                             |_|
# https://github.com/swkeep

"""Static configuration shared by the backend modules."""
from __future__ import annotations

import json
import os
import secrets
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

SHARED = json.loads((ROOT / "shared" / "config.json").read_text(encoding="utf-8"))
HOST, PORT = SHARED["server"]["host"], int(SHARED["server"]["port"])

# Changes on every backend start, so the page can notice a restart.
SERVER_SESSION = secrets.token_hex(8)
BUILD = SHARED["build"]

# Default baud rate for the ESP32 raw REPL.
BAUD = int(SHARED["serialBaud"])
SD_ROOT = SHARED["sd"]["root"]

UI_DIR = ROOT / "dist"
UI_FILE = UI_DIR / "index.html"

SD_DEFAULTS = dict(SHARED["sd"]["defaults"])
SD_LIMITS = {name: tuple(bounds) for name, bounds in SHARED["sd"]["limits"].items()}

SD_DRIVER_SOURCE = ROOT / "board" / "sdcard.py"
SD_DRIVER_PATH = "/sdcard.py"

# Optional directory containing MicroPython .pyi or stub packages. Jedi adds
# this to each mirrored board project so completion resolves board APIs.
MICROPYTHON_STUBS = Path(os.environ["PYSOUP_MICROPYTHON_STUBS"]).expanduser().resolve() \
    if os.environ.get("PYSOUP_MICROPYTHON_STUBS") else None
