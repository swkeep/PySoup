//                _
//               | |
//   _____      _| | _____  ___ _ __
//  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
//  \__ \\ V  V /|   <  __/  __/ |_) |
//  |___/ \_/\_/ |_|\_\___|\___| .__/
//                             | |
//                             |_|
// https://github.com/swkeep

// MicroPython completion source: curated docs, snippets, session variables,
// runtime attributes, imports, and words already in the document.
import { snippetCompletion } from "@codemirror/autocomplete";
import {
  MICROPY_MODULES,
  MICROPY_BUILTINS,
  MICROPY_KEYWORDS,
  MICROPY_ATTRS,
  MICROPY_TYPE_DOCS,
} from "../micropython-docs.js";
import { MICROPY_SNIPPETS } from "../micropython-snippets.js";
import { post } from "../lib/api.js";
import { infoNode } from "./docs.js";
import { insideStringOrComment } from "./text.js";

const COMPLETE_EXPR = /^[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*$/;
const KEYWORD_LABELS = Object.keys(MICROPY_KEYWORDS);
const BUILTIN_LABELS = Object.keys(MICROPY_BUILTINS);
const MODULE_LABELS = Object.keys(MICROPY_MODULES);

export function createPythonCompletions({ store, refreshSessionVars }) {
  function documentWords(state, exclude) {
    const words = [];
    const seen = new Set();
    const pattern = /[A-Za-z_]\w*/g;
    const text = state.doc.toString();
    let match;
    while ((match = pattern.exec(text))) {
      const word = match[0];
      if (word.length < 2 || word === exclude || seen.has(word)) continue;
      seen.add(word);
      words.push(word);
      if (words.length >= 400) break;
    }
    return words;
  }

  function docsTableFor(expr) {
    if (MICROPY_ATTRS[expr]) return MICROPY_ATTRS[expr];
    const base = expr.split(".")[0];
    const variable = store.sessionVars.find((item) => item.name === base);
    if (variable) {
      const key = MICROPY_TYPE_DOCS[variable.type];
      if (key && MICROPY_ATTRS[key]) return MICROPY_ATTRS[key];
    }
    return null;
  }

  function docOption(label, entry, source, boost = 0) {
    return {
      label,
      type: entry.type || "property",
      detail: entry.type || "",
      docSig: entry.sig || label,
      docText: entry.doc || "",
      docSource: source,
      boost,
      info: infoNode,
    };
  }

  function curatedAttributes(expr) {
    const table = docsTableFor(expr);
    if (!table) return [];
    return Object.keys(table).map((name) => docOption(name, table[name], "MicroPython", 2));
  }

  function mergeOptions(primary, secondary) {
    const options = [];
    const seen = new Set();
    for (const option of [...primary, ...secondary]) {
      if (seen.has(option.label)) continue;
      seen.add(option.label);
      options.push(option);
    }
    return options;
  }

  function attributeCompletions(expr, from) {
    if (!COMPLETE_EXPR.test(expr)) return null;
    const curated = curatedAttributes(expr);
    const cached = store.attributeCache.get(expr);
    if (cached && Date.now() - cached.at < 4000) {
      return { from, options: mergeOptions(curated, cached.options), validFor: /^[\w]*$/ };
    }
    const runtime = post("/api/complete", { expr })
      .then((data) => {
        const source = data.source === "esp32" ? "ESP32" : "session";
        const options = (data.completions || [])
          .filter((item) => item && item.name)
          .map((item) => {
            const doc = docsTableFor(expr)?.[item.name];
            const option = docOption(item.name, doc || {}, doc ? "MicroPython" : source, 1);
            option.type = ["method", "property", "class", "namespace", "constant", "variable"].includes(item.type)
              ? item.type
              : "variable";
            option.detail = item.type || "";
            if (!doc && item.doc) {
              option.docSig = `${expr}.${item.name}`;
              option.docText = item.doc;
            }
            return option;
          });
        store.attributeCache.set(expr, { at: Date.now(), options });
        return { from, options: mergeOptions(curated, options), validFor: /^[\w]*$/ };
      })
      .catch(() => (curated.length ? { from, options: curated, validFor: /^[\w]*$/ } : null));
    if (curated.length) {
      runtime.catch(() => {});
      return { from, options: curated, validFor: /^[\w]*$/ };
    }
    return runtime;
  }

  return function pythonCompletions(context) {
    const word = context.matchBefore(/[\w.]*/);
    if (!word) return null;
    const text = word.text;
    if (insideStringOrComment(context.state, word.from)) return null;

    const dot = text.lastIndexOf(".");
    if (dot >= 0) {
      const expr = text.slice(0, dot);
      if (COMPLETE_EXPR.test(expr)) return attributeCompletions(expr, word.from + dot + 1);
      return null;
    }

    if (!context.explicit && !text) return null;
    if (Date.now() - store.sessionVarsAt > 4000) refreshSessionVars();

    const options = [];
    const seen = new Set();
    const add = (option) => {
      if (seen.has(option.label)) return;
      seen.add(option.label);
      options.push(option);
    };

    for (const item of store.sessionVars) {
      add({
        label: item.name,
        type: "variable",
        detail: item.type || "",
        docSig: `${item.name}: ${item.type || "object"}`,
        docText: item.repr || "",
        docSource: "session",
        boost: 3,
        info: infoNode,
      });
    }
    const line = context.state.doc.lineAt(word.from);
    const before = line.text.slice(0, word.from - line.from);
    const fromImport = before.match(/\bfrom\s+([\w.]+)\s+import\s+[\w., ]*$/);
    const importing = !!fromImport || /\b(?:import|from)\s+[\w.]*$/.test(before);
    if (!importing) {
      for (const snippet of MICROPY_SNIPPETS) {
        add(snippetCompletion(snippet.template, {
          label: snippet.label,
          type: "text",
          detail: snippet.category,
          docSig: `Insert ${snippet.label}`,
          docText: snippet.doc,
          docSource: "Snippet",
          boost: 8,
          info: infoNode,
        }));
      }
    }
    for (const label of KEYWORD_LABELS) {
      add(docOption(label, { sig: label, doc: MICROPY_KEYWORDS[label], type: "keyword" }, "MicroPython"));
    }
    for (const label of BUILTIN_LABELS) {
      add(docOption(label, MICROPY_BUILTINS[label], "MicroPython"));
    }

    if (fromImport) {
      const table = docsTableFor(fromImport[1]);
      if (table) {
        for (const label of Object.keys(table)) {
          add(docOption(label, table[label], "MicroPython", 2));
        }
      }
    } else if (/\b(?:import|from)\s+[\w.]*$/.test(before)) {
      for (const label of MODULE_LABELS) {
        add(docOption(label, MICROPY_MODULES[label], "MicroPython", 1));
      }
    }

    for (const label of documentWords(context.state, text)) {
      add({ label, type: "text", detail: "word", boost: -1 });
    }

    return { from: word.from, options, validFor: /^[\w]*$/ };
  };
}
