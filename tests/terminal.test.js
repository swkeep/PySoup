import test from "node:test";
import assert from "node:assert/strict";
import { parseTerminalText } from "../src/lib/terminal.js";

test("renders ANSI colors and text styles while preserving surrounding text", () => {
  assert.deepEqual(parseTerminalText("plain \x1b[1;31merror\x1b[0m done"), [
    { text: "plain ", style: {} },
    { text: "error", style: { color: "#cd3131", fontWeight: "700" } },
    { text: " done", style: {} },
  ]);
});

test("supports 256-color and RGB foreground and background colors", () => {
  assert.deepEqual(parseTerminalText("\x1b[38;5;196mred\x1b[48;2;1;2;3m bg"), [
    { text: "red", style: { color: "rgb(255, 0, 0)" } },
    { text: " bg", style: { color: "rgb(255, 0, 0)", backgroundColor: "rgb(1, 2, 3)" } },
  ]);
});

test("drops cursor controls and OSC metadata without losing visible output", () => {
  assert.deepEqual(parseTerminalText("start\x1b[16D\x1b]0;title\x07finish"), [
    { text: "start", style: {} },
    { text: "finish", style: {} },
  ]);
});

test("keeps terminal output as text segments, including markup characters", () => {
  assert.deepEqual(parseTerminalText("<script>alert(1)</script>"), [
    { text: "<script>alert(1)</script>", style: {} },
  ]);
});
