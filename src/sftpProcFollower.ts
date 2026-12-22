import { Observable, Subject, timer } from 'rxjs';
import { debounceTime, takeUntil } from 'rxjs/operators';
import {
  parseStat,
  findShellPid,
  ProcEntry,
  SCAN_REQUEST,
  shellPidFromScan,
  cwdFromOutput,
} from './logic/procCwd';
import {
  PROC_FOLLOW_DEBOUNCE_MS,
  PROC_FOLLOW_SAFETY_POLL_MS,
  OSC_DEFER_WINDOW_MS,
  EXEC_FOLLOW_MIN_INTERVAL_MS,
  EXEC_FOLLOW_SCAN_INTERVAL_MS,
} from './config';

const O_RDONLY = 0;
const DEBUG = false; // flip to true to trace resolution in devtools during QA

export interface SftpFileHandleLike {
  read(): Promise<Uint8Array>;
  close(): Promise<void>;
}

export interface SftpLike {
  readlink(p: string): Promise<string>;
  open(p: string, mode: number): Promise<SftpFileHandleLike>;
}

export interface ShellLike {
  output$: Observable<string>;
}

export interface FollowerDeps {
  /** The active SFTP panel's session, or null until it has opened. */
  getSftp: () => SftpLike | null;
  /** The bound shell session (exposes terminal output). */
  shell: ShellLike;
  /** Called with an absolute path when the shell's cwd changes. */
  onCwd: (path: string) => void;
  /** Whether follow is currently paused (pinned). */
  isPinned: () => boolean;
  /** Milliseconds since the last OSC cwd report (large if never). */
  oscFreshMs: () => number;
  /** Exec-channel fallback on the same connection; opened on first request, closed by stop(). */
  cwdChannel: { request(line: string): Promise<string | null>; close(): void };
}

/**
 * MobaXterm-style cwd follower: resolves the remote shell's pid once (via
 * /proc, anchored on the sftp-server's own /proc/self), then re-reads
 * /proc/<pid>/cwd on terminal output (debounced) plus a slow safety timer.
 * When /proc cannot be used over SFTP (Synology: no `children` file, shared
 * folders only), it switches for good to a long-lived exec channel.
 * That is asked on terminal output only, never on the safety timer, and rate-limited.
 * Defers to OSC whenever OSC has reported recently. All decisions live in
 * src/logic/procCwd.ts; this class only does I/O and timing.
 */
export class SftpProcFollower {
  private destroyed$ = new Subject<void>();
  private shellPid: number | null = null;
  private lastCwd: string | null = null;
  private useExec = false; // /proc unusable over SFTP on this remote
  private ticking = false;
  private stopped = false;
  private lastExecAt = 0;
  private execTimer: ReturnType<typeof setTimeout> | null = null;
  private missedTick = false; // output arrived while an exec read was in flight

  constructor(private deps: FollowerDeps) {}

  start(): void {
    this.deps.shell.output$
      .pipe(debounceTime(PROC_FOLLOW_DEBOUNCE_MS), takeUntil(this.destroyed$))
      .subscribe(() => void this.tick());
    timer(PROC_FOLLOW_SAFETY_POLL_MS, PROC_FOLLOW_SAFETY_POLL_MS)
      .pipe(takeUntil(this.destroyed$))
      .subscribe(() => {
        if (!this.useExec) {
          void this.tick();
        }
      });
    void this.tick(); // don't leave a fresh binding waiting for output or the safety poll
  }

  stop(): void {
    this.stopped = true;
    this.deps.cwdChannel.close();
    if (this.execTimer) {
      clearTimeout(this.execTimer);
      this.execTimer = null;
    }
    this.destroyed$.next();
    this.destroyed$.complete();
    this.shellPid = null;
    this.lastCwd = null;
  }

  /** Force an immediate re-read (e.g. when the user re-enables follow). */
  syncNow(): void {
    this.lastCwd = null; // the list may have been browsed elsewhere while pinned
    void this.tick();
  }

  private debug(msg: string): void {
    if (DEBUG) {
      console.log(`[mobax/procFollow] ${msg}`);
    }
  }

  private async readFile(sftp: SftpLike, path: string): Promise<string | null> {
    let handle: SftpFileHandleLike | null = null;
    try {
      handle = await sftp.open(path, O_RDONLY);
      const chunk = await handle.read(); // procfs stat/children fit in one read
      if (!chunk || chunk.length === 0) {
        return null;
      }
      return new TextDecoder().decode(chunk);
    } catch {
      return null;
    } finally {
      if (handle) {
        try {
          await handle.close();
        } catch {
          /* ignore */
        }
      }
    }
  }

  private async resolveShellPid(sftp: SftpLike): Promise<void> {
    const selfTarget = await sftp.readlink('/proc/self').catch(() => null);
    if (selfTarget === null) {
      this.useExec = true;
      this.debug('no /proc/self over SFTP → exec');
      return;
    }
    const sftpSelfPid = Number(selfTarget.trim().split('/').pop());
    if (!Number.isInteger(sftpSelfPid)) {
      this.useExec = true;
      return;
    }
    const selfStat = await this.readFile(sftp, `/proc/${sftpSelfPid}/stat`);
    const selfInfo = selfStat ? parseStat(selfStat) : null;
    if (!selfInfo) {
      this.useExec = true;
      this.debug('cannot read own /proc stat over SFTP → exec');
      return;
    }
    const sessionSshd = selfInfo.ppid;
    const childrenRaw = await this.readFile(
      sftp,
      `/proc/${sessionSshd}/task/${sessionSshd}/children`,
    );
    if (childrenRaw === null) {
      this.useExec = true; // no children file (CONFIG_PROC_CHILDREN off)
      this.debug('no children file → exec');
      return;
    }
    const childPids = childrenRaw
      .trim()
      .split(/\s+/)
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0);
    const procMap: Record<number, ProcEntry> = {
      [sftpSelfPid]: { ppid: selfInfo.ppid, ttyNr: selfInfo.ttyNr, comm: selfInfo.comm },
    };
    for (const pid of childPids) {
      const stat = await this.readFile(sftp, `/proc/${pid}/stat`);
      const info = stat ? parseStat(stat) : null;
      if (info) {
        procMap[pid] = { ppid: info.ppid, ttyNr: info.ttyNr, comm: info.comm };
      }
      this.debug(`  child ${pid} stat=${stat ?? 'null'}`);
    }
    this.shellPid = findShellPid(procMap, sftpSelfPid);
    this.debug(
      `self=${sftpSelfPid} sshd=${sessionSshd} children=[${childPids.join(',')}] → shellPid=${this.shellPid}`,
    );
  }

  private async tick(): Promise<void> {
    if (this.stopped) {
      return;
    }
    if (this.ticking) {
      this.missedTick = true;
      return;
    }
    if (this.deps.isPinned()) {
      return;
    }
    if (this.deps.oscFreshMs() < OSC_DEFER_WINDOW_MS) {
      return; // OSC already handled this update
    }
    if (this.useExec && this.deferExec()) {
      return;
    }
    const sftp = this.deps.getSftp();
    if (!sftp) {
      return; // panel SFTP not open yet
    }
    this.ticking = true;
    this.missedTick = false;
    try {
      let target = this.useExec ? null : await this.readCwdOverSftp(sftp);
      if (this.useExec && !this.stopped) {
        target = await this.readCwdOverExec(); // also right after SFTP turned out unusable
      }
      // Stopped or pinned while the read was in flight → the result is no longer wanted.
      if (!target || target === this.lastCwd || this.stopped || this.deps.isPinned()) {
        return;
      }
      this.lastCwd = target;
      this.deps.onCwd(target);
    } finally {
      this.ticking = false;
      if (this.useExec && this.missedTick) {
        void this.tick(); // no safety poll in exec mode, so catch up on the missed output
      }
    }
  }

  private async readCwdOverSftp(sftp: SftpLike): Promise<string | null> {
    if (this.shellPid === null) {
      await this.resolveShellPid(sftp);
      if (this.shellPid === null) {
        return null; // unresolved/ambiguous → safe fallback
      }
    }
    try {
      return await sftp.readlink(`/proc/${this.shellPid}/cwd`);
    } catch {
      this.shellPid = null; // shell died / pid reused → re-resolve next tick
      return null;
    }
  }

  private async readCwdOverExec(): Promise<string | null> {
    try {
      if (this.shellPid === null) {
        const scan = await this.deps.cwdChannel.request(SCAN_REQUEST);
        this.shellPid = scan === null ? null : shellPidFromScan(scan);
        this.debug(`exec scan → shellPid=${this.shellPid}\n${scan}`);
        if (this.shellPid === null || this.stopped) {
          return null; // failed/ambiguous → safe fallback
        }
      }
      const output = await this.deps.cwdChannel.request(String(this.shellPid));
      if (output === null) {
        return null; // channel error or timeout: keep the pid, retry on the next output
      }
      const cwd = cwdFromOutput(output);
      if (cwd === null) {
        this.shellPid = null; // shell died → re-resolve next tick
      }
      return cwd;
    } finally {
      this.lastExecAt = Date.now();
    }
  }

  /** True when the exec read must wait; schedules it for when the minimum gap has passed. */
  private deferExec(): boolean {
    if (this.execTimer) {
      return true;
    }
    const gap = this.shellPid === null ? EXEC_FOLLOW_SCAN_INTERVAL_MS : EXEC_FOLLOW_MIN_INTERVAL_MS;
    const wait = this.lastExecAt + gap - Date.now();
    if (wait <= 0) {
      return false;
    }
    this.execTimer = setTimeout(() => {
      this.execTimer = null;
      void this.tick();
    }, wait);
    return true;
  }
}
