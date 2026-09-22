// Maps between terminal cells and the joined text of one logical line for the log highlighter
// (see terminal/highlightSession.ts), and decides which rows form one. Pure — the session reads
// xterm cells into CellInfo — so the wrap, fold and wide-char handling is unit-tested. Positions come from the cells xterm actually laid
// out, never from width arithmetic, so CJK, emoji, and a wide char pushed to the next row by a
// full row all map exactly.

import type { HighlightRole } from './highlightColors';
import { startsLogLine } from './logHighlight';
import type { HighlightSpan } from './logHighlight';

export interface CellInfo {
  /** '' for a never-written cell and for the placeholder right of a wide char. */
  chars: string;
  /** 1 normal, 2 wide (CJK/emoji), 0 the placeholder right of a wide char. */
  width: number;
  /** Colored or inverted by the application — never painted over. */
  styled: boolean;
  /** Background set or inverted by the application (bars, menus) — the line tint skips it. */
  bgStyled: boolean;
}

export interface RowCells {
  /** Absolute buffer row. */
  row: number;
  cells: CellInfo[];
}

export interface LogicalLine {
  text: string;
  /** Per UTF-16 index of `text`: the source cell's row, column, width and styled flag. */
  row: number[];
  col: number[];
  width: number[];
  styled: boolean[];
}

export interface CellRun {
  row: number;
  col: number;
  width: number;
}

export interface RowRun extends CellRun {
  role: HighlightRole;
}

/** Join the rows of one logical line into text plus a per-character cell map. */
export function joinRows(rows: readonly RowCells[]): LogicalLine {
  const line: LogicalLine = { text: '', row: [], col: [], width: [], styled: [] };
  const parts: string[] = [];
  for (const r of rows) {
    // Trailing never-written cells are the unused rest of the row, or the one-cell gap a wide
    // char left when it did not fit at the end of a row it wrapped from. Neither is text.
    let last = r.cells.length - 1;
    while (last >= 0 && r.cells[last].chars === '') {
      last--;
    }
    for (let col = 0; col <= last; col++) {
      const cell = r.cells[col];
      if (cell.width === 0) {
        continue; // right half of a wide char
      }
      const chars = cell.chars === '' ? ' ' : cell.chars; // interior gap the cursor jumped past
      parts.push(chars);
      for (let k = 0; k < chars.length; k++) {
        line.row.push(r.row);
        line.col.push(col);
        line.width.push(Math.max(1, cell.width));
        line.styled.push(cell.styled);
      }
    }
  }
  line.text = parts.join('');
  return line;
}

/**
 * Per-row runs for the spans of one logical line: split at row boundaries, skip app-colored
 * cells, and merge adjacent cells of the same role (one decoration per run).
 */
export function spansToRuns(line: LogicalLine, spans: readonly HighlightSpan[]): RowRun[] {
  const runs: RowRun[] = [];
  let cur: RowRun | null = null;
  for (const span of spans) {
    for (let i = span.start; i < span.end; i++) {
      if (line.styled[i]) {
        cur = null;
        continue;
      }
      const row = line.row[i];
      const col = line.col[i];
      if (cur && cur.row === row && cur.role === span.role) {
        if (col < cur.col + cur.width) {
          continue; // another code unit of a cell already in the run (surrogate pair)
        }
        if (col === cur.col + cur.width) {
          cur.width += line.width[i];
          continue;
        }
      }
      cur = { row, col, width: line.width[i], role: span.role };
      runs.push(cur);
    }
  }
  return runs;
}

/**
 * Background runs for a tinted logical line: every row edge to edge (a band, not just the text),
 * split around cells the app gave a background of its own.
 */
export function tintRuns(rows: readonly RowCells[]): CellRun[] {
  const runs: CellRun[] = [];
  for (const r of rows) {
    let cur: CellRun | null = null;
    for (let col = 0; col < r.cells.length; col++) {
      if (r.cells[col].bgStyled) {
        cur = null;
      } else if (cur) {
        cur.width++;
      } else {
        cur = { row: r.row, col, width: 1 };
        runs.push(cur);
      }
    }
  }
  return runs;
}

/** The seam between a row and the row below it. */
export interface RowSeam {
  /** xterm flagged the lower row as wrapped: it folded the line itself. */
  wrapped: boolean;
  /** The lower row is the alternate screen's bottom row — a pager prompt or an editor cmdline. */
  statusRow: boolean;
  /** The upper row's last two cells, and the lower row's first. */
  beforeLast: CellInfo | undefined;
  last: CellInfo | undefined;
  first: CellInfo | undefined;
  /** The lower row's text — read only once the cells say it may continue. */
  text: () => string;
}

function written(cell: CellInfo | undefined): boolean {
  return !!cell && (cell.chars !== '' || cell.width === 0);
}

/**
 * Whether the lower row continues the upper one. xterm only flags wraps it made itself; a pager or
 * editor that folds a long line on its own (less, vim) ends every row with a newline, so the flag
 * stays off. Such a fold still fills the row to its last column — or to the one before it when the
 * next char was a wide one that did not fit — and goes on at column 0 of the next row. Not a fold:
 * an app background at the seam (status bars, menus), or a next row that opens with a log timestamp
 * (`less -S` / `nowrap` rows are full too, and each of those starts a new log line).
 */
export function continuesRow(seam: RowSeam): boolean {
  if (seam.wrapped) {
    return true;
  }
  const { beforeLast, last, first } = seam;
  if (seam.statusRow || !last || !first || first.chars === '' || last.bgStyled || first.bgStyled) {
    return false;
  }
  const full = written(last) || (written(beforeLast) && first.width === 2);
  return full && !startsLogLine(seam.text());
}

/**
 * Rows [start, end] of the logical line containing row `y`, where `continues(row)` means the row
 * continues the one above. Walks at most `maxRows` each way; a line longer than that is clipped
 * to the viewport [top, bottom) ± `margin` so one giant line cannot stall a frame.
 */
export function logicalRange(
  continues: (row: number) => boolean,
  length: number,
  y: number,
  top: number,
  bottom: number,
  maxRows: number,
  margin: number,
): { start: number; end: number } {
  let start = y;
  while (start > 0 && continues(start) && y - start < maxRows) {
    start--;
  }
  let end = y;
  while (end + 1 < length && continues(end + 1) && end - y < maxRows) {
    end++;
  }
  if (end - start >= maxRows) {
    start = Math.max(start, top - margin);
    end = Math.min(end, bottom - 1 + margin);
  }
  return { start, end };
}
