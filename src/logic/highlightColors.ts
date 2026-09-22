// Role → #RRGGBB palette (plus the line-tint backgrounds) for the terminal log highlighter (see
// terminal/highlightSession.ts), derived from the tab's xterm theme. Pure — no Tabby/xterm imports — so parsing and mixing are
// unit-tested. Rules (logHighlight.ts) name roles, never colors: this file is the only place a
// role becomes a color, so a future fixed-hex override lands here without touching the rules or
// the update pipeline.

export type HighlightRole =
  | 'error'
  | 'warn'
  | 'ok'
  | 'accent'
  | 'keyword'
  | 'special'
  | 'string'
  | 'dim'
  | 'faint';

export type HighlightPalette = Record<HighlightRole, string>;

/** Background tint of a whole log line, picked from its level (logHighlight.ts `lineTint`). */
export type LineTint = 'error' | 'warn';

export type LineTints = Record<LineTint, string>;

/** The subset of xterm's ITheme the palette reads. Values are CSS color strings. */
export interface ThemeColors {
  foreground?: string;
  background?: string;
  red?: string;
  green?: string;
  yellow?: string;
  blue?: string;
  magenta?: string;
  cyan?: string;
}

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** How far `dim` / `faint` move the foreground toward the background (0 = fg, 1 = bg). */
export const DIM_MIX = 0.45;
export const FAINT_MIX = 0.7;
/** How far a line tint moves the background toward the level color — faint, so text stays legible. */
export const TINT_MIX = 0.2;

// Used when a theme entry is missing or unparsable (One Dark-ish, readable on dark backgrounds).
const FALLBACK = {
  foreground: '#d0d0d0',
  red: '#e06c75',
  green: '#98c379',
  yellow: '#e5c07b',
  blue: '#61afef',
  magenta: '#c678dd',
  cyan: '#56b6c2',
};

// Assumed background when the theme's is not opaque (window transparency / background image).
const DARK_BG = '#1e1e1e';
const LIGHT_BG = '#ffffff';

const HEX_RE = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/;
const RGB_RE = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/;

function clampByte(n: number): number {
  return Math.min(255, Math.max(0, Math.round(n)));
}

/** Parse `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`. Anything else → null. */
export function parseColor(input: string | undefined): Rgba | null {
  if (!input) {
    return null;
  }
  const s = input.trim().toLowerCase();
  const hex = HEX_RE.exec(s);
  if (hex) {
    let h = hex[1];
    if (h.length <= 4) {
      h = h
        .split('')
        .map((c) => c + c)
        .join('');
    }
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16),
      a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1,
    };
  }
  const rgb = RGB_RE.exec(s);
  if (rgb) {
    return {
      r: clampByte(Number(rgb[1])),
      g: clampByte(Number(rgb[2])),
      b: clampByte(Number(rgb[3])),
      a: rgb[4] === undefined ? 1 : Math.min(1, Math.max(0, Number(rgb[4]))),
    };
  }
  return null;
}

/** `#rrggbb`, alpha dropped — xterm decorations only take opaque colors. */
export function toHex(c: Rgba): string {
  return '#' + [c.r, c.g, c.b].map((v) => clampByte(v).toString(16).padStart(2, '0')).join('');
}

/** Linear blend: t = 0 → `from`, t = 1 → `to`. */
export function mixColors(from: Rgba, to: Rgba, t: number): string {
  return toHex({
    r: from.r + (to.r - from.r) * t,
    g: from.g + (to.g - from.g) * t,
    b: from.b + (to.b - from.b) * t,
    a: 1,
  });
}

function isLight(c: Rgba): boolean {
  return (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255 > 0.5;
}

function colorOr(value: string | undefined, fallback: string): Rgba {
  return parseColor(value) ?? parseColor(fallback);
}

/** The theme background, or an assumed one when it is not opaque (see DARK_BG / LIGHT_BG). */
function backgroundOf(t: ThemeColors, fg: Rgba): Rgba {
  const themeBg = parseColor(t.background);
  return themeBg && themeBg.a >= 1 ? themeBg : parseColor(isLight(fg) ? DARK_BG : LIGHT_BG);
}

/** Build the role palette from a tab's xterm theme (`xterm.options.theme`). */
export function buildPalette(theme: ThemeColors | undefined): HighlightPalette {
  const t: ThemeColors = theme ?? {};
  const fg = colorOr(t.foreground, FALLBACK.foreground);
  const bg = backgroundOf(t, fg);
  return {
    error: toHex(colorOr(t.red, FALLBACK.red)),
    warn: toHex(colorOr(t.yellow, FALLBACK.yellow)),
    ok: toHex(colorOr(t.green, FALLBACK.green)),
    string: toHex(colorOr(t.green, FALLBACK.green)),
    accent: toHex(colorOr(t.cyan, FALLBACK.cyan)),
    keyword: toHex(colorOr(t.blue, FALLBACK.blue)),
    special: toHex(colorOr(t.magenta, FALLBACK.magenta)),
    dim: mixColors(fg, bg, DIM_MIX),
    faint: mixColors(fg, bg, FAINT_MIX),
  };
}

/**
 * Line-tint backgrounds from the same theme: the background moved a little toward red / yellow.
 * Opaque like every decoration color, so on a transparent window the tinted rows cover what is
 * behind them.
 */
export function buildLineTints(theme: ThemeColors | undefined): LineTints {
  const t: ThemeColors = theme ?? {};
  const bg = backgroundOf(t, colorOr(t.foreground, FALLBACK.foreground));
  return {
    error: mixColors(bg, colorOr(t.red, FALLBACK.red), TINT_MIX),
    warn: mixColors(bg, colorOr(t.yellow, FALLBACK.yellow), TINT_MIX),
  };
}

/**
 * Content key of the theme fields `buildPalette` reads. The session compares this — not the
 * theme object's identity — to detect theme changes, so a getter that ever hands out a fresh
 * object cannot make it drop and repaint every frame.
 */
export function paletteKey(theme: ThemeColors | undefined): string {
  const t: ThemeColors = theme ?? {};
  return [t.foreground, t.background, t.red, t.green, t.yellow, t.blue, t.magenta, t.cyan].join(
    '|',
  );
}
