//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

import mpModuleUrl from "@micropython/micropython-webassembly-pyscript/micropython.mjs?url";
import mpWasmUrl from "@micropython/micropython-webassembly-pyscript/micropython.wasm?url";

const inState = new Uint8Array(8).fill(1);
const outState = new Uint8Array(8).fill(0);
let adcValue = 32768;
let stopRequested = false;
let mp = null;
let booting = null;
let lastFrameAt = 0;

const post = (type, data = {}) => self.postMessage({ type, ...data });

const SSD1306_PY = `
import framebuf
import _ssd_host

class SSD1306(framebuf.FrameBuffer):
    def __init__(self, width, height, external_vcc=False):
        self.width = width
        self.height = height
        self.pages = height // 8
        self.buffer = bytearray(self.pages * width)
        super().__init__(self.buffer, width, height, framebuf.MONO_VLSB)
        self.poweron()
        self.init_display()

    def init_display(self):
        self.fill(0)
        self.show()

    def poweron(self): pass
    def poweroff(self): pass
    def contrast(self, contrast): pass
    def invert(self, invert): pass

    def show(self):
        _ssd_host.show(self.width, self.height, bytes(self.buffer).hex())

class SSD1306_I2C(SSD1306):
    def __init__(self, width, height, i2c, addr=0x3C, external_vcc=False):
        self.i2c = i2c
        self.addr = addr
        super().__init__(width, height, external_vcc)
`;

const MACHINE_PY = `
import _ssd_host

class Pin:
    IN = 0
    OUT = 1
    OPEN_DRAIN = 2
    PULL_UP = 1
    PULL_DOWN = 2
    IRQ_RISING = 1
    IRQ_FALLING = 2

    def __init__(self, id, mode=-1, pull=-1, *, value=None, drive=0, alt=-1):
        self.id = id
        self.mode = Pin.IN if mode < 0 else mode
        if self.mode == Pin.OUT:
            _ssd_host.out_set(id, 0 if value is None else (1 if value else 0))

    def value(self, v=None):
        if v is None:
            if self.mode == Pin.OUT:
                return _ssd_host.out_get(self.id)
            return _ssd_host.in_get(self.id)
        if self.mode != Pin.OUT:
            self.mode = Pin.OUT
        _ssd_host.out_set(self.id, 1 if v else 0)

    def __call__(self, v=None):
        return self.value(v)

    def on(self):  self.value(1)
    def off(self): self.value(0)
    def toggle(self): self.value(0 if self.value() else 1)

    def irq(self, handler=None, trigger=0, hard=False):
        return None

class ADC:
    def __init__(self, pin, atten=0):
        self.pin = pin

    def read_u16(self):
        return _ssd_host.adc_read(0)

    def read(self):
        return _ssd_host.adc_read(0) >> 4

class I2C:
    def __init__(self, id=0, *, scl=None, sda=None, freq=400000):
        self.id = id

    def scan(self): return [0x3C]
    def writeto(self, addr, buf, stop=True): return 0
    def writevto(self, addr, vec, stop=True): return 0
    def readfrom(self, addr, nbytes, stop=True): return bytes(nbytes)
    def start(self): pass
    def stop(self): pass

def freq(*a):
    return 125000000
`;

const EMU_PY = `
import asyncio
import _ssd_host

try:
    _sleep_ms = asyncio.sleep_ms
except AttributeError:
    async def _sleep_ms(ms):
        await asyncio.sleep(ms / 1000)

class Stopped(Exception):
    pass

async def frame(ms=16):
    """Yield to the browser for ~ms, then abort if Stop was pressed."""
    if _ssd_host.stopping():
        raise Stopped()
    await _sleep_ms(int(ms) if ms and ms > 0 else 0)
    if _ssd_host.stopping():
        raise Stopped()

async def sleep_ms(ms):
    await frame(ms)
`;

const nib = (code) => (code < 58 ? code - 48 : (code | 32) - 87);

function postFrame(w, h, hex) {
  const now = performance.now();
  if (now - lastFrameAt < 15) return;
  const nbytes = (w * h) >> 3;
  if (hex.length < nbytes * 2) return;
  lastFrameAt = now;
  const bytes = new Uint8Array(nbytes);
  for (let i = 0, j = 0; i < nbytes; i++, j += 2) {
    bytes[i] = (nib(hex.charCodeAt(j)) << 4) | nib(hex.charCodeAt(j + 1));
  }
  self.postMessage({ type: "frame", w, h, buffer: bytes.buffer }, [bytes.buffer]);
}

async function boot() {
  if (mp) return mp;
  if (booting) return booting;
  booting = (async () => {
    post("loading");
    const module = await import(/* @vite-ignore */ mpModuleUrl);
    const instance = await module.loadMicroPython({
      url: mpWasmUrl,
      stdout: (text) => post("stdout", { text }),
      stderr: (text) => post("stderr", { text }),
    });
    instance.registerJsModule("_ssd_host", {
      show(w, h, hex) { postFrame(w | 0, h | 0, hex); },
      in_get(n) { return inState[n | 0]; },
      out_get(n) { return outState[n | 0]; },
      out_set(n, v) {
        outState[n | 0] = v ? 1 : 0;
        post("out", { pin: n | 0, value: outState[n | 0] });
      },
      adc_read() { return adcValue; },
      stopping() { return stopRequested; },
    });
    instance.FS.writeFile("/ssd1306.py", SSD1306_PY);
    instance.FS.writeFile("/machine.py", MACHINE_PY);
    instance.FS.writeFile("/emu.py", EMU_PY);
    await instance.runPythonAsync(`
import sys
for p in ('', '/'):
    if p not in sys.path:
        sys.path.append(p)
`);
    mp = instance;
    post("ready");
    return instance;
  })();
  try {
    return await booting;
  } catch (error) {
    booting = null;
    throw error;
  }
}

self.onmessage = async (event) => {
  const message = event.data || {};
  if (message.type === "boot") {
    try {
      await boot();
    } catch (error) {
      post("error", { message: String(error?.message || error) });
    }
    return;
  }
  if (message.type === "input") {
    if (Array.isArray(message.pins)) {
      for (let i = 0; i < 8; i++) inState[i] = message.pins[i] ? 1 : 0;
    }
    if (typeof message.adc === "number") adcValue = message.adc;
    return;
  }
  if (message.type === "stop") {
    stopRequested = true;
    return;
  }
  if (message.type !== "run") return;

  stopRequested = false;
  lastFrameAt = 0;
  try {
    const instance = await boot();
    post("started");
    await instance.runPythonAsync(message.code);
    post(stopRequested ? "stopped" : "done");
  } catch (error) {
    const text = String(error?.message || error);
    if (stopRequested || text.includes("Stopped")) post("stopped");
    else post("error", { message: text });
  }
};
