// Pure, dependency-free stats logic: build the remote command, parse its output,
// and format values. No Angular/Tabby imports so the vitest suite stays runnable.

import { osIconSlug } from './osIcon';

/** Raw cumulative /proc/stat counters (jiffies). Percentages come from the delta of two samples. */
export interface CpuSample {
  total: number;
  idle: number;
  user: number;
  system: number;
  iowait: number;
  steal: number;
}

/** Share of CPU time between two samples, in percent of the whole. */
export interface CpuBreakdown {
  user: number;
  system: number;
  iowait: number;
  steal: number;
}

export interface MemUsage {
  usedBytes: number;
  totalBytes: number;
  availBytes: number;
  /** Buffers + Cached + SReclaimable, i.e. what `free` reports as buff/cache. */
  cacheBytes: number;
  swapTotalBytes: number;
  swapUsedBytes: number;
}

export interface DiskUsage {
  mount: string;
  usePct: number;
  device: string;
  sizeBytes: number;
  usedBytes: number;
  availBytes: number;
}

/** One row of `who`: an interactive login on the server. */
export interface LoginEntry {
  user: string;
  tty: string;
  /** Remote host/IP (the parenthesised `who` column), or null for a local login. */
  from: string | null;
  /** Login time as `who` printed it (locale-dependent, shown verbatim). */
  login: string;
}

export interface ServerStats {
  ok: boolean;
  host: string | null;
  /** The server's own address for this connection (see parseServerIp), or null if not reported. */
  serverIp: string | null;
  /** os-release PRETTY_NAME, e.g. "Ubuntu 22.04.4 LTS". */
  osName: string | null;
  kernel: string | null;
  arch: string | null;
  cores: number | null;
  cpuPct: number | null;
  cpuSample: CpuSample | null;
  cpuBreakdown: CpuBreakdown | null;
  /** 1/5/15-minute load averages. */
  load: [number, number, number] | null;
  mem: MemUsage | null;
  uptimeSec: number | null;
  user: string | null;
  sessions: number | null;
  logins: LoginEntry[];
  disks: DiskUsage[];
  /** simple-icons slug for the detected OS (see osIcon.ts), or null for fa-server fallback. */
  osId: string | null;
}

export type Severity = 'normal' | 'warn' | 'danger';

const MARKERS = [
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
] as const;
type Marker = (typeof MARKERS)[number];

/**
 * OS probe: os-release for the distro, plus a Synology hint (DSM's os-release is unreliable, so
 * flag it by the presence of its config files). Its output is what `osIconSlug()` reads.
 *
 * Exported because `ssh/osProbe.ts` runs the same probe on its own, once per connection, to fill
 * the Sessions list's per-profile OS icon regardless of whether the status bar is enabled.
 */
export const OS_PROBE_COMMAND =
  'cat /etc/os-release 2>/dev/null; { [ -f /etc/synoinfo.conf ] || [ -f /etc.defaults/VERSION ]; } && echo "ID_SYNO=1"';

/** Single shell command whose output parseStats() consumes. Linux/procfs only. */
export function buildStatsCommand(): string {
  return [
    'echo "@@HOST"; hostname',
    // printenv, not "$SSH_CONNECTION": csh aborts the whole script on an undefined variable.
    'echo "@@CONN"; printenv SSH_CONNECTION 2>/dev/null',
    `echo "@@OS"; ${OS_PROBE_COMMAND}`,
    'echo "@@UNAME"; uname -rm 2>/dev/null',
    'echo "@@NPROC"; nproc 2>/dev/null || grep -c ^processor /proc/cpuinfo',
    'echo "@@UP"; cat /proc/uptime',
    'echo "@@LOAD"; cat /proc/loadavg',
    'echo "@@CPU"; head -1 /proc/stat',
    'echo "@@MEM"; cat /proc/meminfo',
    'echo "@@WHO"; id -un',
    'echo "@@LOGIN"; who 2>/dev/null',
    'echo "@@DF"; df -P -k -x tmpfs -x devtmpfs -x overlay -x squashfs -x efivarfs',
    // Terminal sentinel: statsExec waits for this line so it never returns truncated output.
    'echo "@@END"',
  ].join('\n');
}

function splitSections(raw: string): Record<Marker, string[]> {
  const out = Object.fromEntries(MARKERS.map((m) => [m, [] as string[]])) as Record<
    Marker,
    string[]
  >;
  let current: Marker | null = null;
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (trimmed === '@@END') {
      break;
    }
    if ((MARKERS as readonly string[]).includes(trimmed)) {
      current = trimmed as Marker;
      continue;
    }
    if (current) {
      out[current].push(line);
    }
  }
  return out;
}

function firstLine(lines: string[]): string | null {
  return lines.map((l) => l.trim()).find((l) => l.length > 0) ?? null;
}

/**
 * The server's side of `SSH_CONNECTION` ("<client ip> <client port> <server ip> <server port>"):
 * the address on its own interface, i.e. the private one when the server sits behind NAT.
 */
export function parseServerIp(lines: string[]): string | null {
  const cols = (firstLine(lines) ?? '').split(/\s+/);
  if (cols.length !== 4) {
    return null;
  }
  const ip = cols[2].replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '');
  return /^\d+(\.\d+){3}$/.test(ip) || /^[\da-f.]*:[\da-f:.]+$/i.test(ip) ? ip : null;
}

/** The address an SSH session was opened to, as written in its profile. */
export interface Endpoint {
  host: string;
  port: number;
}

/** Duck-typed read of an SSHSession's profile host/port; null when there is no host. */
export function sessionEndpoint(session: unknown): Endpoint | null {
  const options = (session as { profile?: { options?: { host?: string; port?: number } } } | null)
    ?.profile?.options;
  const host = options?.host?.trim();
  return host ? { host, port: options?.port || 22 } : null;
}

export function formatEndpoint({ host, port }: Endpoint): string {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]:${port}` : `${host}:${port}`;
}

/** The server IP worth showing next to the address connected to: null when they are the same. */
export function internalIp(serverIp: string | null, connectedHost: string | null): string | null {
  const connected = connectedHost?.replace(/^\[|\]$/g, '').toLowerCase();
  return serverIp && serverIp.toLowerCase() !== connected ? serverIp : null;
}

function parseCpu(lines: string[]): CpuSample | null {
  const line = lines.find((l) => l.trim().startsWith('cpu'));
  if (!line) {
    return null;
  }
  const nums = line
    .trim()
    .split(/\s+/)
    .slice(1)
    .map(Number)
    .filter((n) => !Number.isNaN(n));
  if (nums.length < 5) {
    return null;
  }
  // Fields: user nice system idle iowait irq softirq steal guest guest_nice.
  const at = (i: number): number => nums[i] ?? 0;
  const total = nums.reduce((a, b) => a + b, 0);
  return {
    total,
    idle: at(3) + at(4), // idle + iowait
    user: at(0) + at(1),
    system: at(2) + at(5) + at(6),
    iowait: at(4),
    steal: at(7),
  };
}

function cpuPercent(prev: CpuSample | null, cur: CpuSample | null): number | null {
  if (!prev || !cur) {
    return null;
  }
  const dTotal = cur.total - prev.total;
  const dIdle = cur.idle - prev.idle;
  if (dTotal <= 0) {
    return null;
  }
  const pct = (1 - dIdle / dTotal) * 100;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

function cpuBreakdown(prev: CpuSample | null, cur: CpuSample | null): CpuBreakdown | null {
  // A sample from before the breakdown fields existed has no `user`; treat it as no baseline.
  if (!prev || !cur || prev.user == null) {
    return null;
  }
  const dTotal = cur.total - prev.total;
  if (dTotal <= 0) {
    return null;
  }
  const share = (a: number, b: number): number =>
    Math.max(0, Math.min(100, ((a - b) / dTotal) * 100));
  return {
    user: share(cur.user, prev.user),
    system: share(cur.system, prev.system),
    iowait: share(cur.iowait, prev.iowait),
    steal: share(cur.steal, prev.steal),
  };
}

function parseMem(lines: string[]): MemUsage | null {
  const get = (key: string): number | null => {
    const l = lines.find((x) => x.startsWith(key + ':'));
    if (!l) {
      return null;
    }
    const m = l.match(/(\d+)\s*kB/);
    return m ? Number(m[1]) * 1024 : null;
  };
  const totalBytes = get('MemTotal');
  const availBytes = get('MemAvailable');
  if (totalBytes == null || availBytes == null) {
    return null;
  }
  const swapTotalBytes = get('SwapTotal') ?? 0;
  const swapFree = get('SwapFree') ?? swapTotalBytes;
  return {
    usedBytes: Math.max(0, totalBytes - availBytes),
    totalBytes,
    availBytes,
    cacheBytes: (get('Buffers') ?? 0) + (get('Cached') ?? 0) + (get('SReclaimable') ?? 0),
    swapTotalBytes,
    swapUsedBytes: Math.max(0, swapTotalBytes - swapFree),
  };
}

function parseUptime(lines: string[]): number | null {
  const first = firstLine(lines);
  if (!first) {
    return null;
  }
  const sec = parseFloat(first.split(/\s+/)[0]);
  return Number.isFinite(sec) ? sec : null;
}

function parseLoad(lines: string[]): [number, number, number] | null {
  const first = firstLine(lines);
  if (!first) {
    return null;
  }
  const nums = first.split(/\s+/).slice(0, 3).map(Number);
  if (nums.length < 3 || nums.some((n) => !Number.isFinite(n))) {
    return null;
  }
  return [nums[0], nums[1], nums[2]];
}

function parseCores(lines: string[]): number | null {
  const n = Number(firstLine(lines));
  return Number.isInteger(n) && n > 0 ? n : null;
}

function parseUname(lines: string[]): { kernel: string | null; arch: string | null } {
  const parts = (firstLine(lines) ?? '').split(/\s+/).filter(Boolean);
  return { kernel: parts[0] ?? null, arch: parts[1] ?? null };
}

/** os-release PRETTY_NAME (quotes optional), or null. */
export function parseOsName(lines: string[]): string | null {
  for (const raw of lines) {
    const m = raw.trim().match(/^PRETTY_NAME=(.*)$/);
    if (m) {
      const value = m[1].trim().replace(/^["']|["']$/g, '');
      return value || null;
    }
  }
  return null;
}

/**
 * Parse `who` output. GNU: `user  pts/0  2026-12-18 09:12 (10.0.12.34)`; the login time is
 * whatever sits between the tty and the parenthesised host (its format follows the server's
 * locale, so it is kept verbatim). A busybox-style header row is skipped.
 */
export function parseLogins(lines: string[]): LoginEntry[] {
  const out: LoginEntry[] = [];
  for (const line of lines) {
    const t = line.trim();
    if (!t || /^USER\s+TTY\b/i.test(t)) {
      continue;
    }
    const hostMatch = t.match(/\(([^()]*)\)\s*$/);
    const head = hostMatch ? t.slice(0, hostMatch.index).trim() : t;
    const cols = head.split(/\s+/);
    if (cols.length < 2) {
      continue;
    }
    out.push({
      user: cols[0],
      tty: cols[1],
      from: hostMatch && hostMatch[1] ? hostMatch[1] : null,
      login: cols.slice(2).join(' '),
    });
  }
  return out;
}

function parseDf(lines: string[]): DiskUsage[] {
  const out: DiskUsage[] = [];
  // Same physical device shown under multiple mountpoints (e.g. Synology Btrfs exposes a
  // snapshot view of /volumeN at /volumeN/.../#snapshot, an exact df duplicate) is reported
  // once — keep the first row, drop later rows for an already-seen device.
  const seenDev = new Set<string>();
  for (const line of lines) {
    const t = line.trim();
    if (!t || t.startsWith('Filesystem')) {
      continue;
    }
    const cols = t.split(/\s+/);
    if (cols.length < 6) {
      continue;
    }
    const usePct = Number(cols[4].replace('%', ''));
    const mount = cols.slice(5).join(' ');
    if (!Number.isFinite(usePct)) {
      continue;
    }
    if (isPseudoMount(mount)) {
      continue;
    }
    const device = cols[0];
    if (seenDev.has(device)) {
      continue;
    }
    seenDev.add(device);
    const kb = (s: string): number => {
      const n = Number(s);
      return Number.isFinite(n) ? n * 1024 : 0;
    };
    out.push({
      mount,
      usePct,
      device,
      sizeBytes: kb(cols[1]),
      usedBytes: kb(cols[2]),
      availBytes: kb(cols[3]),
    });
  }
  return out;
}

// Pseudo/virtual mounts (efivarfs, sysfs, /dev/shm, /run/...) carry no meaningful disk usage,
// so drop them like MobaXterm does. Real partitions mount at /, /boot, /boot/efi, /data, etc.
function isPseudoMount(mount: string): boolean {
  return /^\/(sys|proc|dev|run)(\/|$)/.test(mount);
}

export function emptyStats(): ServerStats {
  return {
    ok: false,
    host: null,
    serverIp: null,
    osName: null,
    kernel: null,
    arch: null,
    cores: null,
    cpuPct: null,
    cpuSample: null,
    cpuBreakdown: null,
    load: null,
    mem: null,
    uptimeSec: null,
    user: null,
    sessions: null,
    logins: [],
    disks: [],
    osId: null,
  };
}

export function parseStats(raw: string, prevCpu: CpuSample | null): ServerStats {
  const hasMarker = (MARKERS as readonly string[]).some((m) => raw.includes(m));
  if (!hasMarker) {
    return emptyStats();
  }
  const s = splitSections(raw);
  const cpuSample = parseCpu(s['@@CPU']);
  const { kernel, arch } = parseUname(s['@@UNAME']);
  const hasLoginSection = raw.includes('@@LOGIN');
  const logins = parseLogins(s['@@LOGIN']);
  return {
    ok: true,
    host: firstLine(s['@@HOST']),
    serverIp: parseServerIp(s['@@CONN']),
    osName: parseOsName(s['@@OS']),
    kernel,
    arch,
    cores: parseCores(s['@@NPROC']),
    cpuSample,
    cpuPct: cpuPercent(prevCpu, cpuSample),
    cpuBreakdown: cpuBreakdown(prevCpu, cpuSample),
    load: parseLoad(s['@@LOAD']),
    mem: parseMem(s['@@MEM']),
    uptimeSec: parseUptime(s['@@UP']),
    user: firstLine(s['@@WHO']),
    sessions: hasLoginSection ? logins.length : null,
    logins,
    disks: parseDf(s['@@DF']),
    osId: osIconSlug(s['@@OS'].join('\n')),
  };
}

export function formatUptime(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d >= 1) {
    return `${d}d ${h}h`;
  }
  if (h >= 1) {
    return `${h}h ${m}m`;
  }
  return `${m}m`;
}

/** Long-form uptime for the hover detail, e.g. "17일 5시간 12분". */
export function formatUptimeLong(sec: number): string {
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d >= 1) {
    return `${d}일 ${h}시간 ${m}분`;
  }
  if (h >= 1) {
    return `${h}시간 ${m}분`;
  }
  return `${m}분`;
}

/** Boot instant (now − uptime) as local `YYYY-MM-DD HH:mm`. */
export function formatBootTime(nowMs: number, uptimeSec: number): string {
  const t = new Date(nowMs - uptimeSec * 1000);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(
    t.getMinutes(),
  )}`;
}

/** A duration in seconds as "90초" / "2분 30초" / "5분" (chart time-window label). */
export function formatSpan(sec: number): string {
  const s = Math.round(sec);
  if (s < 60) {
    return `${s}초`;
  }
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m}분 ${r}초` : `${m}분`;
}

export function formatGB(bytes: number): string {
  return (bytes / 1024 ** 3).toFixed(2);
}

/** Human size with precision that shrinks as the number grows: "320 MB", "61.0 GB", "462 GB", "7.0 TB". */
export function formatSize(bytes: number): string {
  const GiB = 1024 ** 3;
  const TiB = 1024 ** 4;
  if (bytes >= TiB) {
    return `${(bytes / TiB).toFixed(1)} TB`;
  }
  if (bytes >= 100 * GiB) {
    return `${Math.round(bytes / GiB)} GB`;
  }
  if (bytes >= GiB) {
    return `${(bytes / GiB).toFixed(1)} GB`;
  }
  return `${Math.round(bytes / 1024 ** 2)} MB`;
}

type MemTotals = Pick<MemUsage, 'usedBytes' | 'totalBytes'>;

export function formatMemPair(mem: MemTotals): string {
  return `${formatGB(mem.usedBytes)} / ${formatGB(mem.totalBytes)} GB`;
}

export function memPercent(mem: MemTotals): number {
  if (mem.totalBytes <= 0) {
    return 0;
  }
  return Math.round((mem.usedBytes / mem.totalBytes) * 100);
}

/** Min / rounded average / max of a CPU% history, or null when empty. */
export function historyStats(values: number[]): { min: number; avg: number; max: number } | null {
  if (values.length === 0) {
    return null;
  }
  return {
    min: Math.min(...values),
    avg: Math.round(values.reduce((a, b) => a + b, 0) / values.length),
    max: Math.max(...values),
  };
}

export function severityOf(pct: number | null): Severity {
  if (pct == null) {
    return 'normal';
  }
  if (pct >= 90) {
    return 'danger';
  }
  if (pct >= 75) {
    return 'warn';
  }
  return 'normal';
}

/** Load-average severity relative to the core count: ≥ cores is danger, ≥ 75% of cores is warn. */
export function loadSeverity(load: number, cores: number | null): Severity {
  if (!cores) {
    return 'normal';
  }
  return severityOf((load / cores) * 100);
}
