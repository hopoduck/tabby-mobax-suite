// Built-in log highlight presets for the terminal highlighter (see terminal/highlightSession.ts).
// Pure — no Tabby/xterm imports — so every preset is unit-tested against synthetic log lines.
// highlightLine() takes one logical line (wrapped rows already joined by cellText.ts) and returns
// non-overlapping colored spans. Rules run in priority order and claim characters all-or-nothing,
// so nesting is predictable: an IP inside a URL keeps the URL color, a SQL keyword inside a string
// literal keeps the string color.

import type { HighlightRole, LineTint } from './highlightColors';

export type PresetKey =
  | 'level'
  | 'timestamp'
  | 'logger'
  | 'sql'
  | 'dump'
  | 'exception'
  | 'network'
  | 'duration';

export const PRESET_KEYS: readonly PresetKey[] = [
  'level',
  'timestamp',
  'logger',
  'sql',
  'dump',
  'exception',
  'network',
  'duration',
];

export type PresetFlags = Record<PresetKey, boolean>;

export interface HighlightSpan {
  start: number;
  end: number;
  role: HighlightRole;
}

export interface HighlightRule {
  preset: PresetKey;
  /** Must carry the `g` flag — lastIndex drives the scan. */
  pattern: RegExp;
  /** Role for the whole match, or computed from it (null = skip the match). */
  role?: HighlightRole | ((m: RegExpExecArray) => HighlightRole | null);
  /** Roles for capture groups 1..n instead of `role`. The groups MUST partition the match in
   *  order with no gaps — offsets are derived by summing group lengths. */
  parts?: readonly HighlightRole[];
  /** Only scan the text after the first match of this (non-global) anchor. */
  after?: RegExp;
}

const MONTHS = 'Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec';

// Log header timestamps: ISO 8601 (space or T, `,`/`.` fraction, Z/offset), dotted date,
// syslog, and time-only (JBoss console format).
const TIMESTAMP = [
  String.raw`\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})?`,
  String.raw`\d{4}\.\d{2}\.\d{2} \d{2}:\d{2}(?::\d{2})?`,
  String.raw`(?:${MONTHS}) {1,2}\d{1,2} \d{2}:\d{2}:\d{2}`,
  String.raw`\d{2}:\d{2}:\d{2}[.,]\d{3}`,
].join('|');

// A line-start timestamp with its separator, and the JBoss/WildFly stdout wrapper that may follow
// it (`INFO  [stdout] (default task-1)`).
const LINE_HEAD = String.raw`^\s*\[?(?:${TIMESTAMP})\]?\s+`;
const JBOSS_WRAPPER = String.raw`[A-Z]+\s+\[(?:stdout|stderr)\]\s+\([^)]*\)`;

const SQL_KEYWORDS = [
  'SELECT',
  'FROM',
  'WHERE',
  'JOIN',
  'INNER',
  'LEFT',
  'RIGHT',
  'OUTER',
  'CROSS',
  'ON',
  'AND',
  'OR',
  'NOT',
  'AS',
  'CASE',
  'WHEN',
  'THEN',
  'ELSE',
  'END',
  'ORDER',
  'GROUP',
  'BY',
  'HAVING',
  'LIMIT',
  'OFFSET',
  'ASC',
  'DESC',
  'INSERT',
  'INTO',
  'VALUES',
  'UPDATE',
  'SET',
  'DELETE',
  'BETWEEN',
  'IN',
  'IS',
  'NULL',
  'LIKE',
  'UNION',
  'ALL',
  'DISTINCT',
  'EXISTS',
];

const PREPARING = /==>\s+Preparing:/;
const PARAMETERS = /==>\s+Parameters:/;

/** Every rule, highest priority first: exception, sql, level, timestamp, network, duration, dump, logger. */
export const RULES: readonly HighlightRule[] = [
  // exception — frames first so a frame naming an exception class is dimmed as a whole
  {
    preset: 'exception',
    pattern: /\bat\s+(?:[\w$.-]+\/)?(?:[\w$<>-]+\.)+[\w$<>-]+\([^()]*\)/g,
    role: 'dim',
  },
  { preset: 'exception', pattern: /\.\.\. \d+ more\b/g, role: 'dim' },
  { preset: 'exception', pattern: /\bFile "[^"]*", line \d+(?:, in [\w<>.]+)?/g, role: 'dim' },
  { preset: 'exception', pattern: /Traceback \(most recent call last\):/g, role: 'error' },
  { preset: 'exception', pattern: /\bCaused by:/g, role: 'error' },
  {
    preset: 'exception',
    pattern: /(?<![\w$.])(?:[A-Za-z_$][\w$]*\.)*[A-Z][\w$]*(?:Exception|Error)\b/g,
    role: 'error',
  },

  // sql (MyBatis) — no `--` comments: MyBatis collapses the statement onto one line, so `--`
  // would swallow the rest of the live SQL.
  {
    preset: 'sql',
    pattern: /(?:==>|<==)\s+(?:Preparing|Parameters|Total|Updates|Columns|Row):/g,
    role: 'special',
  },
  { preset: 'sql', pattern: /\/\*[\s\S]*?\*\//g, role: 'dim', after: PREPARING },
  { preset: 'sql', pattern: /'(?:[^']|'')*'/g, role: 'string', after: PREPARING },
  {
    preset: 'sql',
    pattern: new RegExp(String.raw`\b(?:${SQL_KEYWORDS.join('|')})\b`, 'gi'),
    role: 'keyword',
    after: PREPARING,
  },
  { preset: 'sql', pattern: /\([A-Z]\w*\)/g, role: 'dim', after: PARAMETERS },

  // level — the JBoss/WildFly stdout wrapper after a line-start timestamp is always INFO (stdout)
  // or ERROR (stderr), so it recedes and the inner level is the one that reads.
  {
    preset: 'level',
    pattern: new RegExp(String.raw`(?<=${LINE_HEAD})${JBOSS_WRAPPER}`, 'g'),
    role: 'dim',
  },
  { preset: 'level', pattern: /\b(?:FATAL|SEVERE|CRITICAL|ERROR)\b/g, role: 'error' },
  { preset: 'level', pattern: /\b(?:WARN|WARNING)\b/g, role: 'warn' },
  { preset: 'level', pattern: /\b(?:DEBUG|TRACE)\b/g, role: 'dim' },

  // timestamp — line start only: timestamps inside dumped values are data.
  {
    preset: 'timestamp',
    pattern: new RegExp(String.raw`(?<=^\s*\[?)(?:${TIMESTAMP})`, 'g'),
    role: 'dim',
  },

  // network
  {
    preset: 'network',
    pattern: /\bhttps?:\/\/[^\s"'<>{}|\\^`]*[^\s"'<>{}|\\^`.,;:)\]]/g,
    role: 'keyword',
  },
  {
    preset: 'network',
    // not after `/` — user-agent versions like `Chrome/150.0.0.0` look exactly like an IPv4
    pattern: /(?<![\w./])(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?(?!\w|\.\d)/g,
    role: 'special',
  },
  {
    preset: 'network',
    pattern:
      /(?<![\w/.:~-])(?:\/[\w.-]+){2,}\/?|(?<![\w/.:~-])\/[\w-]+\.(?:do|action|jsp|json|html?|php|aspx?)\b/g,
    role: 'keyword',
  },

  // duration
  {
    preset: 'duration',
    pattern: /(?<![\w.])(\d+(?:\.\d+)?) ?ms\b/g,
    role: (m) => (Number(m[1]) >= 1000 ? 'error' : 'ok'),
  },

  // dump — a run of consecutive null/empty pairs is one match (fewer decorations).
  {
    preset: 'dump',
    pattern:
      /(?<![\w.])[A-Za-z_][\w.]*=(?:null)?(?=[,\]}])(?:, [A-Za-z_][\w.]*=(?:null)?(?=[,\]}]))*/g,
    role: 'faint',
  },
  {
    preset: 'dump',
    pattern: /(?<![\w.$])(?=[A-Z][\w$]*[a-z])[A-Z][\w$]*(?= \[)/g,
    role: 'accent',
  },

  // logger
  {
    preset: 'logger',
    pattern: /(?<![\w.$/])((?:[a-z_]\w*\.){2,})([A-Z][\w$]*)/g,
    parts: ['dim', 'accent'],
  },
  { preset: 'logger', pattern: /(?<=[\w$])@[0-9a-f]{6,16}\b/g, role: 'dim' },
];

/** Config `mobaxHighlight.presets` → flags. Anything but an explicit `false` reads as on. */
export function normalizePresetFlags(raw: unknown): PresetFlags {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<PresetKey, unknown>>;
  const flags = {} as PresetFlags;
  for (const key of PRESET_KEYS) {
    flags[key] = src[key] !== false;
  }
  return flags;
}

/** The rules of the enabled presets, still in priority order. */
export function rulesFor(flags: PresetFlags): HighlightRule[] {
  return RULES.filter((rule) => flags[rule.preset]);
}

const WRAPPER_AT_START = new RegExp(LINE_HEAD + JBOSS_WRAPPER);
const FIRST_LEVEL = /\b(?:FATAL|SEVERE|CRITICAL|ERROR|WARN|WARNING|INFO|DEBUG|TRACE)\b/;
const ERROR_LEVELS = new Set(['FATAL', 'SEVERE', 'CRITICAL', 'ERROR']);
const WARN_LEVELS = new Set(['WARN', 'WARNING']);

/**
 * Background tint for a whole logical line, from its level. Only the first level word counts, so
 * `INFO ... ERROR=0` stays plain; the JBoss wrapper is skipped because it is always INFO or ERROR
 * by stream, not by level.
 */
export function lineTint(text: string): LineTint | null {
  const wrapper = WRAPPER_AT_START.exec(text);
  const level = FIRST_LEVEL.exec(wrapper ? text.slice(wrapper[0].length) : text)?.[0];
  if (ERROR_LEVELS.has(level)) {
    return 'error';
  }
  return WARN_LEVELS.has(level) ? 'warn' : null;
}

const LOG_LINE_START = new RegExp(String.raw`^\s*\[?(?:${TIMESTAMP})`);

/** Whether a row opens with a log timestamp — the start of a new log line, never a fold of one. */
export function startsLogLine(text: string): boolean {
  return LOG_LINE_START.test(text);
}

function isFree(claimed: Uint8Array, start: number, end: number): boolean {
  for (let i = start; i < end; i++) {
    if (claimed[i]) {
      return false;
    }
  }
  return true;
}

function matchSpans(rule: HighlightRule, m: RegExpExecArray): HighlightSpan[] {
  const start = m.index;
  if (rule.parts) {
    const spans: HighlightSpan[] = [];
    let at = start;
    rule.parts.forEach((role, i) => {
      const group = m[i + 1] ?? '';
      if (group.length > 0) {
        spans.push({ start: at, end: at + group.length, role });
      }
      at += group.length;
    });
    return spans;
  }
  const role = typeof rule.role === 'function' ? rule.role(m) : rule.role;
  return role ? [{ start, end: start + m[0].length, role }] : [];
}

/** Colored spans for one logical line, sorted by start, never overlapping. */
export function highlightLine(text: string, rules: readonly HighlightRule[]): HighlightSpan[] {
  const claimed = new Uint8Array(text.length);
  const spans: HighlightSpan[] = [];
  for (const rule of rules) {
    let from = 0;
    if (rule.after) {
      const anchor = rule.after.exec(text);
      if (!anchor) {
        continue;
      }
      from = anchor.index + anchor[0].length;
    }
    const re = rule.pattern;
    re.lastIndex = from;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (end === start) {
        re.lastIndex++;
        continue;
      }
      if (!isFree(claimed, start, end)) {
        continue;
      }
      const found = matchSpans(rule, m);
      if (found.length === 0) {
        continue;
      }
      claimed.fill(1, start, end);
      spans.push(...found);
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}
