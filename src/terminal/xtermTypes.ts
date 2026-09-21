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
}

export interface XTerminal {
  readonly rows: number;
  readonly options: { readonly theme?: unknown };
  readonly buffer: { readonly active: XBuffer; readonly onBufferChange: XEvent<XBuffer> };
  readonly onRender: XEvent<{ start: number; end: number }>;
  readonly onWriteParsed: XEvent<void>;
  readonly onResize: XEvent<{ cols: number; rows: number }>;
  registerMarker(cursorYOffset?: number): XMarker | undefined;
  registerDecoration(options: XDecorationOptions): XDisposable | undefined;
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
