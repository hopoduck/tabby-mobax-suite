export interface StatInfo {
  pid: number;
  comm: string;
  ppid: number;
  ttyNr: number;
}

/**
 * Parse one `/proc/<pid>/stat` line. `comm` is parenthesised and may contain
 * spaces/parentheses, so fields are read after the LAST ')'. Returns null on
 * malformed input.
 */
export function parseStat(content: string): StatInfo | null {
  const open = content.indexOf('(');
  const close = content.lastIndexOf(')');
  if (open < 0 || close < 0 || close < open) {
    return null;
  }
  const pid = Number(content.slice(0, open).trim());
  if (!Number.isInteger(pid)) {
    return null;
  }
  const comm = content.slice(open + 1, close);
  const rest = content
    .slice(close + 1)
    .trim()
    .split(/\s+/);
  // rest[0]=state, rest[1]=ppid, rest[2]=pgrp, rest[3]=session, rest[4]=tty_nr
  if (rest.length < 5) {
    return null;
  }
  const ppid = Number(rest[1]);
  const ttyNr = Number(rest[4]);
  if (!Number.isInteger(ppid) || !Number.isInteger(ttyNr)) {
    return null;
  }
  return { pid, comm, ppid, ttyNr };
}

export interface ProcEntry {
  ppid: number;
  ttyNr: number;
  comm: string;
}

/**
 * Given all readable /proc entries and our own sftp-server pid, return the pid
 * of the single interactive shell on this connection (a child of the same
 * session sshd that owns a controlling tty). Returns null if there is not
 * exactly one such shell (safe fallback for the multiplexed multi-pane case).
 */
export function findShellPid(
  procMap: Record<number, ProcEntry>,
  sftpSelfPid: number,
): number | null {
  const self = procMap[sftpSelfPid];
  if (!self) {
    return null;
  }
  const sessionSshd = self.ppid;
  const shells: number[] = [];
  for (const [pidStr, entry] of Object.entries(procMap)) {
    const pid = Number(pidStr);
    if (pid === sftpSelfPid) {
      continue;
    }
    if (entry.ppid === sessionSshd && entry.ttyNr !== 0) {
      shells.push(pid);
    }
  }
  return shells.length === 1 ? shells[0] : null;
}

// --- exec-channel variant ---
//
// Synology's kernel has no /proc/<pid>/task/<tid>/children, and its SFTP subsystem shows shared
// folders only, so the SFTP-based lookup above cannot work there. A command on the same connection
// can: sshd forks it next to the interactive shell, so both have the same parent.

const PPID_MARKER = '@@PPID';
/** Printed after every answer. */
export const END_MARKER = '@@END';

/** Request line: list our session sshd's children. Any other request is a pid to read the cwd of. */
export const SCAN_REQUEST = 'scan';

/**
 * A small server loop kept running on one exec channel, so a question costs one round trip instead
 * of a new channel plus a new remote shell. It sleeps in `read` and ends when the channel closes.
 *
 * `exec sh -c` pins the syntax to POSIX whatever the login shell is (fish has no $PPID) and
 * replaces that login shell, keeping sshd as the direct parent. No single quotes in the body.
 */
export const CWD_SERVER_COMMAND =
  `exec sh -c 'while read -r q; do case "$q" in ` +
  `${SCAN_REQUEST}) echo "${PPID_MARKER} $PPID"; ` +
  `cat /proc/[0-9]*/stat 2>/dev/null | grep "[)] [A-Za-z] $PPID ";; ` +
  `*) readlink "/proc/$q/cwd";; esac; echo "${END_MARKER}"; done'`;

/**
 * Pick the interactive shell out of a SCAN_REQUEST answer: the only child of our sshd with a
 * controlling tty. Returns null when there is none or several (same safe fallback as findShellPid).
 */
export function shellPidFromScan(output: string): number | null {
  const lines = output.split(/\r?\n/);
  const header = lines.find((l) => l.startsWith(`${PPID_MARKER} `));
  const sessionSshd = Number(header?.slice(PPID_MARKER.length));
  if (!Number.isInteger(sessionSshd) || sessionSshd <= 0) {
    return null;
  }
  const shells = lines
    .map(parseStat)
    .filter((info) => info && info.ppid === sessionSshd && info.ttyNr !== 0);
  return shells.length === 1 ? shells[0].pid : null;
}

/** Extract the path from a cwd answer, or null when it printed none. */
export function cwdFromOutput(output: string): string | null {
  const path = output.split(END_MARKER)[0].replace(/\r?\n$/, '');
  return path.startsWith('/') ? path : null;
}
