import { describe, it, expect } from 'vitest';
import {
  buildStatsCommand,
  parseStats,
  formatUptime,
  formatUptimeLong,
  formatBootTime,
  formatSpan,
  formatSize,
  formatGB,
  formatMemPair,
  memPercent,
  historyStats,
  severityOf,
  loadSeverity,
  parseLogins,
  parseOsName,
  parseServerIp,
  sessionEndpoint,
  formatEndpoint,
  internalIp,
} from './serverStats';

const RAW = [
  '@@HOST',
  'myhost',
  '@@CONN',
  '203.0.113.7 51234 10.0.12.34 22',
  '@@OS',
  'NAME="Ubuntu"',
  'PRETTY_NAME="Ubuntu 22.04.4 LTS"',
  'ID=ubuntu',
  '@@UNAME',
  '5.15.0-105-generic x86_64',
  '@@NPROC',
  '8',
  '@@UP',
  '123456.78 987654.32',
  '@@LOAD',
  '1.82 1.45 1.20 2/512 12345',
  '@@CPU',
  'cpu  100 0 50 1000 20 0 5 0 0 0',
  '@@MEM',
  'MemTotal:       263168000 kB',
  'MemFree:          1000000 kB',
  'MemAvailable:   131584000 kB',
  'Buffers:           100000 kB',
  'Cached:           2000000 kB',
  'SwapCached:         50000 kB',
  'SReclaimable:      300000 kB',
  'SwapTotal:        2097152 kB',
  'SwapFree:         1048576 kB',
  '@@WHO',
  'e7works',
  '@@LOGIN',
  'e7works  pts/0        2026-12-18 09:12 (10.0.12.34)',
  'e7works  pts/1        2026-12-18 10:40 (10.0.12.34)',
  'admin    pts/2        2026-12-17 18:05 (192.168.0.77)',
  'root     tty1         2026-12-01 04:50',
  '@@DF',
  'Filesystem     1024-blocks      Used Available Capacity Mounted on',
  '/dev/sda1        263192304 209340000  53852304      85% /',
  '/dev/sda2          1000000    480000    520000      48% /boot',
  '/dev/sda3        500000000 240000000 260000000      48% /data',
  '',
].join('\n');

describe('buildStatsCommand', () => {
  it('includes every section marker', () => {
    const cmd = buildStatsCommand();
    for (const m of [
      '@@HOST',
      '@@CONN',
      '@@OS',
      '@@UNAME',
      '@@NPROC',
      '@@UP',
      '@@LOAD',
      '@@CPU',
      '@@MEM',
      '@@WHO',
      '@@LOGIN',
      '@@DF',
    ]) {
      expect(cmd).toContain(m);
    }
  });

  it('emits the @@END completion sentinel as the last line', () => {
    expect(buildStatsCommand().trimEnd().endsWith('echo "@@END"')).toBe(true);
  });
});

describe('parseStats', () => {
  it('parses host, mem, uptime, user, sessions, disks from a realistic blob', () => {
    const s = parseStats(RAW, null);
    expect(s.ok).toBe(true);
    expect(s.host).toBe('myhost');
    expect(s.serverIp).toBe('10.0.12.34');
    expect(s.uptimeSec).toBeCloseTo(123456.78, 2);
    expect(s.user).toBe('e7works');
    expect(s.sessions).toBe(4);
    expect(s.mem).toEqual({
      usedBytes: 131584000 * 1024,
      totalBytes: 263168000 * 1024,
      availBytes: 131584000 * 1024,
      // Buffers + Cached + SReclaimable (SwapCached is not buff/cache)
      cacheBytes: 2400000 * 1024,
      swapTotalBytes: 2097152 * 1024,
      swapUsedBytes: 1048576 * 1024,
    });
    expect(s.disks.map((d) => ({ mount: d.mount, usePct: d.usePct }))).toEqual([
      { mount: '/', usePct: 85 },
      { mount: '/boot', usePct: 48 },
      { mount: '/data', usePct: 48 },
    ]);
  });

  it('parses the host-detail sections: OS name, kernel/arch, cores, load average', () => {
    const s = parseStats(RAW, null);
    expect(s.osName).toBe('Ubuntu 22.04.4 LTS');
    expect(s.osId).toBe('ubuntu');
    expect(s.kernel).toBe('5.15.0-105-generic');
    expect(s.arch).toBe('x86_64');
    expect(s.cores).toBe(8);
    expect(s.load).toEqual([1.82, 1.45, 1.2]);
  });

  it('keeps device and byte sizes for each disk', () => {
    expect(parseStats(RAW, null).disks[0]).toEqual({
      mount: '/',
      usePct: 85,
      device: '/dev/sda1',
      sizeBytes: 263192304 * 1024,
      usedBytes: 209340000 * 1024,
      availBytes: 53852304 * 1024,
    });
  });

  it('returns the raw cpu sample but null cpuPct/breakdown when there is no previous sample', () => {
    const s = parseStats(RAW, null);
    expect(s.cpuSample).toEqual({
      total: 1175,
      idle: 1020,
      user: 100,
      system: 55,
      iowait: 20,
      steal: 0,
    });
    expect(s.cpuPct).toBeNull();
    expect(s.cpuBreakdown).toBeNull();
  });

  it('computes cpuPct and the user/system/iowait/steal split from the delta', () => {
    const prev = { total: 1075, idle: 960, user: 70, system: 45, iowait: 15, steal: 0 };
    const s = parseStats(RAW, prev);
    // dTotal = 100, dIdle = 60 -> (1 - 0.6) * 100 = 40
    expect(s.cpuPct).toBe(40);
    expect(s.cpuBreakdown).toEqual({ user: 30, system: 10, iowait: 5, steal: 0 });
  });

  it('has no breakdown against a pre-breakdown sample (total/idle only)', () => {
    const s = parseStats(RAW, { total: 1075, idle: 960 } as never);
    expect(s.cpuPct).toBe(40);
    expect(s.cpuBreakdown).toBeNull();
  });

  it('leaves optional sections null when the server prints nothing for them', () => {
    const s = parseStats(['@@HOST', 'h', '@@UNAME', '@@NPROC', '@@LOAD', '@@END'].join('\n'), null);
    expect(s.ok).toBe(true);
    expect(s.kernel).toBeNull();
    expect(s.cores).toBeNull();
    expect(s.load).toBeNull();
    expect(s.osName).toBeNull();
    expect(s.serverIp).toBeNull();
  });

  it('marks ok=false for output without any markers', () => {
    const s = parseStats('totally unrelated text', null);
    expect(s.ok).toBe(false);
    expect(s.disks).toEqual([]);
  });

  it('excludes pseudo filesystems (efivarfs, /sys, /dev/shm) but keeps /boot/efi', () => {
    const raw = [
      '@@DF',
      'Filesystem     1024-blocks      Used Available Capacity Mounted on',
      '/dev/sda1        100 85 15      85% /',
      '/dev/sda2        100 48 52      48% /boot/efi',
      'efivarfs              4  3  1      75% /sys/firmware/efi/efivars',
      'tmpfs               100  1 99       1% /dev/shm',
      '@@END',
    ].join('\n');
    expect(parseStats(raw, null).disks.map((d) => d.mount)).toEqual(['/', '/boot/efi']);
  });

  it('drops duplicate-device rows (Synology Btrfs snapshot mount of the same filesystem)', () => {
    const raw = [
      '@@DF',
      'Filesystem     1024-blocks       Used  Available Capacity Mounted on',
      '/dev/md0           2385528    1560496     706248      69% /',
      '/dev/vg1000/lv   229791500   21153384  208638116      10% /volume2',
      '/dev/md3        1870744844  717183616 1153561228      39% /volume1',
      '/dev/md2        7496836364 7203854252  292982112      97% /volume3',
      '/dev/md2        7496836364 7203854252  292982112      97% /volume3/web/#snapshot',
      '@@END',
    ].join('\n');
    expect(parseStats(raw, null).disks.map((d) => [d.mount, d.usePct])).toEqual([
      ['/', 69],
      ['/volume2', 10],
      ['/volume1', 39],
      ['/volume3', 97],
    ]);
  });

  it('ignores the @@END sentinel (and anything after it) without polluting disks', () => {
    const s = parseStats(RAW + '@@END\nsome trailing noise\n', null);
    expect(s.disks.map((d) => d.mount)).toEqual(['/', '/boot', '/data']);
  });
});

describe('parseLogins', () => {
  it('splits GNU who rows into user / tty / login time / remote host', () => {
    expect(
      parseLogins([
        'e7works  pts/0        2026-12-18 09:12 (10.0.12.34)',
        'root     tty1         2026-12-01 04:50',
        'kim      pts/3        Dec 18 09:12 (laptop.local)',
      ]),
    ).toEqual([
      { user: 'e7works', tty: 'pts/0', from: '10.0.12.34', login: '2026-12-18 09:12' },
      { user: 'root', tty: 'tty1', from: null, login: '2026-12-01 04:50' },
      { user: 'kim', tty: 'pts/3', from: 'laptop.local', login: 'Dec 18 09:12' },
    ]);
  });

  it('skips blank lines and a busybox-style header row', () => {
    expect(
      parseLogins(['USER       TTY      IDLE      TIME            HOST', '', 'a pts/0 x']),
    ).toEqual([{ user: 'a', tty: 'pts/0', from: null, login: 'x' }]);
  });

  it('treats empty parentheses (local X display) as no remote host', () => {
    expect(parseLogins(['a pts/0 2026-12-18 09:12 ()'])[0].from).toBeNull();
  });
});

describe('parseOsName', () => {
  it('reads PRETTY_NAME with or without quotes', () => {
    expect(parseOsName(['ID=x', 'PRETTY_NAME="Rocky Linux 9.3 (Blue Onyx)"'])).toBe(
      'Rocky Linux 9.3 (Blue Onyx)',
    );
    expect(parseOsName(['PRETTY_NAME=Alpine'])).toBe('Alpine');
    expect(parseOsName(['ID=x'])).toBeNull();
  });
});

describe('parseServerIp', () => {
  it('takes the server side (3rd field) of SSH_CONNECTION, not the client side', () => {
    expect(parseServerIp(['203.0.113.7 51234 10.0.12.34 22'])).toBe('10.0.12.34');
  });

  it('unwraps an IPv4-mapped IPv6 address and drops a zone id', () => {
    expect(parseServerIp(['::ffff:1.2.3.4 5 ::ffff:10.0.12.34 22'])).toBe('10.0.12.34');
    expect(parseServerIp(['fe80::2%eth0 5 fe80::1%eth0 22'])).toBe('fe80::1');
  });

  it('is null when the variable is missing or not in the expected shape', () => {
    expect(parseServerIp([])).toBeNull();
    expect(parseServerIp([''])).toBeNull();
    expect(parseServerIp(['1.2.3.4 5'])).toBeNull();
    expect(parseServerIp(['printenv: command not found here'])).toBeNull();
    expect(parseServerIp(['UNKNOWN 65535 UNKNOWN 65535'])).toBeNull();
  });
});

describe('sessionEndpoint', () => {
  it('reads host and port from the session profile', () => {
    expect(
      sessionEndpoint({ profile: { options: { host: 'web01.example.com', port: 2222 } } }),
    ).toEqual({ host: 'web01.example.com', port: 2222 });
  });

  it('falls back to port 22', () => {
    expect(sessionEndpoint({ profile: { options: { host: ' 10.0.0.5 ' } } })).toEqual({
      host: '10.0.0.5',
      port: 22,
    });
  });

  it('is null without a host', () => {
    expect(sessionEndpoint(null)).toBeNull();
    expect(sessionEndpoint({})).toBeNull();
    expect(sessionEndpoint({ profile: { options: { host: '' } } })).toBeNull();
  });
});

describe('formatEndpoint', () => {
  it('joins host and port, bracketing IPv6', () => {
    expect(formatEndpoint({ host: '10.0.0.5', port: 22 })).toBe('10.0.0.5:22');
    expect(formatEndpoint({ host: 'fe80::1', port: 22 })).toBe('[fe80::1]:22');
    expect(formatEndpoint({ host: '[fe80::1]', port: 22 })).toBe('[fe80::1]:22');
  });
});

describe('internalIp', () => {
  it('is the server IP when it differs from the address connected to', () => {
    expect(internalIp('10.0.12.34', '3.35.10.20')).toBe('10.0.12.34');
    expect(internalIp('10.0.12.34', 'web01.example.com')).toBe('10.0.12.34');
    expect(internalIp('10.0.12.34', null)).toBe('10.0.12.34');
  });

  it('is null when it would only repeat the address, or is unknown', () => {
    expect(internalIp('10.0.12.34', '10.0.12.34')).toBeNull();
    expect(internalIp('fe80::1', '[FE80::1]')).toBeNull();
    expect(internalIp(null, '10.0.12.34')).toBeNull();
  });
});

describe('formatters', () => {
  it('formatUptime renders days/hours/minutes', () => {
    expect(formatUptime(0)).toBe('0m');
    expect(formatUptime(3661)).toBe('1h 1m');
    expect(formatUptime(123456.78)).toBe('1d 10h');
  });

  it('formatGB and formatMemPair render gigabytes with 2 decimals', () => {
    expect(formatGB(2 * 1024 ** 3)).toBe('2.00');
    expect(formatMemPair({ usedBytes: 1024 ** 3, totalBytes: 2 * 1024 ** 3 })).toBe(
      '1.00 / 2.00 GB',
    );
  });

  it('memPercent rounds used/total to a percentage', () => {
    expect(memPercent({ usedBytes: 131584000, totalBytes: 263168000 })).toBe(50);
    expect(memPercent({ usedBytes: 0, totalBytes: 0 })).toBe(0);
  });

  it('formatUptimeLong spells out days/hours/minutes in Korean', () => {
    expect(formatUptimeLong(17 * 86400 + 5 * 3600 + 12 * 60)).toBe('17일 5시간 12분');
    expect(formatUptimeLong(3661)).toBe('1시간 1분');
    expect(formatUptimeLong(59)).toBe('0분');
  });

  it('formatBootTime subtracts uptime from now in local time', () => {
    const now = new Date(2026, 11, 18, 10, 0, 0).getTime();
    expect(formatBootTime(now, 3600 + 30 * 60)).toBe('2026-12-18 08:30');
  });

  it('formatSpan renders seconds or minutes+seconds', () => {
    expect(formatSpan(90)).toBe('1분 30초');
    expect(formatSpan(45)).toBe('45초');
    expect(formatSpan(300)).toBe('5분');
  });

  it('formatSize scales precision with magnitude', () => {
    const GiB = 1024 ** 3;
    expect(formatSize(320 * 1024 ** 2)).toBe('320 MB');
    expect(formatSize(61 * GiB)).toBe('61.0 GB');
    expect(formatSize(462 * GiB)).toBe('462 GB');
    expect(formatSize(7 * 1024 * GiB)).toBe('7.0 TB');
  });

  it('historyStats returns min / rounded avg / max, or null when empty', () => {
    expect(historyStats([10, 20, 31])).toEqual({ min: 10, avg: 20, max: 31 });
    expect(historyStats([])).toBeNull();
  });

  it('loadSeverity compares load against the core count', () => {
    expect(loadSeverity(5, 8)).toBe('normal');
    expect(loadSeverity(6, 8)).toBe('warn');
    expect(loadSeverity(8, 8)).toBe('danger');
    expect(loadSeverity(99, null)).toBe('normal');
  });

  it('severityOf bands at 75 and 90', () => {
    expect(severityOf(null)).toBe('normal');
    expect(severityOf(74)).toBe('normal');
    expect(severityOf(75)).toBe('warn');
    expect(severityOf(89)).toBe('warn');
    expect(severityOf(90)).toBe('danger');
  });
});
