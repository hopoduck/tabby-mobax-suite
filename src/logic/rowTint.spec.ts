import { describe, it, expect } from 'vitest';
import { normalizeRowColor } from './rowTint';

describe('normalizeRowColor', () => {
  it('keeps a real color value', () => {
    expect(normalizeRowColor('#ff0000')).toBe('#ff0000');
    expect(normalizeRowColor('red')).toBe('red');
  });

  it('trims surrounding whitespace', () => {
    expect(normalizeRowColor('  #1e90ff \n')).toBe('#1e90ff');
  });

  it('treats missing or blank values as no tint', () => {
    expect(normalizeRowColor(undefined)).toBeNull();
    expect(normalizeRowColor(null)).toBeNull();
    expect(normalizeRowColor('')).toBeNull();
    expect(normalizeRowColor('   ')).toBeNull();
  });

  it('treats non-string values as no tint', () => {
    // writeProfileGroup uses Object.assign, so clearing a color in Tabby's modal leaves the field
    // as undefined rather than deleting it; other junk can only come from a hand-edited config.
    expect(normalizeRowColor(0 as unknown as string)).toBeNull();
    expect(normalizeRowColor({} as unknown as string)).toBeNull();
  });
});
