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


def normalize_path(path):
    parts = [part for part in str(path or "/").replace("\\", "/").split("/") if part]
    if any(part in (".", "..") for part in parts):
        raise ValueError("Invalid device path")
    return "/" + "/".join(parts)
