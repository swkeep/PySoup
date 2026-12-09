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

import base64
import shutil
import subprocess
import tempfile
import zipfile
from datetime import datetime
from pathlib import Path, PurePosixPath

from .paths import normalize_path


def create_board_backup(device, transfers):
    """Copy the connected board filesystem into a temporary ZIP archive.

    Files are streamed into the archive block by block, so a large file never
    runs into the single raw-REPL command timeout and the ZIP is complete.
    """
    work_dir = Path(tempfile.mkdtemp(prefix="board-backup-"))
    archive_path = work_dir / "backup.zip"
    transfer_started = False
    try:
        with device.lock:
            entries = device.walk(strict=True)
            total = sum(entry["size"] for entry in entries if not entry["directory"])
            transfers.begin("backup", "/", total)
            transfer_started = True
            completed = 0
            with zipfile.ZipFile(archive_path, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
                for entry in entries:
                    remote_path = normalize_path(entry["path"])
                    archive_path_part = PurePosixPath(remote_path.lstrip("/"))
                    if (not archive_path_part.parts
                            or any(part in (".", "..") for part in archive_path_part.parts)):
                        raise ValueError("The board contains a file with an invalid path.")
                    archive_name = archive_path_part.as_posix()
                    transfers.update(completed, path=remote_path)
                    if entry["directory"]:
                        archive.writestr(archive_name.rstrip("/") + "/", b"")
                        continue
                    with archive.open(archive_name, "w") as target:
                        written = device.stream_file(
                            remote_path,
                            target.write,
                            on_progress=lambda done, start=completed: transfers.update(start + done),
                        )
                    completed += written
                    transfers.update(completed)
            transfers.finish()
        filename = datetime.now().strftime("%Y-%m-%d_%H-%M.zip")
        return archive_path, work_dir, filename
    except Exception:
        if transfer_started:
            transfers.finish()
        shutil.rmtree(work_dir, ignore_errors=True)
        raise


def compile_mpy(code, filename="main.py"):
    """Compile Python source with mpy-cross and return the bytes as base64."""
    compiler = shutil.which("mpy-cross") or shutil.which("mpy-cross.exe")
    if not compiler:
        raise RuntimeError("mpy-cross is not installed or not on PATH")
    label = Path(filename).name
    with tempfile.TemporaryDirectory(prefix="pysoup-mpy-") as folder:
        source_path = Path(folder) / (label if label.endswith(".py") else label + ".py")
        output_path = source_path.with_suffix(".mpy")
        source_path.write_text(code, encoding="utf-8")
        try:
            result = subprocess.run(
                [compiler, str(source_path), "-o", str(output_path)],
                capture_output=True, text=True, timeout=30,
            )
        except subprocess.TimeoutExpired as exc:
            raise RuntimeError("mpy-cross timed out after 30 seconds") from exc
        if result.returncode != 0 or not output_path.exists():
            raise RuntimeError((result.stderr or result.stdout or "mpy-cross failed").strip())
        compiled = output_path.read_bytes()
    return {"filename": output_path.name, "base64": base64.b64encode(compiled).decode("ascii")}
