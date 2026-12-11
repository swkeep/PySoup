const ANSI_COLORS = [
  '#3b3b3b', '#cd3131', '#0dbc79', '#e5e510', '#2472c8', '#bc3fbc', '#11a8cd', '#e5e5e5',
  '#666666', '#f14c4c', '#23d18b', '#f5f543', '#3b8eea', '#d670d6', '#29b8db', '#ffffff',
];

function color256(index) {
  const n = Math.max(0, Math.min(255, Number(index) || 0));
  if (n < 16) return ANSI_COLORS[n];
  if (n < 232) {
    const levels = [0, 95, 135, 175, 215, 255];
    const value = n - 16;
    return `rgb(${levels[Math.floor(value / 36)]}, ${levels[Math.floor(value / 6) % 6]}, ${levels[value % 6]})`;
  }
  const gray = 8 + (n - 232) * 10;
  return `rgb(${gray}, ${gray}, ${gray})`;
}

function ansiColor(params, index) {
  const mode = params[index + 1];
  if (mode === 5 && params[index + 2] !== undefined) {
    return { value: color256(params[index + 2]), consumed: 2 };
  }
  if (mode === 2 && params.length > index + 4) {
    const channels = params.slice(index + 2, index + 5).map((value) => Math.max(0, Math.min(255, value)));
    return { value: `rgb(${channels.join(', ')})`, consumed: 4 };
  }
  return { consumed: 0 };
}

function applySgr(style, parameters) {
  const params = parameters.split(';').map((value) => value === '' ? 0 : Number(value)).map((value) => Number.isFinite(value) ? value : 0);
  for (let i = 0; i < params.length; i += 1) {
    const code = params[i];
    if (code === 0) {
      for (const key of Object.keys(style)) delete style[key];
    } else if (code === 1) style.bold = true;
    else if (code === 2) style.dim = true;
    else if (code === 3) style.italic = true;
    else if (code === 4 || code === 21) style.underline = true;
    else if (code === 9) style.strike = true;
    else if (code === 22) { delete style.bold; delete style.dim; }
    else if (code === 23) delete style.italic;
    else if (code === 24) delete style.underline;
    else if (code === 29) delete style.strike;
    else if (code >= 30 && code <= 37) style.color = ANSI_COLORS[code - 30];
    else if (code >= 90 && code <= 97) style.color = ANSI_COLORS[code - 90 + 8];
    else if (code === 39) delete style.color;
    else if (code >= 40 && code <= 47) style.backgroundColor = ANSI_COLORS[code - 40];
    else if (code >= 100 && code <= 107) style.backgroundColor = ANSI_COLORS[code - 100 + 8];
    else if (code === 49) delete style.backgroundColor;
    else if (code === 38 || code === 48) {
      const parsed = ansiColor(params, i);
      const key = code === 38 ? 'color' : 'backgroundColor';
      if (parsed.value) style[key] = parsed.value;
      i += parsed.consumed;
    }
  }
}

function cssStyle(style) {
  const result = {};
  if (style.color) result.color = style.color;
  if (style.backgroundColor) result.backgroundColor = style.backgroundColor;
  if (style.bold) result.fontWeight = '700';
  if (style.dim) result.opacity = '0.7';
  if (style.italic) result.fontStyle = 'italic';
  const decoration = [style.underline && 'underline', style.strike && 'line-through'].filter(Boolean);
  if (decoration.length) result.textDecoration = decoration.join(' ');
  return result;
}

// Render terminal SGR styles, while ignoring cursor movement and other control
// sequences that a log view cannot meaningfully reproduce.
export function parseTerminalText(input) {
  const text = String(input ?? '');
  const segments = [];
  const style = {};
  let buffer = '';

  const flush = () => {
    if (!buffer) return;
    segments.push({ text: buffer, style: cssStyle(style) });
    buffer = '';
  };

  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== '\x1b') {
      buffer += text[i];
      continue;
    }
    flush();
    const next = text[i + 1];
    if (next === '[') {
      let end = i + 2;
      while (end < text.length && !(text.charCodeAt(end) >= 0x40 && text.charCodeAt(end) <= 0x7e)) end += 1;
      if (end >= text.length) break;
      if (text[end] === 'm') applySgr(style, text.slice(i + 2, end));
      i = end;
    } else if (next === ']') {
      let end = i + 2;
      while (end < text.length && text.charCodeAt(end) !== 0x07
        && !(text[end] === '\x1b' && text[end + 1] === '\\')) end += 1;
      if (end >= text.length) break;
      i = text.charCodeAt(end) === 0x07 ? end : end + 1;
    } else if (next !== undefined) {
      i += 1;
    }
  }
  flush();
  return segments;
}
