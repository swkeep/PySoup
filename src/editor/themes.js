import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags } from "@lezer/highlight";
import { EditorView } from "@codemirror/view";
import { oneDark } from "@codemirror/theme-one-dark";

const palette = (options) => ({
  ...options,
  highlight: HighlightStyle.define([
    { tag: [tags.comment, tags.lineComment, tags.blockComment], color: options.comment, fontStyle: "italic" },
    { tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword], color: options.keyword },
    { tag: [tags.string, tags.special(tags.string)], color: options.string },
    { tag: [tags.number, tags.bool, tags.null], color: options.number },
    { tag: [tags.function(tags.variableName), tags.definition(tags.variableName)], color: options.function },
    { tag: [tags.typeName, tags.className, tags.namespace], color: options.type },
    { tag: [tags.propertyName, tags.attributeName], color: options.property },
    { tag: [tags.operator, tags.punctuation, tags.bracket], color: options.operator },
    { tag: [tags.variableName, tags.self], color: options.foreground },
    { tag: [tags.meta, tags.processingInstruction], color: options.comment },
    { tag: tags.invalid, color: options.error, textDecoration: "underline wavy" },
  ]),
});

const themes = [
  {
    id: "one-dark",
    name: "One Dark",
    kind: "dark",
    description: "The current PySoup dark editor with One Dark syntax colors.",
    background: "#1b1b1b", foreground: "#e6e6e6", gutter: "#777777", activeLine: "rgba(255,255,255,.035)",
    selection: "rgba(82,139,255,.32)", cursor: "#aeafad", widget: "#252525", widgetText: "#d6d6d6",
    widgetMuted: "#999999", widgetBorder: "#414141", widgetActive: "#30445e", widgetActiveText: "#ffffff", accent: "#9ecbff",
    syntax: "one-dark",
  },
  palette({
    id: "vscode-dark-modern", name: "VS Code Dark Modern", kind: "dark",
    description: "A restrained charcoal canvas with familiar blue, violet, and warm syntax accents.",
    background: "#1e1e1e", foreground: "#d4d4d4", gutter: "#858585", activeLine: "rgba(255,255,255,.045)",
    selection: "#264f78", cursor: "#aeafad", widget: "#252526", widgetText: "#d4d4d4", widgetMuted: "#9d9d9d",
    widgetBorder: "#454545", widgetActive: "#04395e", widgetActiveText: "#ffffff", accent: "#4fc1ff",
    keyword: "#c586c0", string: "#ce9178", number: "#b5cea8", function: "#dcdcaa", type: "#4ec9b0",
    property: "#9cdcfe", operator: "#d4d4d4", comment: "#6a9955", error: "#f48771",
  }),
  palette({
    id: "dracula", name: "Dracula", kind: "dark",
    description: "High contrast with vivid pink, purple, cyan, and lime accents.",
    background: "#282a36", foreground: "#f8f8f2", gutter: "#6272a4", activeLine: "rgba(68,71,90,.48)",
    selection: "#44475a", cursor: "#f8f8f0", widget: "#21222c", widgetText: "#f8f8f2", widgetMuted: "#a9adc7",
    widgetBorder: "#44475a", widgetActive: "#44475a", widgetActiveText: "#ffffff", accent: "#8be9fd",
    keyword: "#ff79c6", string: "#f1fa8c", number: "#bd93f9", function: "#50fa7b", type: "#8be9fd",
    property: "#f8f8f2", operator: "#ff79c6", comment: "#6272a4", error: "#ff5555",
  }),
  palette({
    id: "nord", name: "Nord", kind: "dark",
    description: "Cool blue-gray surfaces and soft arctic syntax colors.",
    background: "#2e3440", foreground: "#d8dee9", gutter: "#616e88", activeLine: "rgba(67,76,94,.58)",
    selection: "#434c5e", cursor: "#d8dee9", widget: "#272c36", widgetText: "#d8dee9", widgetMuted: "#a4adbd",
    widgetBorder: "#434c5e", widgetActive: "#3b4252", widgetActiveText: "#eceff4", accent: "#88c0d0",
    keyword: "#81a1c1", string: "#a3be8c", number: "#b48ead", function: "#88c0d0", type: "#8fbcbb",
    property: "#d8dee9", operator: "#81a1c1", comment: "#616e88", error: "#bf616a",
  }),
  palette({
    id: "monokai", name: "Monokai", kind: "dark",
    description: "Warm charcoal with punchy green, pink, and yellow syntax colors.",
    background: "#272822", foreground: "#f8f8f2", gutter: "#90908a", activeLine: "rgba(62,61,50,.65)",
    selection: "#49483e", cursor: "#f8f8f0", widget: "#20211c", widgetText: "#f8f8f2", widgetMuted: "#aaa99f",
    widgetBorder: "#49483e", widgetActive: "#49483e", widgetActiveText: "#ffffff", accent: "#66d9ef",
    keyword: "#f92672", string: "#e6db74", number: "#ae81ff", function: "#a6e22e", type: "#66d9ef",
    property: "#f8f8f2", operator: "#f92672", comment: "#75715e", error: "#f92672",
  }),
  palette({
    id: "solarized-dark", name: "Solarized Dark", kind: "dark",
    description: "Low-glare deep teal with the balanced Solarized color set.",
    background: "#002b36", foreground: "#839496", gutter: "#586e75", activeLine: "rgba(7,54,66,.8)",
    selection: "#073642", cursor: "#93a1a1", widget: "#073642", widgetText: "#eee8d5", widgetMuted: "#839496",
    widgetBorder: "#174652", widgetActive: "#174652", widgetActiveText: "#fdf6e3", accent: "#2aa198",
    keyword: "#859900", string: "#2aa198", number: "#d33682", function: "#268bd2", type: "#b58900",
    property: "#93a1a1", operator: "#859900", comment: "#586e75", error: "#dc322f",
  }),
  palette({
    id: "vscode-light-2026", name: "VS Code Light 2026", kind: "light",
    description: "White editor, crisp charcoal text, quiet line numbers, and a clear blue selection.",
    background: "#ffffff", foreground: "#202020", gutter: "#606060", activeLine: "rgba(234,234,234,.48)",
    selection: "#0069cc40", cursor: "#202020", widget: "#fafafd", widgetText: "#202020", widgetMuted: "#606060",
    widgetBorder: "#e4e5e6", widgetActive: "#dceafb", widgetActiveText: "#202020", accent: "#0069cc",
    keyword: "#cf222e", string: "#0a3069", number: "#0550ae", function: "#8250df", type: "#116329",
    property: "#953800", operator: "#1f2328", comment: "#6e7781", error: "#ad0707",
  }),
  palette({
    id: "github-light", name: "GitHub Light", kind: "light",
    description: "Neutral paper tones with GitHub blue, red, and green syntax colors.",
    background: "#ffffff", foreground: "#1f2328", gutter: "#818b98", activeLine: "#f6f8fa", selection: "#0969da2e",
    cursor: "#1f2328", widget: "#f6f8fa", widgetText: "#1f2328", widgetMuted: "#656d76", widgetBorder: "#d1d9e0",
    widgetActive: "#ddf4ff", widgetActiveText: "#1f2328", accent: "#0969da",
    keyword: "#cf222e", string: "#0a3069", number: "#0550ae", function: "#8250df", type: "#116329",
    property: "#953800", operator: "#1f2328", comment: "#6e7781", error: "#cf222e",
  }),
  palette({
    id: "solarized-light", name: "Solarized Light", kind: "light",
    description: "Soft ivory surfaces and muted teal, blue, and ochre syntax colors.",
    background: "#fdf6e3", foreground: "#657b83", gutter: "#93a1a1", activeLine: "#eee8d5", selection: "#eee8d5",
    cursor: "#586e75", widget: "#eee8d5", widgetText: "#586e75", widgetMuted: "#839496", widgetBorder: "#d8d1bf",
    widgetActive: "#d8d1bf", widgetActiveText: "#586e75", accent: "#268bd2",
    keyword: "#859900", string: "#2aa198", number: "#d33682", function: "#268bd2", type: "#b58900",
    property: "#657b83", operator: "#859900", comment: "#93a1a1", error: "#dc322f",
  }),
];

const editorThemes = Object.fromEntries(themes.map((theme) => [theme.id, theme]));

export const EDITOR_THEMES = themes.map(({ id, name, kind, description, background, accent }) => ({
  id, name, kind, description, background, accent,
}));

export function normalizeEditorTheme(id) {
  if (id === "light") return "vscode-light-2026";
  if (id === "dark" || !editorThemes[id]) return "one-dark";
  return id;
}

export function getEditorTheme(id) {
  return editorThemes[normalizeEditorTheme(id)];
}

export function editorThemeExtension(id) {
  const theme = getEditorTheme(id);
  if (theme.syntax === "one-dark") return oneDark;
  return [
    syntaxHighlighting(theme.highlight),
    EditorView.theme({
      ".cm-cursor, .cm-dropCursor": { borderLeftColor: theme.cursor },
      ".cm-selectionBackground, ::selection": { backgroundColor: theme.selection },
      ".cm-activeLine": { backgroundColor: theme.activeLine },
      ".cm-gutters": { backgroundColor: theme.background, color: theme.gutter, border: "none" },
    }, { dark: theme.kind === "dark" }),
  ];
}

export function editorThemeVariables(id) {
  const theme = getEditorTheme(id);
  return {
    "--editor-bg": theme.background,
    "--editor-fg": theme.foreground,
    "--editor-gutter": theme.gutter,
    "--editor-active-line": theme.activeLine,
    "--editor-selection": theme.selection,
    "--editor-cursor": theme.cursor,
    "--editor-widget-bg": theme.widget,
    "--editor-widget-fg": theme.widgetText,
    "--editor-widget-muted": theme.widgetMuted,
    "--editor-widget-border": theme.widgetBorder,
    "--editor-widget-active": theme.widgetActive,
    "--editor-widget-active-fg": theme.widgetActiveText,
    "--editor-accent": theme.accent,
  };
}
