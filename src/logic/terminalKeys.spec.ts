import { describe, expect, it } from 'vitest';
import {
  normalizeTerminalKeysFlags,
  terminalKeyAction,
  TerminalKeyInfo,
  TerminalKeysFlags,
} from './terminalKeys';

const ON: TerminalKeysFlags = { pageScroll: true, searchKey: true };

function key(partial: Partial<TerminalKeyInfo>): TerminalKeyInfo {
  return {
    key: '',
    code: '',
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    metaKey: false,
    isComposing: false,
    ...partial,
  };
}

const pageUp = key({ key: 'PageUp', code: 'PageUp' });
const pageDown = key({ key: 'PageDown', code: 'PageDown' });
const ctrlF = key({ key: 'f', code: 'KeyF', ctrlKey: true });

describe('terminalKeyAction', () => {
  it('scrolls on plain PageUp/PageDown in the normal screen', () => {
    expect(terminalKeyAction(pageUp, 'normal', ON)).toBe('page-up');
    expect(terminalKeyAction(pageDown, 'normal', ON)).toBe('page-down');
  });

  it('opens search on Ctrl+F in the normal screen', () => {
    expect(terminalKeyAction(ctrlF, 'normal', ON)).toBe('search');
  });

  it('matches Ctrl+F by physical key while the Korean layout is active', () => {
    expect(terminalKeyAction(key({ key: 'ㄹ', code: 'KeyF', ctrlKey: true }), 'normal', ON)).toBe(
      'search',
    );
  });

  it('leaves every key to the program in the alternate screen', () => {
    expect(terminalKeyAction(pageUp, 'alternate', ON)).toBeNull();
    expect(terminalKeyAction(pageDown, 'alternate', ON)).toBeNull();
    expect(terminalKeyAction(ctrlF, 'alternate', ON)).toBeNull();
  });

  it('leaves modified PageUp/PageDown alone (Tabby binds those itself)', () => {
    expect(terminalKeyAction({ ...pageUp, altKey: true }, 'normal', ON)).toBeNull();
    expect(terminalKeyAction({ ...pageUp, ctrlKey: true }, 'normal', ON)).toBeNull();
    expect(terminalKeyAction({ ...pageDown, shiftKey: true }, 'normal', ON)).toBeNull();
  });

  it('leaves Ctrl+Shift+F and other Ctrl combos alone', () => {
    expect(terminalKeyAction({ ...ctrlF, shiftKey: true }, 'normal', ON)).toBeNull();
    expect(terminalKeyAction({ ...ctrlF, altKey: true }, 'normal', ON)).toBeNull();
    expect(terminalKeyAction(key({ key: 'b', code: 'KeyB', ctrlKey: true }), 'normal', ON)).toBeNull();
    expect(terminalKeyAction(key({ key: 'f', code: 'KeyF' }), 'normal', ON)).toBeNull();
  });

  it('does nothing mid IME composition', () => {
    expect(terminalKeyAction({ ...pageUp, isComposing: true }, 'normal', ON)).toBeNull();
    expect(terminalKeyAction({ ...ctrlF, isComposing: true }, 'normal', ON)).toBeNull();
  });

  it('respects each toggle on its own', () => {
    const noScroll = { pageScroll: false, searchKey: true };
    expect(terminalKeyAction(pageUp, 'normal', noScroll)).toBeNull();
    expect(terminalKeyAction(ctrlF, 'normal', noScroll)).toBe('search');
    const noSearch = { pageScroll: true, searchKey: false };
    expect(terminalKeyAction(ctrlF, 'normal', noSearch)).toBeNull();
    expect(terminalKeyAction(pageUp, 'normal', noSearch)).toBe('page-up');
  });
});

describe('normalizeTerminalKeysFlags', () => {
  it('reads a missing config as all on', () => {
    expect(normalizeTerminalKeysFlags(undefined)).toEqual(ON);
    expect(normalizeTerminalKeysFlags({})).toEqual(ON);
  });

  it('turns off only an explicit false', () => {
    expect(normalizeTerminalKeysFlags({ pageScroll: false })).toEqual({
      pageScroll: false,
      searchKey: true,
    });
    expect(normalizeTerminalKeysFlags({ searchKey: false, pageScroll: 'x' })).toEqual({
      pageScroll: true,
      searchKey: false,
    });
  });
});
