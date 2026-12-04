#                _
#               | |
#   _____      _| | _____  ___ _ __
#  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
#  \__ \\ V  V /|   <  __/  __/ |_) |
#  |___/ \_/\_/ |_|\_\___|\___| .__/
#                             | |
#                             |_|
# https://github.com/swkeep

"""Launcher used by the standalone Windows build."""
from threading import Timer
import webbrowser

from backend.app import run_server
from backend.config import PORT


def main():
    """Start the local server and open PySoup in the default browser."""
    browser_timer = Timer(
        1.0,
        webbrowser.open_new_tab,
        (f"http://127.0.0.1:{PORT}/",),
    )
    browser_timer.daemon = True
    browser_timer.start()
    run_server()


if __name__ == "__main__":
    main()
