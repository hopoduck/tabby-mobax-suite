import { describe, it, expect } from 'vitest';
import {
  highlightLine,
  lineTint,
  startsLogLine,
  normalizePresetFlags,
  rulesFor,
  PRESET_KEYS,
  PresetFlags,
  PresetKey,
} from './logHighlight';
import type { HighlightRole } from './highlightColors';

// Fixtures are synthetic lines shaped like a JBoss + log4j + MyBatis log — no real data.

const ALL = normalizePresetFlags(undefined);

function only(key: PresetKey): PresetFlags {
  const flags = normalizePresetFlags(undefined);
  for (const k of PRESET_KEYS) {
    flags[k] = k === key;
  }
  return flags;
}

function paint(text: string, flags: PresetFlags = ALL): Array<[string, HighlightRole]> {
  return highlightLine(text, rulesFor(flags)).map((s) => [text.slice(s.start, s.end), s.role]);
}

const WRAPPED =
  '2026-09-21 16:43:42,488 INFO  [stdout] (default task-1) DEBUG: com.example.app.web.SessionInterceptor - start';

describe('normalizePresetFlags / rulesFor', () => {
  it('reads missing or non-object input as all presets on', () => {
    for (const k of PRESET_KEYS) {
      expect(normalizePresetFlags(undefined)[k]).toBe(true);
      expect(normalizePresetFlags('x')[k]).toBe(true);
    }
  });

  it('turns off only presets explicitly set to false', () => {
    const f = normalizePresetFlags({ sql: false, level: 0 });
    expect(f.sql).toBe(false);
    expect(f.level).toBe(true);
    expect(f.dump).toBe(true);
  });

  it('keeps only the rules of enabled presets', () => {
    const rules = rulesFor(only('sql'));
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.every((r) => r.preset === 'sql')).toBe(true);
  });
});

describe('level + timestamp + logger on a JBoss-wrapped line', () => {
  it('dims the wrapper and timestamp, colors the inner level and logger', () => {
    expect(paint(WRAPPED)).toEqual([
      ['2026-09-21 16:43:42,488', 'dim'],
      ['INFO  [stdout] (default task-1)', 'dim'],
      ['DEBUG', 'dim'],
      ['com.example.app.web.', 'dim'],
      ['SessionInterceptor', 'accent'],
    ]);
  });

  it('colors an inner ERROR red while the stderr wrapper stays dim', () => {
    expect(
      paint('2026-09-21 16:43:42,488 ERROR [stderr] (default task-1) ERROR: boom', only('level')),
    ).toEqual([
      ['ERROR [stderr] (default task-1)', 'dim'],
      ['ERROR', 'error'],
    ]);
  });

  it('leaves the time plain when the timestamp preset is off', () => {
    const spans = paint(WRAPPED, { ...ALL, timestamp: false });
    expect(spans[0]).toEqual(['INFO  [stdout] (default task-1)', 'dim']);
  });
});

describe('level', () => {
  it('colors level words by severity and leaves INFO alone', () => {
    expect(paint('WARN disk almost full', only('level'))).toEqual([['WARN', 'warn']]);
    expect(paint('FATAL crash', only('level'))).toEqual([['FATAL', 'error']]);
    expect(paint('TRACE enter', only('level'))).toEqual([['TRACE', 'dim']]);
    expect(paint('INFO started', only('level'))).toEqual([]);
  });

  it('matches whole uppercase words only', () => {
    expect(paint('ERROR_CODE=5 WARNINGS', only('level'))).toEqual([]);
  });
});

describe('timestamp', () => {
  it('matches only at the start of the line', () => {
    expect(paint('created_at=2025-10-29 00:00:00 done', only('timestamp'))).toEqual([]);
  });

  it('recognizes ISO, bracketed, syslog, time-only and dotted forms', () => {
    expect(paint('[2026-09-21T16:43:42.488Z] start', only('timestamp'))).toEqual([
      ['2026-09-21T16:43:42.488Z', 'dim'],
    ]);
    expect(paint('Sep 21 16:43:42 host sshd[1]: ok', only('timestamp'))).toEqual([
      ['Sep 21 16:43:42', 'dim'],
    ]);
    expect(paint('16:43:42,488 INFO x', only('timestamp'))).toEqual([['16:43:42,488', 'dim']]);
    expect(paint('2026.09.21 16:43 x', only('timestamp'))).toEqual([['2026.09.21 16:43', 'dim']]);
    expect(paint('  2026-09-21 16:43:42 x', only('timestamp'))).toEqual([
      ['2026-09-21 16:43:42', 'dim'],
    ]);
  });
});

describe('logger', () => {
  it('dims the package, highlights the class, dims an identity hash', () => {
    expect(
      paint(
        'Releasing org.apache.ibatis.session.defaults.DefaultSqlSession@16afae41]',
        only('logger'),
      ),
    ).toEqual([
      ['org.apache.ibatis.session.defaults.', 'dim'],
      ['DefaultSqlSession', 'accent'],
      ['@16afae41', 'dim'],
    ]);
  });

  it('ignores single-segment names and host names', () => {
    expect(paint('orderMapper.selectList - ==> x', only('logger'))).toEqual([]);
    expect(paint('host app.example.com up', only('logger'))).toEqual([]);
  });
});

describe('sql', () => {
  it('colors markers, comments, strings and keywords after Preparing:', () => {
    const line =
      "DEBUG: orderMapper.find - ==>  Preparing: /* OrderMapper.find */ SELECT A.ID AS id FROM ORDERS A WHERE A.ST = 'D' LIMIT ?, ?";
    expect(paint(line, only('sql'))).toEqual([
      ['==>  Preparing:', 'special'],
      ['/* OrderMapper.find */', 'dim'],
      ['SELECT', 'keyword'],
      ['AS', 'keyword'],
      ['FROM', 'keyword'],
      ['WHERE', 'keyword'],
      ["'D'", 'string'],
      ['LIMIT', 'keyword'],
    ]);
  });

  it('does not treat -- as a comment (MyBatis collapses SQL onto one line)', () => {
    expect(paint('==>  Preparing: SELECT A -- ,B FROM T', only('sql'))).toEqual([
      ['==>  Preparing:', 'special'],
      ['SELECT', 'keyword'],
      ['FROM', 'keyword'],
    ]);
  });

  it('keeps a keyword inside a string literal as string', () => {
    expect(paint("==>  Preparing: SELECT 'FROM' FROM T", only('sql'))).toEqual([
      ['==>  Preparing:', 'special'],
      ['SELECT', 'keyword'],
      ["'FROM'", 'string'],
      ['FROM', 'keyword'],
    ]);
  });

  it('ignores keywords before the Preparing: anchor', () => {
    expect(paint('select from x ==>  Preparing: SELECT 1', only('sql'))).toEqual([
      ['==>  Preparing:', 'special'],
      ['SELECT', 'keyword'],
    ]);
  });

  it('dims parameter types and marks the result lines', () => {
    expect(paint('==> Parameters: 0(Integer), abc(String)', only('sql'))).toEqual([
      ['==> Parameters:', 'special'],
      ['(Integer)', 'dim'],
      ['(String)', 'dim'],
    ]);
    expect(paint('<==      Total: 10', only('sql'))).toEqual([['<==      Total:', 'special']]);
  });
});

describe('dump', () => {
  it('fades null/empty pairs and highlights the dumped class name', () => {
    expect(paint('OrderVO [a=null, id=7, b=null]', only('dump'))).toEqual([
      ['OrderVO', 'accent'],
      ['a=null', 'faint'],
      ['b=null', 'faint'],
    ]);
  });

  it('merges consecutive null/empty pairs into one span', () => {
    expect(paint('OrderVO [a=null, b=, c=null, id=7]', only('dump'))).toEqual([
      ['OrderVO', 'accent'],
      ['a=null, b=, c=null', 'faint'],
    ]);
  });

  it('leaves filled values alone, including base64-ish ones ending in ==', () => {
    expect(paint('MemberVO [pw=k3Q==, memo=&nbsp;, x=null]', only('dump'))).toEqual([
      ['MemberVO', 'accent'],
      ['x=null', 'faint'],
    ]);
  });

  it('needs a lowercase letter in the class name', () => {
    expect(paint('ERROR [stderr] x', only('dump'))).toEqual([]);
  });
});

describe('exception', () => {
  it('colors exception names and Caused by:', () => {
    expect(paint('java.lang.IllegalStateException: boom', only('exception'))).toEqual([
      ['java.lang.IllegalStateException', 'error'],
    ]);
    expect(paint('Caused by: java.io.IOException: disk', only('exception'))).toEqual([
      ['Caused by:', 'error'],
      ['java.io.IOException', 'error'],
    ]);
    expect(paint('java.lang.OutOfMemoryError: heap', only('exception'))).toEqual([
      ['java.lang.OutOfMemoryError', 'error'],
    ]);
  });

  it('dims Java stack frames, including module-qualified ones and "... N more"', () => {
    expect(
      paint('\tat com.example.app.OrderService.find(OrderService.java:42)', only('exception')),
    ).toEqual([['at com.example.app.OrderService.find(OrderService.java:42)', 'dim']]);
    expect(
      paint('\tat java.base/java.lang.Thread.run(Thread.java:833)', only('exception')),
    ).toEqual([['at java.base/java.lang.Thread.run(Thread.java:833)', 'dim']]);
    expect(paint('\t... 12 more', only('exception'))).toEqual([['... 12 more', 'dim']]);
  });

  it('handles Python tracebacks', () => {
    expect(paint('Traceback (most recent call last):', only('exception'))).toEqual([
      ['Traceback (most recent call last):', 'error'],
    ]);
    expect(paint('  File "app.py", line 3, in main', only('exception'))).toEqual([
      ['File "app.py", line 3, in main', 'dim'],
    ]);
  });

  it('ignores identifiers that merely contain Error', () => {
    expect(paint('handleError(onError)', only('exception'))).toEqual([]);
  });
});

describe('network', () => {
  it('colors a URL as one span, trimming trailing punctuation', () => {
    expect(paint('GET http://10.0.0.12:8080/order/list.do, next', only('network'))).toEqual([
      ['http://10.0.0.12:8080/order/list.do', 'keyword'],
    ]);
  });

  it('colors a URL and a request path on the same line', () => {
    expect(
      paint('REQUEST = http://10.0.0.12:48058 ACTION = /order/list.do{_csrf=x}', only('network')),
    ).toEqual([
      ['http://10.0.0.12:48058', 'keyword'],
      ['/order/list.do', 'keyword'],
    ]);
  });

  it('colors IPv4 with a port, but not version-like numbers', () => {
    expect(paint('accepted from 192.168.0.10:22 closed', only('network'))).toEqual([
      ['192.168.0.10:22', 'special'],
    ]);
    expect(paint('version 1.1.665282787.178', only('network'))).toEqual([]);
    expect(paint('Chrome/150.0.0.0 Safari/537.36', only('network'))).toEqual([]);
  });

  it('colors request paths only when they start with /', () => {
    expect(paint('requestURI::: /order/list.do', only('network'))).toEqual([
      ['/order/list.do', 'keyword'],
    ]);
    expect(paint('GET /api/v1/users', only('network'))).toEqual([['/api/v1/users', 'keyword']]);
    expect(paint('view bmp/order/list', only('network'))).toEqual([]);
    expect(paint('</div>', only('network'))).toEqual([]);
  });
});

describe('duration', () => {
  it('is ok under one second and error from one second', () => {
    expect(paint('done (3ms)', only('duration'))).toEqual([['3ms', 'ok']]);
    expect(paint('took 999 ms', only('duration'))).toEqual([['999 ms', 'ok']]);
    expect(paint('slow (1000ms)', only('duration'))).toEqual([['1000ms', 'error']]);
  });

  it('needs ms as a whole word', () => {
    expect(paint('10msgs queued', only('duration'))).toEqual([]);
  });
});

describe('priority across presets', () => {
  it('keeps a level word inside a SQL string as string', () => {
    const spans = paint("==>  Preparing: SELECT 'ERROR' FROM T");
    expect(spans).toContainEqual(["'ERROR'", 'string']);
    expect(spans).not.toContainEqual(['ERROR', 'error']);
  });

  it('keeps an IP inside a URL as part of the URL', () => {
    expect(paint('http://10.0.0.12:8080/x')).toEqual([['http://10.0.0.12:8080/x', 'keyword']]);
  });

  it('produces nothing for a disabled preset', () => {
    expect(paint('WARN x', { ...ALL, level: false })).toEqual([]);
  });
});

describe('lineTint', () => {
  it('tints by the error and warn level words', () => {
    for (const level of ['FATAL', 'SEVERE', 'CRITICAL', 'ERROR']) {
      expect(lineTint(`2026-09-21 16:43:42,488 ${level} [main] c.e.Foo - boom`)).toBe('error');
    }
    expect(lineTint('2026-09-21 16:43:42,488 WARN [main] c.e.Foo - slow')).toBe('warn');
    expect(lineTint('[WARNING] deprecated')).toBe('warn');
  });

  it('leaves INFO, DEBUG, TRACE and level-less lines alone', () => {
    expect(lineTint('2026-09-21 16:43:42,488 INFO [main] started')).toBeNull();
    expect(lineTint('TRACE enter')).toBeNull();
    expect(lineTint('plain output')).toBeNull();
  });

  it('decides by the first level word only', () => {
    expect(lineTint('2026-09-21 16:43:42,488 INFO [main] retry ERROR=0')).toBeNull();
    expect(lineTint(`${WRAPPED} after ERROR`)).toBeNull();
    expect(lineTint('ERROR: disk full, WARN: retrying')).toBe('error');
  });

  it('skips the JBoss wrapper and uses the level inside it', () => {
    expect(
      lineTint('2026-09-21 16:43:42,488 ERROR [stderr] (default task-1) at c.e.Foo.run()'),
    ).toBeNull();
    expect(lineTint('2026-09-21 16:43:42,488 ERROR [stderr] (default task-1) ERROR: boom')).toBe(
      'error',
    );
    expect(lineTint('2026-09-21 16:43:42,488 INFO  [stdout] (default task-1) WARN: slow')).toBe(
      'warn',
    );
  });

  it('ignores lowercase and embedded words', () => {
    expect(lineTint('error: not a level word here')).toBeNull();
    expect(lineTint('ERRORS=0 WARNED=1')).toBeNull();
  });
});

describe('startsLogLine', () => {
  it('recognizes a row that opens with a log timestamp', () => {
    expect(startsLogLine('2026-09-21 16:08:57,081 INFO x')).toBe(true);
    expect(startsLogLine('[2026-09-21T16:08:57.081Z] x')).toBe(true);
    expect(startsLogLine('Sep 22 10:00:00 host sshd[1]: x')).toBe(true);
    expect(startsLogLine('16:08:57,081 ERROR x')).toBe(true);
  });

  it('rejects a fold that merely continues a line', () => {
    expect(startsLogLine('AS count /* count */ ,CAMP.SVC_CONT_ID')).toBe(false);
    expect(startsLogLine("x = '2026-09-21 16:08:57'")).toBe(false);
  });
});
