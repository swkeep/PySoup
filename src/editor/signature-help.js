import { StateEffect, StateField } from "@codemirror/state";
import { showTooltip, ViewPlugin } from "@codemirror/view";

const setSignatureTooltip = StateEffect.define();

function callContext(state, position) {
  const source = state.doc.sliceString(0, position);
  const stack = [];
  let quote = "";
  let escaped = false;
  let comment = false;
  for (let index = 0; index < source.length; index++) {
    const char = source[index];
    if (comment) {
      if (char === "\n") comment = false;
      continue;
    }
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === "#") { comment = true; continue; }
    if (char === "'" || char === '"') { quote = char; continue; }
    if (char === "(" || char === "[" || char === "{") stack.push({ char, position: index, commas: 0 });
    else if (char === ")" || char === "]" || char === "}") {
      const expected = char === ")" ? "(" : char === "]" ? "[" : "{";
      if (stack.at(-1)?.char === expected) stack.pop();
    } else if (char === "," && stack.at(-1)?.char === "(") stack.at(-1).commas++;
  }
  const frame = [...stack].reverse().find((item) => item.char === "(");
  if (!frame) return null;
  const before = source.slice(0, frame.position);
  const match = before.match(/([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*$/);
  return match ? { callee: match[1], activeArg: frame.commas } : null;
}

function renderTooltip(position, signature, activeArg) {
  const dom = document.createElement("div");
  dom.className = "completion-docs";
  const head = document.createElement("div");
  head.className = "completion-docs__head";
  const title = document.createElement("code");
  title.textContent = signature.name;
  head.append(title);
  const badge = document.createElement("span");
  badge.className = "completion-docs__badge";
  badge.textContent = "SIGNATURE";
  head.append(badge);
  dom.append(head);
  const signatureLine = document.createElement("div");
  signatureLine.className = "completion-docs__signature";
  signatureLine.append(document.createTextNode(`${signature.name}(`));
  signature.params.forEach((param, index) => {
    if (index) signatureLine.append(document.createTextNode(", "));
    const part = document.createElement("span");
    part.className = index === activeArg ? "completion-docs__param is-active" : "completion-docs__param";
    part.textContent = param.name;
    if (param.description) part.title = param.description;
    signatureLine.append(part);
  });
  signatureLine.append(document.createTextNode(")"));
  dom.append(signatureLine);
  if (signature.doc) {
    const doc = document.createElement("p");
    doc.textContent = signature.doc;
    dom.append(doc);
  }
  return { pos: position, above: true, strictSide: false, create: () => ({ dom }) };
}

export function signatureHelp(request) {
  const field = StateField.define({
    create: () => null,
    update(value, transaction) {
      for (const effect of transaction.effects) {
        if (effect.is(setSignatureTooltip)) value = effect.value;
      }
      return value;
    },
    provide: (fieldState) => showTooltip.from(fieldState),
  });

  const plugin = ViewPlugin.fromClass(class {
    constructor(view) {
      this.view = view;
      this.timer = null;
      this.sequence = 0;
      this.refresh(view);
    }

    update(update) {
      if (update.docChanged || update.selectionSet) this.refresh(update.view);
    }

    refresh(view) {
      clearTimeout(this.timer);
      const position = view.state.selection.main.head;
      const context = callContext(view.state, position);
      const sequence = ++this.sequence;
      if (!context) {
        this.timer = setTimeout(() => {
          if (sequence === this.sequence && view.state.field(field, false)) {
            view.dispatch({ effects: setSignatureTooltip.of(null) });
          }
        }, 0);
        return;
      }
      this.timer = setTimeout(async () => {
        try {
          const data = await request(view.state, position, context.callee);
          if (sequence !== this.sequence || view.state.selection.main.head !== position) return;
          const signature = (data.results || [])[0];
          view.dispatch({ effects: setSignatureTooltip.of(signature
            ? renderTooltip(position, signature, context.activeArg)
            : null) });
        } catch {
          if (sequence === this.sequence) view.dispatch({ effects: setSignatureTooltip.of(null) });
        }
      }, 220);
    }

    destroy() {
      clearTimeout(this.timer);
      this.sequence++;
    }
  });

  return [field, plugin];
}
