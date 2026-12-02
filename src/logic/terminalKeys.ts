// Which plain keystrokes the plugin takes over from the program running in a terminal tab.
// Only in the normal screen: full-screen programs (less, vim, htop, man) switch to the alternate
// screen, and there every key keeps going to the program. In the normal screen (shell prompt,
// `tail -f`) PageUp/PageDown scroll the scrollback and Ctrl+F opens Tabby's search panel.

export type TerminalKeyAction = 'page-up' | 'page-down' | 'search';

export interface TerminalKeyInfo {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
  isComposing: boolean;
}

export interface TerminalKeysFlags {
  /** PageUp/PageDown scroll the scrollback. */
  pageScroll: boolean;
  /** Ctrl+F opens the search panel. */
  searchKey: boolean;
}

/** `mobaxTerminalKeys` as stored → flags; a missing or non-boolean key reads as on. */
export function normalizeTerminalKeysFlags(raw: unknown): TerminalKeysFlags {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    pageScroll: r.pageScroll !== false,
    searchKey: r.searchKey !== false,
  };
}

export function terminalKeyAction(
  e: TerminalKeyInfo,
  bufferType: string,
  flags: TerminalKeysFlags,
): TerminalKeyAction | null {
  if (bufferType !== 'normal' || e.isComposing) {
    return null;
  }
  const otherMods = e.altKey || e.shiftKey || e.metaKey;
  if (flags.pageScroll && !e.ctrlKey && !otherMods) {
    if (e.key === 'PageUp') {
      return 'page-up';
    }
    if (e.key === 'PageDown') {
      return 'page-down';
    }
  }
  // `code`, not `key`: with the Korean layout active, Ctrl+F reports key 'ㄹ'.
  if (flags.searchKey && e.ctrlKey && !otherMods && e.code === 'KeyF') {
    return 'search';
  }
  return null;
}
