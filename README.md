# PySoup: MicroPython IDE for ESP32

![Python](https://img.shields.io/badge/Python-3.9%2B-3776AB?logo=python&logoColor=white)
![Vue](https://img.shields.io/badge/Vue-3-42b883?logo=vuedotjs&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)
![MicroPython](https://img.shields.io/badge/MicroPython-ESP32-2B2728?logo=micropython&logoColor=white)
![CodeMirror](https://img.shields.io/badge/CodeMirror-6-D30707)
![Starlette](https://img.shields.io/badge/HTTP-Starlette-2C3E50)
[![Discord: join the PySoup community](https://img.shields.io/badge/Discord-Join%20the%20community-5865F2?logo=discord&logoColor=white)](https://discord.gg/ccMArCwrPV)

PySoup is a local **browser-based IDE for MicroPython ESP32 development**. Write and run Python on an ESP32 over USB serial or Wi-Fi WebREPL, manage board files, inspect live variables, or prototype with the built-in simulator.

## Features

*  **CodeMirror 6** editor with Python highlighting.
* **Autocomplete** for your variables, object attributes and the
  MicroPython/ESP32 APIs.
* **Jedi-powered navigation**: hover for info, `F12` or `Ctrl+click` to jump to a
  definition, `Shift+F12` to peek at references across the project
* A searchable **MicroPython Guide** (`F1`) that jumps the embedded official docs
  straight to the page you need
* **Run** (`F5`), **Stop** (`Shift+F5`) and soft-reboot controls, plus a `>>>`
  Shell and a live **Variables** panel that show what the board is actually doing
* Connect the Shell, editor, and board file browser over **Wi-Fi using WebREPL**
* A real **file browser**: create, open, edit, save, rename, move and delete board
  files, back up the whole device to a ZIP, and peek inside binaries as hex
* **SD card support**: mount a FAT card at `/sd`, pick up cards mounted by
  `boot.py`, and move files between flash and the card without shipping the bytes
  over serial
* A **MicroPython simulator** (`Ctrl+Alt+E`) with a 128×64 SSD1306 display,
  active-low buttons on pins 0–5, an ADC and LEDs, running in a Web Worker
* **Fast, verified transfers**: byte-range writes, an rsync-style delta, zlib
  compression, and a board checksum on every save
* **Compile to `.mpy`** from the toolbar when `mpy-cross` is installed
* An optional **MCP server** so coding agents can read and edit project files

## Preview

![PySoup desktop IDE showing an ESP32 MicroPython program, board file browser, and variables panel](.github/images/preview.jpg)

## Download

### Windows executable

Download the Windows x64 executable from a GitHub release and run it.

### Run from source

Clone the repo and run it from the source:

```bash
python -m pip install -r requirements.txt
npm install
npm run build
python -m backend
```

Open <http://127.0.0.1:3000/> and pick the MicroPython Device in the port list.
`npm start` is a shortcut for `python -m backend`.

Jedi completion uses the connected board's mirrored Python project. To include
MicroPython library and firmware APIs, set `PYSOUP_MICROPYTHON_STUBS` to a local
directory containing `.pyi` files or stub packages before starting the backend.
Jedi adds that directory to the project while using the host Python interpreter
for analysis. If unset, completion still uses the board's mirrored Python files
and PySoup's built-in MicroPython completion data.

For Wi-Fi, first enable WebREPL and set its password on the board. The toolbar's
Wi-Fi button asks for the board's IP address, WebREPL port (8266 by default),
and password each time; the password is not saved. WebREPL traffic is
unencrypted, so use a trusted network. MicroPython describes WebREPL as
experimental and allows a single active REPL session, so close other REPL tools
before connecting. The Stop button sends Ctrl-C to the board, which interrupts
ordinary Python loops that would otherwise run forever.

You'll need **Python 3.9+**, **Node.js 20+** and npm. The board needs a current
**MicroPython** build with the raw REPL enabled. WebREPL must also be enabled for Wi-Fi connections. [`mpy-cross`](https://pypi.org/project/mpy-cross/) is optional and only matters if you want `.mpy` files.

## Developer Tools and Examples

Want to change something? Run the two halves separately:

```bash
python -m backend 
npm run dev
```

`shared/config.json` is the single source of truth for the host, port, baud rate,
build id and SD-card defaults.

There's also an MCP server for coding agents. It lets Cursor, Claude Code and
other MCP clients list, read, create and update UTF-8 source, config and
documentation files. Updates need the SHA-256 from the preceding read, so an
agent can't quietly overwrite a file that changed under it. Agents can run the
allowlisted `build`, `delta-tests` and `python-syntax` checks and receive their
output. With the local workbench running, `list_boards` discovers every
connected ESP32 and its `device_id`. Use `list_board_files`, `read_board_file`
and `write_board_file` with that ID to inspect and edit files on each board;
updates require the hash returned by the read. `start_board_run` also accepts a
`device_id`, and its output can be polled with `get_board_run` or interrupted
with `stop_board_run`. Board runs can last up to five minutes.

```bash
python -m pip install -r requirements-agent.txt
```

Reopen the project in Cursor (reads `.cursor/mcp.json`) or Claude Code (reads
`.mcp.json`). For anything else, run `python agent_server.py` over stdio. Files
are capped at 2 MiB.

## Contributing

Contributions are what make the open source community such an amazing place to
learn, inspire, and create. Any contributions you make are **greatly
appreciated**.

If you have a suggestion that would make this better, please fork the repo and
create a pull request. You can also simply open an issue with the tag
"enhancement". Take a look at [Contributing](wiki/Contributing.md) for the dev
workflow and what CI runs.

Don't forget to give the project a star! Thanks again!

## Contact & Support

Join the [PySoup Discord community](https://discord.gg/ccMArCwrPV) to ask
questions, get help, or request features and board support. Include your board
model, MicroPython version, connection type and any error message when asking
for troubleshooting help. For reproducible bugs, open an issue in the project
tracker.
