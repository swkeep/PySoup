//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// Pyflakes-backed lint source for CodeMirror.
import { post } from "../lib/api.js";

function utf8ColumnToCodeUnit(text, byteColumn) {
  const encoder = new TextEncoder();
  let bytes = 0;
  let codeUnits = 0;
  for (const character of text) {
    if (bytes >= byteColumn) break;
    bytes += encoder.encode(character).length;
    codeUnits += character.length;
  }
  return codeUnits;
}

export function pythonLintSource(onDiagnostics = null) {
  return async (editorView) => {
    const code = editorView.state.doc.toString();
    try {
      const result = await post("/api/lint", { code });
      if (!result.available) {
        const diagnostics = [{
          from: 0,
          to: Math.min(1, editorView.state.doc.length),
          severity: "info",
          source: "PySoup",
          message: "Unused-code checks need Pyflakes. Run `python -m pip install -r requirements.txt` and restart the backend.",
        }];
        onDiagnostics?.([{ line: 1, column: 0, severity: "info", source: "PySoup", message: diagnostics[0].message }]);
        return diagnostics;
      }
      const issues = [];
      const diagnostics = result.diagnostics.map((diagnostic) => {
        const lineNumber = Math.max(1, Math.min(editorView.state.doc.lines, diagnostic.line));
        const line = editorView.state.doc.line(lineNumber);
        const column = utf8ColumnToCodeUnit(line.text, diagnostic.column);
        const from = Math.min(line.to, line.from + column);
        issues.push({
          line: lineNumber,
          column,
          severity: "warning",
          source: "Pyflakes",
          message: diagnostic.message,
        });
        return {
          from,
          to: Math.min(line.to, from + 1),
          severity: "warning",
          source: "Pyflakes",
          message: diagnostic.message,
        };
      });
      onDiagnostics?.(issues);
      return diagnostics;
    } catch {
      // Keep editing if the local analysis service is temporarily unavailable.
      onDiagnostics?.([]);
      return [];
    }
  };
}
