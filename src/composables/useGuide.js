//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// MicroPython guide: builds the searchable index from the bundled docs and
// exposes open/close plus the result ranking used by GuideDrawer.vue.
import {
  MICROPY_MODULES,
  MICROPY_BUILTINS,
  MICROPY_KEYWORDS,
  MICROPY_ATTRS,
} from "../micropython-docs.js";
import { MICROPY_SNIPPETS } from "../micropython-snippets.js";
import { useUiStore } from "../stores/ui.js";

const MICRO_DOCS = "https://docs.micropython.org/en/latest/";
const QUICKREF = `${MICRO_DOCS}esp32/quickref.html`;

export function matchGuideEntries(index, query) {
  const normalized = String(query || "").trim().toLowerCase();
  const terms = normalized.split(/[\s.()]+/).filter(Boolean);
  return index.map((item) => {
    const name = item.name.toLowerCase();
    const signature = item.signature.toLowerCase();
    const body = `${item.description} ${item.category}`.toLowerCase();
    let score = 0;
    if (normalized && name === normalized) score += 100;
    if (normalized && signature === normalized) score += 80;
    if (normalized && name.startsWith(normalized)) score += 40;
    if (terms.length && terms.every((term) => `${name} ${signature} ${body}`.includes(term))) score += 20;
    if (normalized && body.includes(normalized)) score += 5;
    if (!normalized && ["machine", "Pin", "time", "network", "for loop", "GPIO output"].includes(item.name)) score += 10;
    return { item, score };
  })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name))
    .slice(0, 24)
    .map(({ item }) => item);
}

export function useGuide(ctx) {
  const { store } = ctx;
  const ui = useUiStore();
  let controller = null;

  function addGuideEntry(name, item, category, url) {
    if (!item) return;
    store.guideIndex.push({
      name,
      signature: item.sig || name,
      description: item.doc || "",
      category: category || item.type || "Python",
      url: url || `${MICRO_DOCS}reference/index.html`,
    });
  }

  function buildGuideIndex() {
    if (store.guideIndex.length) return;
    for (const [name, item] of Object.entries(MICROPY_MODULES)) {
      const module = ({ uos: "os", utime: "time", ujson: "json", uasyncio: "asyncio", requests: "urequests" })[name] || name;
      addGuideEntry(name, item, "Module", `${MICRO_DOCS}library/${module}.html#module-${module}`);
    }
    for (const [name, item] of Object.entries(MICROPY_BUILTINS)) {
      addGuideEntry(name, item, "Built-in", `${MICRO_DOCS}library/builtins.html#builtins.${name}`);
    }
    for (const [name, item] of Object.entries(MICROPY_KEYWORDS)) {
      addGuideEntry(name, { sig: name, doc: item }, "Keyword");
    }
    for (const [group, entries] of Object.entries(MICROPY_ATTRS)) {
      for (const [name, item] of Object.entries(entries)) {
        const classEntry = item.type === "class";
        const page = classEntry ? `${group}.${name}` : group;
        addGuideEntry(
          `${group}.${name}`,
          item,
          group,
          `${MICRO_DOCS}library/${page}.html#${group}.${name}`,
        );
      }
    }
    const quickrefTopics = {
      Loop: "general-board-control",
      "Control flow": "general-board-control",
      Files: "library/os.html#module-os",
      Async: "library/asyncio.html#module-asyncio",
      GPIO: "pins-and-gpio",
      PWM: "pwm-pulse-width-modulation",
      ADC: "adc-analog-to-digital-conversion",
      I2C: "hardware-i2c-bus",
      SPI: "hardware-spi-bus",
      UART: "uart-serial-bus",
      Timer: "timers",
      NeoPixel: "neopixel-and-apa106-driver",
      "Wi-Fi": "wlan",
      HTTP: "networking",
      MQTT: "networking",
      JSON: "library/json.html#module-json",
      Reliability: "wdt-watchdog-timer",
      Power: "deep-sleep-mode",
      Clock: "real-time-clock-rtc",
      Networking: "networking",
      Debug: "library/gc.html#module-gc",
    };
    for (const snippet of MICROPY_SNIPPETS) {
      const topic = snippet.label === "DS18B20 sensor" ? "onewire-driver"
        : snippet.category === "Sensor" ? "dht-driver"
          : quickrefTopics[snippet.category] || "quick-reference-for-the-esp32";
      const url = topic.includes(".html")
        ? `${MICRO_DOCS}${topic}`
        : `${QUICKREF}#${topic}`;
      addGuideEntry(snippet.label, { sig: snippet.label, doc: snippet.doc }, `${snippet.category} template`, url);
    }
  }
  buildGuideIndex();

  function guideCursorQuery() {
    if (!store.view) return "";
    const { state } = store.view;
    const selection = state.selection.main;
    if (!selection.empty) return state.sliceDoc(selection.from, selection.to).trim();
    const line = state.doc.lineAt(selection.head).text;
    const column = selection.head - state.doc.lineAt(selection.head).from;
    const before = line.slice(0, column);
    const after = line.slice(column);
    const left = before.match(/[\w]+(?:\.[\w]+)*$/)?.[0] || "";
    const right = after.match(/^[\w]+(?:\.[\w]+)*/)?.[0] || "";
    return `${left}${right}`;
  }

  function setGuideOpen(open, query = "") {
    ui.guide.open = open;
    if (!open) return;
    ui.guide.query = query;
    if (!ui.guide.frameUrl) ui.guide.frameUrl = `${QUICKREF}#quick-reference-for-the-esp32`;
  }

  function toggleGuide() {
    const opening = !ui.guide.open;
    setGuideOpen(opening, opening ? guideCursorQuery() : "");
  }

  function mount() {
    controller?.abort();
    controller = new AbortController();
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && ui.guide.open) setGuideOpen(false);
      if (event.key === "F1" && !event.ctrlKey && !event.altKey && !event.metaKey) {
        event.preventDefault();
        setGuideOpen(true, guideCursorQuery());
      }
    }, { signal: controller.signal });
  }

  function dispose() {
    controller?.abort();
    controller = null;
  }

  return { mount, dispose, setGuideOpen, toggleGuide };
}
