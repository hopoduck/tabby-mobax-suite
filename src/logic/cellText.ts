// Maps between terminal cells and the joined text of one logical line for the log highlighter
// (see terminal/highlightSession.ts). Pure — the session reads xterm cells into CellInfo — so the
// wrap and wide-char handling is unit-tested. Positions come from the cells xterm actually laid
// out, never from width arithmetic, so CJK, emoji, and a wide char pushed to the next row by a
// full row all map exactly.

import type { HighlightRole } from './highlightColors';
import type { HighlightSpan } from './logHighlight';

export interface CellInfo {
  /** '' for a never-written cell and for the placeholder right of a wide char. */
  chars: string;
  /** 1 normal, 2 wide (CJK/emoji), 0 the placeholder right of a wide char. */
  width: number;
  /** Colored or inverted by the application — never painted over. */
  styled: boolean;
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

export interface RowRun {
  row: number;
  col: number;
  width: number;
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
 * Rows [start, end] of the logical line containing row `y`, where `isWrapped(row)` means the row
 * continues the one above. Walks at most `maxRows` each way; a line longer than that is clipped
 * to the viewport [top, bottom) ± `margin` so one giant line cannot stall a frame.
 */
export function logicalRange(
  isWrapped: (row: number) => boolean,
  length: number,
  y: number,
  top: number,
  bottom: number,
  maxRows: number,
  margin: number,
): { start: number; end: number } {
  let start = y;
  while (start > 0 && isWrapped(start) && y - start < maxRows) {
    start--;
  }
  let end = y;
  while (end + 1 < length && isWrapped(end + 1) && end - y < maxRows) {
    end++;
  }
  if (end - start >= maxRows) {
    start = Math.max(start, top - margin);
    end = Math.min(end, bottom - 1 + margin);
  }
  return { start, end };
}
