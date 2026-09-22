import { describe, it, expect } from 'vitest';
import {
  parseColor,
  toHex,
  mixColors,
  buildPalette,
  buildLineTints,
  paletteKey,
} from './highlightColors';

describe('parseColor', () => {
  it('parses #rgb, #rrggbb and #rrggbbaa', () => {
    expect(parseColor('#abc')).toEqual({ r: 0xaa, g: 0xbb, b: 0xcc, a: 1 });
    expect(parseColor('#112233')).toEqual({ r: 0x11, g: 0x22, b: 0x33, a: 1 });
    expect(parseColor('#11223380')).toEqual({ r: 0x11, g: 0x22, b: 0x33, a: 0x80 / 255 });
  });

  it('parses rgb() and rgba(), tolerating case and whitespace', () => {
    expect(parseColor(' RGB(1, 2, 3) ')).toEqual({ r: 1, g: 2, b: 3, a: 1 });
    expect(parseColor('rgba(10,20,30,0.5)')).toEqual({ r: 10, g: 20, b: 30, a: 0.5 });
  });

  it('returns null for anything else', () => {
    expect(parseColor(undefined)).toBeNull();
    expect(parseColor('')).toBeNull();
    expect(parseColor('red')).toBeNull();
    expect(parseColor('#12345')).toBeNull();
  });
});

describe('toHex / mixColors', () => {
  it('formats lowercase #rrggbb and drops alpha', () => {
    expect(toHex({ r: 255, g: 0, b: 16, a: 0.2 })).toBe('#ff0010');
  });

  it('blends linearly from the first color to the second', () => {
    const white = { r: 255, g: 255, b: 255, a: 1 };
    const black = { r: 0, g: 0, b: 0, a: 1 };
    expect(mixColors(white, black, 0)).toBe('#ffffff');
    expect(mixColors(white, black, 1)).toBe('#000000');
    expect(mixColors(white, black, 0.5)).toBe('#808080');
  });
});

describe('buildPalette', () => {
  const theme = {
    foreground: '#ffffff',
    background: '#000000',
    red: '#ff0000',
    green: '#00ff00',
    yellow: '#ffff00',
    blue: '#0000ff',
    magenta: '#ff00ff',
    cyan: '#00ffff',
  };

  it('maps roles to the theme ANSI colors', () => {
    const p = buildPalette(theme);
    expect(p.error).toBe('#ff0000');
    expect(p.warn).toBe('#ffff00');
    expect(p.ok).toBe('#00ff00');
    expect(p.string).toBe('#00ff00');
    expect(p.accent).toBe('#00ffff');
    expect(p.keyword).toBe('#0000ff');
    expect(p.special).toBe('#ff00ff');
  });

  it('derives dim and faint by mixing the foreground toward the background', () => {
    const p = buildPalette(theme);
    expect(p.dim).toBe('#8c8c8c'); // 255 - 255 * 0.45 = 140.25 → 140
    expect(p.faint).toBe('#4d4d4d'); // 255 - 255 * 0.7 = 76.5 → 77
  });

  it('assumes a dark background when the theme one is transparent and the text is light', () => {
    const p = buildPalette({ ...theme, background: '#00000000' });
    expect(p.dim).toBe('#9a9a9a'); // toward #1e1e1e: 255 + (30 - 255) * 0.45 = 153.75 → 154
  });

  it('assumes a light background when the theme one is transparent and the text is dark', () => {
    const p = buildPalette({ ...theme, foreground: '#000000', background: 'rgba(0,0,0,0)' });
    expect(p.dim).toBe('#737373'); // toward #ffffff: 255 * 0.45 = 114.75 → 115
  });

  it('falls back per role when a theme entry is missing or unparsable', () => {
    const p = buildPalette({ ...theme, red: 'not-a-color', blue: undefined });
    expect(p.error).toBe('#e06c75');
    expect(p.keyword).toBe('#61afef');
    expect(p.ok).toBe('#00ff00');
  });

  it('works without a theme at all', () => {
    const p = buildPalette(undefined);
    expect(p.error).toBe('#e06c75');
    expect(p.dim).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('buildLineTints', () => {
  it('moves the background a fifth of the way toward red and yellow', () => {
    const t = buildLineTints({ background: '#000000', red: '#ff0000', yellow: '#ffff00' });
    expect(t.error).toBe('#330000'); // 255 * 0.2 = 51
    expect(t.warn).toBe('#333300');
  });

  it('tints the assumed background when the theme one is transparent', () => {
    const t = buildLineTints({ foreground: '#ffffff', background: '#00000000', red: '#ff0000' });
    expect(t.error).toBe('#4b1818'); // from #1e1e1e: 30 + (255 - 30) * 0.2 = 75, 30 * 0.8 = 24
  });

  it('falls back to the default red and yellow', () => {
    const t = buildLineTints(undefined);
    expect(t.error).toMatch(/^#[0-9a-f]{6}$/);
    expect(t.warn).not.toBe(t.error);
  });
});

describe('paletteKey', () => {
  it('is equal for equal content in different objects', () => {
    expect(paletteKey({ foreground: '#fff', red: '#f00' })).toBe(
      paletteKey({ foreground: '#fff', red: '#f00' }),
    );
  });

  it('changes when a color the palette reads changes', () => {
    expect(paletteKey({ red: '#f00' })).not.toBe(paletteKey({ red: '#e00' }));
  });

  it('accepts an undefined theme', () => {
    expect(typeof paletteKey(undefined)).toBe('string');
  });
});
