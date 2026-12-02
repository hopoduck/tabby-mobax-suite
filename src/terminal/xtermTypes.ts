// Minimal structural types for the xterm.js members the log highlighter uses. @xterm/xterm is not
// installed in this repo (tabby-terminal's typings import it; skipLibCheck hides that), and at
// runtime the object is the host Tabby's xterm 5.x Terminal, reached as tab.frontend.xterm.

export interface XDisposable {
  dispose(): void;
}

export type XEvent<T> = (listener: (e: T) => void) => XDisposable;

export interface XCell {
  getChars(): string;
  getWidth(): number;
  isFgDefault(): boolean;
  isBgDefault(): boolean;
  isInverse(): number;
}

export interface XBufferLine {
  readonly isWrapped: boolean;
  readonly length: number;
  getCell(x: number, cell?: XCell): XCell | undefined;
  translateToString(trimRight?: boolean, startColumn?: number, endColumn?: number): string;
}

export interface XBuffer {
  readonly type: 'normal' | 'alternate';
  readonly viewportY: number;
  readonly baseY: number;
  readonly cursorY: number;
  readonly length: number;
  getLine(y: number): XBufferLine | undefined;
  getNullCell(): XCell;
}

export interface XMarker extends XDisposable {
  readonly line: number;
  readonly isDisposed: boolean;
}

export interface XDecorationOptions {
  marker: XMarker;
  x?: number;
  width?: number;
  foregroundColor?: string;
  backgroundColor?: string;
}

export interface XTerminal {
  /** The terminal's root DOM element (holds the keyboard-input textarea); set once opened. */
  readonly element?: HTMLElement;
  readonly rows: number;
  readonly options: { readonly theme?: unknown };
  readonly buffer: { readonly active: XBuffer; readonly onBufferChange: XEvent<XBuffer> };
  readonly onRender: XEvent<{ start: number; end: number }>;
  readonly onWriteParsed: XEvent<void>;
  readonly onResize: XEvent<{ cols: number; rows: number }>;
  registerMarker(cursorYOffset?: number): XMarker | undefined;
  registerDecoration(options: XDecorationOptions): XDisposable | undefined;
}

interface ListedDecoration {
  readonly marker?: { readonly isDisposed?: boolean; readonly line: number };
}

/**
 * Removes decorations whose marker is already disposed from xterm's decoration list and restores
 * its `marker.line` order. xterm's `Marker.dispose` sets `line = -1` before the decorations hung off
 * it delete themselves, so that delete misses whenever xterm itself disposes a marker (lines
 * removed by CSI L/M) and the leftover breaks the list's binary search. Reaches into `_core`
 * internals (verified against Tabby 1.0.234's bundled xterm); a no-op when that shape is absent.
 */
export function purgeStrandedDecorations(xterm: XTerminal): void {
  const list = (
    xterm as unknown as {
      _core?: { _decorationService?: { _decorations?: { _array?: unknown } } };
    }
  )._core?._decorationService?._decorations?._array;
  if (!Array.isArray(list)) {
    return;
  }
  const items = list as ListedDecoration[];
  const live = items.filter((d) => d?.marker && !d.marker.isDisposed);
  if (live.length === items.length) {
    return;
  }
  // Rows painted while the list was out of order may have been inserted out of place too.
  live.sort((a, b) => a.marker.line - b.marker.line);
  items.length = 0;
  for (const d of live) {
    items.push(d);
  }
}

/** `candidate` as an xterm this highlighter can drive, or null. */
export function asXTerminal(candidate: unknown): XTerminal | null {
  const x = candidate as Partial<XTerminal> | null | undefined;
  if (
    !x ||
    typeof x.registerDecoration !== 'function' ||
    typeof x.registerMarker !== 'function' ||
    !x.buffer?.active
  ) {
    return null;
  }
  return x as XTerminal;
}
