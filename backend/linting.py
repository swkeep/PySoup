#                _
#               | |
#   _____      _| | _____  ___ _ __
#  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
#  \__ \\ V  V /|   <  __/  __/ |_) |
#  |___/ \_/\_/ |_|\_\___|\___| .__/
#                             | |
#                             |_|
# https://github.com/swkeep

"""Static diagnostics for Python source shown in the editor."""
from __future__ import annotations

import ast

try:
    from pyflakes.checker import Checker
except ImportError:  
    Checker = None


def lint_code(code: str) -> dict:
    """Return Pyflakes diagnostics without rejecting incomplete editor buffers."""
    if Checker is None:
        return {"available": False, "diagnostics": []}

    try:
        tree = ast.parse(code, filename="<editor>")
    except (SyntaxError, ValueError, TypeError):
        # While the user is typing, incomplete syntax is common. Wait until the
        # buffer parses before reporting static warnings.
        return {"available": True, "diagnostics": []}

    checker = Checker(tree, "<editor>")
    diagnostics = [
        {
            "line": max(1, int(message.lineno)),
            "column": max(0, int(message.col)),
            "message": message.message % message.message_args,
        }
        for message in checker.messages
    ]
    return {"available": True, "diagnostics": diagnostics}
