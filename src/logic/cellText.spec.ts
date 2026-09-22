import { describe, it, expect } from 'vitest';
import {
  joinRows,
  spansToRuns,
  tintRuns,
  continuesRow,
  logicalRange,
  CellInfo,
  RowSeam,
} from './cellText';

const c = (chars: string, width = 1, styled = false, bgStyled = false): CellInfo => ({
  chars,
  width,
  styled,
  bgStyled,
});
const EMPTY = c(''); // never-written cell
const PH = c('', 0); // placeholder right of a wide char
const ascii = (s: string): CellInfo[] => [...s].map((ch) => c(ch));

describe('joinRows', () => {
  it('drops trailing never-written cells', () => {
    const line = joinRows([{ row: 5, cells: [...ascii('ab'), EMPTY, EMPTY] }]);
    expect(line.text).toBe('ab');
    expect(line.row).toEqual([5, 5]);
    expect(line.col).toEqual([0, 1]);
  });

  it('reads an interior never-written cell as a space', () => {
    const line = joinRows([{ row: 0, cells: [c('a'), EMPTY, c('b'), EMPTY] }]);
    expect(line.text).toBe('a b');
    expect(line.col).toEqual([0, 1, 2]);
  });

  it('joins wrapped rows into one line', () => {
    const line = joinRows([
      { row: 10, cells: ascii('abc') },
      { row: 11, cells: ascii('def') },
      { row: 12, cells: [c('g'), EMPTY, EMPTY] },
    ]);
    expect(line.text).toBe('abcdefg');
    expect([line.row[3], line.col[3]]).toEqual([11, 0]);
    expect([line.row[6], line.col[6]]).toEqual([12, 0]);
  });

  it('maps a Korean character to its two-cell position', () => {
    const line = joinRows([{ row: 0, cells: [c('a'), c('한', 2), PH, c('b')] }]);
    expect(line.text).toBe('a한b');
    expect(line.col).toEqual([0, 1, 3]);
    expect(line.width).toEqual([1, 2, 1]);
  });

  it('skips the gap a wide char left when it did not fit at a row end', () => {
    const line = joinRows([
      { row: 0, cells: [c('a'), c('b'), EMPTY] },
      { row: 1, cells: [c('한', 2), PH, c('c')] },
    ]);
    expect(line.text).toBe('ab한c');
    expect(line.row).toEqual([0, 0, 1, 1]);
    expect(line.col).toEqual([0, 1, 0, 2]);
  });

  it('maps both code units of a surrogate pair to the same cell', () => {
    const line = joinRows([{ row: 0, cells: [c('😀', 2), PH, c('x')] }]);
    expect(line.text).toBe('😀x');
    expect(line.col).toEqual([0, 0, 2]);
  });
});

describe('spansToRuns', () => {
  it('turns a span into a run on its row', () => {
    const line = joinRows([{ row: 3, cells: ascii('hello world') }]);
    expect(spansToRuns(line, [{ start: 6, end: 11, role: 'error' }])).toEqual([
      { row: 3, col: 6, width: 5, role: 'error' },
    ]);
  });

  it('splits a span at a row boundary', () => {
    const line = joinRows([
      { row: 10, cells: ascii('abc') },
      { row: 11, cells: ascii('def') },
    ]);
    expect(spansToRuns(line, [{ start: 1, end: 5, role: 'dim' }])).toEqual([
      { row: 10, col: 1, width: 2, role: 'dim' },
      { row: 11, col: 0, width: 2, role: 'dim' },
    ]);
  });

  it('counts a wide char as two cells', () => {
    const line = joinRows([{ row: 0, cells: [c('a'), c('한', 2), PH, c('b')] }]);
    expect(spansToRuns(line, [{ start: 1, end: 3, role: 'accent' }])).toEqual([
      { row: 0, col: 1, width: 3, role: 'accent' },
    ]);
  });

  it('emits one cell for a surrogate pair', () => {
    const line = joinRows([{ row: 0, cells: [c('😀', 2), PH, c('x')] }]);
    expect(spansToRuns(line, [{ start: 0, end: 2, role: 'ok' }])).toEqual([
      { row: 0, col: 0, width: 2, role: 'ok' },
    ]);
  });

  it('never paints app-colored cells, splitting the run around them', () => {
    const line = joinRows([{ row: 0, cells: [c('a'), c('b'), c('c', 1, true), c('d')] }]);
    expect(spansToRuns(line, [{ start: 0, end: 4, role: 'warn' }])).toEqual([
      { row: 0, col: 0, width: 2, role: 'warn' },
      { row: 0, col: 3, width: 1, role: 'warn' },
    ]);
  });

  it('merges adjacent same-role spans but not different roles', () => {
    const line = joinRows([{ row: 0, cells: ascii('abcdef') }]);
    expect(
      spansToRuns(line, [
        { start: 0, end: 2, role: 'dim' },
        { start: 2, end: 4, role: 'dim' },
        { start: 4, end: 6, role: 'error' },
      ]),
    ).toEqual([
      { row: 0, col: 0, width: 4, role: 'dim' },
      { row: 0, col: 4, width: 2, role: 'error' },
    ]);
  });
});

describe('tintRuns', () => {
  it('covers every row edge to edge, blank cells included', () => {
    expect(
      tintRuns([
        { row: 4, cells: ascii('abc') },
        { row: 5, cells: [c('d'), EMPTY, EMPTY] },
      ]),
    ).toEqual([
      { row: 4, col: 0, width: 3 },
      { row: 5, col: 0, width: 3 },
    ]);
  });

  it('counts both halves of a wide char', () => {
    expect(tintRuns([{ row: 0, cells: [c('한', 2), PH, c('a')] }])).toEqual([
      { row: 0, col: 0, width: 3 },
    ]);
  });

  it('leaves cells with an app background alone but paints over app-colored text', () => {
    const cells = [c('a', 1, true), c('b', 1, true, true), c('c'), c('d')];
    expect(tintRuns([{ row: 0, cells }])).toEqual([
      { row: 0, col: 0, width: 1 },
      { row: 0, col: 2, width: 2 },
    ]);
  });
});

describe('continuesRow', () => {
  const seam = (over: Partial<RowSeam>): RowSeam => ({
    wrapped: false,
    statusRow: false,
    beforeLast: c('y'),
    last: c('z'),
    first: c('a'),
    text: () => 'AS count /* count */',
    ...over,
  });

  it('trusts the wrap xterm made itself', () => {
    expect(continuesRow(seam({ wrapped: true, last: EMPTY, first: EMPTY }))).toBe(true);
  });

  it('joins a row a pager filled to the last column', () => {
    expect(continuesRow(seam({}))).toBe(true);
  });

  it('joins a row that ends in the right half of a wide char', () => {
    expect(continuesRow(seam({ beforeLast: c('한', 2), last: PH }))).toBe(true);
  });

  it('joins a row one short when a wide char did not fit and went on below', () => {
    expect(continuesRow(seam({ last: EMPTY, first: c('상', 2) }))).toBe(true);
  });

  it('does not join a row that stops short of the edge', () => {
    expect(continuesRow(seam({ last: EMPTY }))).toBe(false);
    expect(continuesRow(seam({ beforeLast: EMPTY, last: EMPTY, first: c('상', 2) }))).toBe(false);
  });

  it('does not join onto an empty row', () => {
    expect(continuesRow(seam({ first: EMPTY }))).toBe(false);
  });

  it('never joins into the alternate screen bottom row (a pager prompt)', () => {
    expect(continuesRow(seam({ statusRow: true, text: () => ':' }))).toBe(false);
  });

  it('never joins across an app background at the seam', () => {
    expect(continuesRow(seam({ last: c('z', 1, true, true) }))).toBe(false);
    expect(continuesRow(seam({ first: c('(', 1, true, true) }))).toBe(false);
  });

  it('keeps full rows apart when the next one starts a new log line', () => {
    const next = seam({ text: () => '2026-09-21 16:08:57,081 INFO  [stdout] (default task-4)' });
    expect(continuesRow(next)).toBe(false);
  });

  it('reads the next row text only when the cells allow a fold', () => {
    let reads = 0;
    const text = (): string => {
      reads++;
      return 'x';
    };
    continuesRow(seam({ last: EMPTY, text }));
    continuesRow(seam({ wrapped: true, text }));
    expect(reads).toBe(0);
  });
});

describe('logicalRange', () => {
  it('finds the rows of a wrapped line around a row', () => {
    const wrapped = new Set([3, 4]);
    const isWrapped = (r: number): boolean => wrapped.has(r);
    expect(logicalRange(isWrapped, 10, 3, 0, 10, 200, 20)).toEqual({ start: 2, end: 4 });
    expect(logicalRange(isWrapped, 10, 2, 0, 10, 200, 20)).toEqual({ start: 2, end: 4 });
    expect(logicalRange(isWrapped, 10, 0, 0, 10, 200, 20)).toEqual({ start: 0, end: 0 });
  });

  it('reaches above the viewport for a line that starts off-screen', () => {
    const isWrapped = (r: number): boolean => r >= 6 && r <= 9;
    expect(logicalRange(isWrapped, 30, 7, 7, 20, 200, 20)).toEqual({ start: 5, end: 9 });
  });

  it('clips a giant line to the viewport plus a margin', () => {
    const isWrapped = (r: number): boolean => r >= 1;
    expect(logicalRange(isWrapped, 1000, 500, 500, 520, 200, 20)).toEqual({
      start: 480,
      end: 539,
    });
  });
});
