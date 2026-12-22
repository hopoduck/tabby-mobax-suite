// One long-lived exec channel answering "where is the shell now?" for the cwd follower. Opening a
// channel and starting a remote shell per question (runStatsCommand) made following visibly slow;
// here only the first question pays for that. russh-dependent; verified by manual QA.
//
// Deliberately does not listen to the channel's eof$/closed$: russh replays stale events to fresh
// channels (see statsExec.ts). A dead channel shows up as a failed write or a timeout instead, and
// the next request opens a new one.

import { CWD_SERVER_COMMAND, END_MARKER } from '../logic/procCwd';

const REQUEST_TIMEOUT_MS = 3000;

interface Channel {
  data$: { subscribe(next: (d: Uint8Array) => void): { unsubscribe(): void } };
  requestExec(command: string): Promise<void>;
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

interface RusshClient {
  openSessionChannel(): Promise<unknown>;
  activateChannel(newChannel: unknown): Promise<Channel>;
}

export class CwdChannel {
  private channel: Channel | null = null;
  private dataSub: { unsubscribe(): void } | null = null;
  private onData: ((d: Uint8Array) => void) | null = null;
  private closed = false;

  constructor(private sshSession: unknown) {}

  /**
   * Send one request line and return everything printed up to the end marker, or null when it
   * failed or timed out. Callers must not overlap requests.
   */
  async request(line: string): Promise<string | null> {
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const answer = await Promise.race([
        this.ask(line),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), REQUEST_TIMEOUT_MS);
        }),
      ]);
      if (answer === null) {
        this.drop(); // a late answer must not be taken for the next request's
      }
      return answer;
    } catch {
      this.drop();
      return null;
    } finally {
      clearTimeout(timer);
      this.onData = null;
    }
  }

  close(): void {
    this.closed = true;
    this.drop();
  }

  private async ask(line: string): Promise<string | null> {
    const channel = this.channel ?? (await this.open());
    if (!channel) {
      return null;
    }
    return new Promise<string>((resolve, reject) => {
      const chunks: Buffer[] = [];
      this.onData = (d) => {
        chunks.push(Buffer.from(d)); // decode once complete: a chunk may split a UTF-8 character
        const text = Buffer.concat(chunks).toString('utf8');
        if (text.includes(END_MARKER)) {
          resolve(text);
        }
      };
      channel.write(new TextEncoder().encode(`${line}\n`)).catch(reject);
    });
  }

  private opening = 0;

  private async open(): Promise<Channel | null> {
    const ssh = (this.sshSession as { ssh?: RusshClient } | null)?.ssh;
    if (this.closed || !ssh?.openSessionChannel || !ssh.activateChannel) {
      return null;
    }
    const attempt = ++this.opening;
    const channel = await ssh.activateChannel(await ssh.openSessionChannel());
    // Closed or timed out while opening → nobody owns this channel any more.
    const abandoned = () => this.closed || attempt !== this.opening;
    if (!abandoned()) {
      await channel.requestExec(CWD_SERVER_COMMAND);
    }
    if (abandoned()) {
      void channel.close().catch(() => undefined);
      return null;
    }
    this.channel = channel;
    this.dataSub = channel.data$.subscribe((d) => this.onData?.(d));
    return channel;
  }

  private drop(): void {
    this.opening++; // disown an open still in progress
    this.dataSub?.unsubscribe();
    this.dataSub = null;
    void this.channel?.close().catch(() => undefined); // EOF on stdin ends the remote loop
    this.channel = null;
  }
}
