import { describe, it, expect } from 'vitest';
import {
  parseStat,
  findShellPid,
  shellPidFromScan,
  cwdFromOutput,
  CWD_SERVER_COMMAND,
} from './procCwd';

describe('parseStat', () => {
  it('parses a normal stat line', () => {
    const line = '4242 (bash) S 100 4242 4242 34816 4242 4194304 0 0';
    expect(parseStat(line)).toEqual({ pid: 4242, comm: 'bash', ppid: 100, ttyNr: 34816 });
  });

  it('handles comm containing spaces and parentheses', () => {
    const line = '55 (weird (proc) name) S 7 55 55 0 -1 0';
    expect(parseStat(line)).toEqual({ pid: 55, comm: 'weird (proc) name', ppid: 7, ttyNr: 0 });
  });

  it('returns null when there are no parentheses', () => {
    expect(parseStat('garbage line')).toBeNull();
  });

  it('returns null when fields after comm are missing', () => {
    expect(parseStat('5 (x) S')).toBeNull();
  });
});

describe('findShellPid', () => {
  // 100 = session sshd, 102 = our sftp-server (self, no tty)
  const base = {
    100: { ppid: 1, ttyNr: 0, comm: 'sshd' },
    102: { ppid: 100, ttyNr: 0, comm: 'sftp-server' },
  };

  it('returns the single shell sharing our session sshd', () => {
    const map = { ...base, 101: { ppid: 100, ttyNr: 34816, comm: 'bash' } };
    expect(findShellPid(map, 102)).toBe(101);
  });

  it('returns null when several shells share the connection (ambiguous)', () => {
    const map = {
      ...base,
      101: { ppid: 100, ttyNr: 34816, comm: 'bash' },
      103: { ppid: 100, ttyNr: 34817, comm: 'zsh' },
    };
    expect(findShellPid(map, 102)).toBeNull();
  });

  it('returns null when no shell has a controlling tty', () => {
    expect(findShellPid(base, 102)).toBeNull();
  });

  it('returns null when the sftp self pid is unknown', () => {
    expect(findShellPid(base, 999)).toBeNull();
  });
});

describe('shellPidFromScan', () => {
  // Modelled on a Synology NAS: 19417 = session sshd, 19754 = its sftp child (no tty)
  const zsh = '19418 (zsh) S 19417 19418 19418 34816 19500 4194304 0 0';
  const sftp = '19754 (sshd) S 19417 19754 19754 0 -1 4194304 0 0';
  const self = '20001 (sh) S 19417 20001 20001 0 -1 4194304 0 0';
  const scan = (...stats: string[]) => ['@@PPID 19417', ...stats, '@@END', ''].join('\n');

  it('picks the only child with a tty', () => {
    expect(shellPidFromScan(scan(zsh, sftp, self))).toBe(19418);
  });

  it('returns null when several shells share the connection (ambiguous)', () => {
    const second = '19900 (bash) S 19417 19900 19900 34817 19900 0 0';
    expect(shellPidFromScan(scan(zsh, second, self))).toBeNull();
  });

  it('returns null when no child has a tty', () => {
    expect(shellPidFromScan(scan(sftp, self))).toBeNull();
  });

  it('ignores processes of another parent', () => {
    const other = '500 (bash) S 400 500 500 34818 500 0 0';
    expect(shellPidFromScan(scan(zsh, other))).toBe(19418);
  });

  it('returns null when the parent pid is missing', () => {
    expect(shellPidFromScan(`${zsh}\n@@END\n`)).toBeNull();
    expect(shellPidFromScan(`@@PPID \n${zsh}\n@@END\n`)).toBeNull();
  });
});

describe('cwdFromOutput', () => {
  it('returns the path, keeping spaces and Korean', () => {
    expect(cwdFromOutput('/volume3/web/내 폴더\n@@END\n')).toBe('/volume3/web/내 폴더');
  });

  it('returns null when readlink printed nothing', () => {
    expect(cwdFromOutput('@@END\n')).toBeNull();
  });
});

describe('CWD_SERVER_COMMAND', () => {
  it('contains no single quote inside the sh -c body', () => {
    expect(CWD_SERVER_COMMAND).toMatch(/^exec sh -c '[^']+'$/);
  });
});
