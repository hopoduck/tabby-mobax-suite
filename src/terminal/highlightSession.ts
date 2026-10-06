// Paints log highlights onto one terminal tab's xterm with decorations — the byte stream is never
// touched. Recomputes only the visible viewport, once per animation frame: each visible row gets
// one marker, the row's colored runs (and an ERROR/WARN line's background band) hang off it as
// decorations, and a row is rebuilt only when its logical line's content key changes. Registering/removing a decoration makes xterm do a full
// refresh (→ onRender → another job); that job then finds nothing changed and stops — so every
// update must stay diff-only. Tabby/xterm-dependent → manual QA; the decisions live in
// logic/{logHighlight,cellText,highlightColors}.ts.

import { Subject } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import type { ConfigService } from 'tabby-core';
import {
  buildLineTints,
  buildPalette,
  paletteKey,
  HighlightPalette,
  LineTint,
  LineTints,
  ThemeColors,
} from '../logic/highlightColors';
import {
  highlightLine,
  lineTint,
  normalizePresetFlags,
  rulesFor,
  HighlightRule,
} from '../logic/logHighlight';
import {
  continuesRow,
  joinRows,
  logicalRange,
  spansToRuns,
  tintRuns,
  CellInfo,
  CellRun,
  RowCells,
  RowRun,
} from '../logic/cellText';
import { purgeStrandedDecorations } from './xtermTypes';
import type {
  XBuffer,
  XBufferLine,
  XCell,
  XDecorationOptions,
  XDisposable,
  XMarker,
  XTerminal,
} from './xtermTypes';

/** A logical line longer than this many rows is only scanned near the viewport. */
const MAX_LINE_ROWS = 200;
/** Rows kept on each side of the viewport when a long line is clipped. */
const LINE_WINDOW_MARGIN = 20;
/** A logical line longer than this many characters is left unpainted: repainting it on every
 *  scroll (a huge one-line dump in less) costs more than its colors are worth. */
const MAX_LINE_CHARS = 3000;
/** Rows (re)built per animation frame; the rest continue on the next frame. */
const MAX_ROWS_PER_FRAME = 300;
/** Live decorations per terminal; rows past the cap stay plain until the view changes. */
const MAX_DECORATIONS = 5000;

interface RowEntry {
  marker: XMarker;
  key: string;
  decorations: XDisposable[];
}

/** What one logical line paints: glyph colors, and a background band when its level asks. */
interface LinePaint {
  runs: RowRun[];
  tint: LineTint | null;
  tinted: CellRun[];
}

function isStyled(c: XCell): boolean {
  return !c.isFgDefault() || !c.isBgDefault() || c.isInverse() !== 0;
}

function cellInfo(c: XCell): CellInfo {
  const bgStyled = !c.isBgDefault() || c.isInverse() !== 0;
  return {
    chars: c.getChars(),
    width: c.getWidth(),
    styled: bgStyled || !c.isFgDefault(),
    bgStyled,
  };
}

export class HighlightSession {
  private readonly entries = new Map<XMarker, RowEntry>();
  private readonly listeners: XDisposable[] = [];
  private readonly destroyed$ = new Subject<void>();
  private frame: number | null = null;
  private enabled = true;
  private broken = false;
  private rules: HighlightRule[] = [];
  private configKey = '';
  /** The level preset also tints ERROR/WARN lines. */
  private tintLines = true;
  private palette: HighlightPalette | null = null;
  private tints: LineTints | null = null;
  private themeKey = '';
  private bufferType: string | null = null;
  private decorationCount = 0;
  /** Set when a drop may have stranded decorations in xterm's list; cleared by a purge. */
  private dirtyDecorationList = false;
  private cell: XCell | null = null;

  constructor(
    private readonly xterm: XTerminal,
    private readonly config: ConfigService,
  ) {
    this.readConfig();
    const schedule = (): void => this.schedule();
    this.listeners.push(
      xterm.onRender(schedule),
      xterm.onWriteParsed(schedule),
      xterm.onResize(schedule),
      xterm.buffer.onBufferChange(schedule),
    );
    config.changed$.pipe(takeUntil(this.destroyed$)).subscribe(() => {
      if (this.readConfig()) {
        this.broken = false;
        this.dropAll();
        this.schedule();
      }
    });
    this.schedule();
  }

  dispose(): void {
    if (this.frame !== null) {
      cancelAnimationFrame(this.frame);
      this.frame = null;
    }
    for (const listener of this.listeners) {
      listener.dispose();
    }
    this.listeners.length = 0;
    this.destroyed$.next();
    this.destroyed$.complete();
    this.dropAll();
  }

  /** Re-read `mobaxHighlight`; true when the effective settings changed. */
  private readConfig(): boolean {
    const raw = this.config.store.mobaxHighlight;
    const enabled = raw?.enabled !== false;
    const flags = normalizePresetFlags(raw?.presets);
    const key = JSON.stringify({ enabled, flags });
    if (key === this.configKey) {
      return false;
    }
    this.configKey = key;
    this.enabled = enabled;
    this.rules = rulesFor(flags);
    this.tintLines = flags.level;
    return true;
  }

  private schedule(): void {
    if (this.frame !== null) {
      return;
    }
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.run();
    });
  }

  private run(): void {
    if (this.broken) {
      return;
    }
    try {
      this.update();
    } catch (e) {
      // A highlighter bug must never break the terminal: go quiet until settings change.
      console.warn('[mobax-highlight] disabled for this tab until settings change', e);
      this.broken = true;
      this.dropAll();
    }
  }

  private update(): void {
    if (!this.enabled || this.rules.length === 0) {
      this.dropAll();
      return;
    }
    const theme = this.xterm.options.theme as ThemeColors | undefined;
    const themeKey = paletteKey(theme);
    if (this.palette === null || themeKey !== this.themeKey) {
      this.themeKey = themeKey;
      this.palette = buildPalette(theme);
      this.tints = buildLineTints(theme);
      this.dropAll();
    }
    const buf = this.xterm.buffer.active;
    if (buf.type !== this.bufferType) {
      // Cell-color decorations are not buffer-aware: ones anchored in the normal buffer would
      // paint over the alternate screen (vim/less), and the reverse.
      this.bufferType = buf.type;
      this.dropAll();
    }
    const top = buf.viewportY;
    const bottom = Math.min(top + this.xterm.rows, buf.length);

    // Deleting from a Map while iterating it is well-defined in JS, so drop() is safe here.
    const byRow = new Map<number, RowEntry>();
    for (const entry of this.entries.values()) {
      const line = entry.marker.line;
      if (entry.marker.isDisposed || line < top || line >= bottom || byRow.has(line)) {
        this.drop(entry);
      } else {
        byRow.set(line, entry);
      }
    }

    const continues = (row: number): boolean => this.continues(buf, row);
    let budget = MAX_ROWS_PER_FRAME;
    let deferred = false;
    let y = top;
    while (y < bottom && !deferred) {
      const { start, end } = logicalRange(
        continues,
        buf.length,
        y,
        top,
        bottom,
        MAX_LINE_ROWS,
        LINE_WINDOW_MARGIN,
      );
      const key = this.lineKey(buf, start, end);
      let paint: LinePaint | null = null;
      for (let row = Math.max(start, top); row <= Math.min(end, bottom - 1); row++) {
        const existing = byRow.get(row);
        if (existing && existing.key === key) {
          continue;
        }
        if (budget === 0) {
          deferred = true;
          break;
        }
        budget--;
        if (existing) {
          this.drop(existing);
        }
        if (paint === null) {
          paint = this.computePaint(buf, start, end);
        }
        this.paintRow(buf, row, key, paint);
      }
      y = end + 1;
    }
    this.purgeIfDirty();
    if (deferred) {
      this.schedule();
    }
  }

  /** Content key of rows [start, end]: their text plus the columns the app colored. */
  private lineKey(buf: XBuffer, start: number, end: number): string {
    const cell = this.reusableCell(buf);
    const parts: string[] = [];
    for (let row = start; row <= end; row++) {
      const line = buf.getLine(row);
      if (!line) {
        parts.push('');
        continue;
      }
      let styled = '';
      for (let x = 0; x < line.length; x++) {
        const c = line.getCell(x, cell);
        if (c && isStyled(c)) {
          styled += x + ',';
        }
      }
      parts.push(line.translateToString(true) + '\u0001' + styled);
    }
    return parts.join('\u0002');
  }

  /** Whether `row` continues the row above it: xterm's own wrap, or a fold a pager drew. */
  private continues(buf: XBuffer, row: number): boolean {
    const line = buf.getLine(row);
    const above = buf.getLine(row - 1);
    if (!line || !above) {
      return false;
    }
    return continuesRow({
      wrapped: line.isWrapped,
      statusRow: buf.type === 'alternate' && row === buf.length - 1,
      beforeLast: this.cellAt(buf, above, above.length - 2),
      last: this.cellAt(buf, above, above.length - 1),
      first: this.cellAt(buf, line, 0),
      text: () => line.translateToString(true),
    });
  }

  private cellAt(buf: XBuffer, line: XBufferLine, x: number): CellInfo | undefined {
    const c = x < 0 ? undefined : line.getCell(x, this.reusableCell(buf));
    return c ? cellInfo(c) : undefined;
  }

  private computePaint(buf: XBuffer, start: number, end: number): LinePaint {
    const rows: RowCells[] = [];
    for (let row = start; row <= end; row++) {
      rows.push(this.readRow(buf, row));
    }
    const line = joinRows(rows);
    if (line.text.length > MAX_LINE_CHARS) {
      return { runs: [], tint: null, tinted: [] };
    }
    const tint = this.tintLines ? lineTint(line.text) : null;
    return {
      runs: spansToRuns(line, highlightLine(line.text, this.rules)),
      tint,
      tinted: tint ? tintRuns(rows) : [],
    };
  }

  private readRow(buf: XBuffer, row: number): RowCells {
    const cells: CellInfo[] = [];
    const line = buf.getLine(row);
    if (line) {
      const cell = this.reusableCell(buf);
      for (let x = 0; x < line.length; x++) {
        const c = line.getCell(x, cell);
        if (!c) {
          break;
        }
        cells.push(cellInfo(c));
      }
    }
    return { row, cells };
  }

  private reusableCell(buf: XBuffer): XCell {
    if (this.cell === null) {
      this.cell = buf.getNullCell();
    }
    return this.cell;
  }

  private paintRow(buf: XBuffer, row: number, key: string, paint: LinePaint): void {
    if (this.decorationCount >= MAX_DECORATIONS) {
      return; // no entry: the row is retried on the next view change
    }
    // registerMarker takes an offset from the cursor's absolute line (baseY + cursorY).
    const marker = this.xterm.registerMarker(row - (buf.baseY + buf.cursorY));
    if (!marker) {
      return;
    }
    const decorations: XDisposable[] = [];
    // xterm applies a decoration's background and foreground independently, so a glyph color on
    // top of the band keeps both.
    const add = (
      run: CellRun,
      color: Pick<XDecorationOptions, 'foregroundColor' | 'backgroundColor'>,
    ): void => {
      if (run.row !== row || this.decorationCount >= MAX_DECORATIONS) {
        return;
      }
      const decoration = this.xterm.registerDecoration({
        marker,
        x: run.col,
        width: run.width,
        ...color,
      });
      if (decoration) {
        decorations.push(decoration);
        this.decorationCount++;
      }
    };
    for (const run of paint.tinted) {
      add(run, { backgroundColor: this.tints[paint.tint] });
    }
    for (const run of paint.runs) {
      add(run, { foregroundColor: this.palette[run.role] });
    }
    this.entries.set(marker, { marker, key, decorations });
  }

  /**
   * Decorations first, marker last. xterm keeps decorations in a list sorted by `marker.line`, and
   * `Marker.dispose` sets `line = -1` *before* the decorations hung off it remove themselves — so
   * their key lookup misses and they stay in the list, out of order. A few of those break the
   * list's binary search and whole rows stop being colored.
   */
  private drop(entry: RowEntry): void {
    this.entries.delete(entry.marker);
    this.decorationCount -= entry.decorations.length;
    this.dirtyDecorationList = true;
    if (entry.marker.isDisposed) {
      return; // xterm deleted the line itself (CSI L/M, trim): its decorations went via the marker
    }
    for (const decoration of entry.decorations) {
      decoration.dispose();
    }
    entry.marker.dispose();
  }

  private dropAll(): void {
    for (const entry of this.entries.values()) {
      this.drop(entry);
    }
    this.decorationCount = 0;
    this.purgeIfDirty();
  }

  /** Net for the lines xterm deletes on its own, which `drop()` cannot order. */
  private purgeIfDirty(): void {
    if (this.dirtyDecorationList) {
      this.dirtyDecorationList = false;
      purgeStrandedDecorations(this.xterm);
    }
  }
}
