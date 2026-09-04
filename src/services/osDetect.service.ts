import { Injectable } from '@angular/core';
import { AppService, ConfigService } from 'tabby-core';
import { Observable, Subject, Subscription, merge } from 'rxjs';
import { debounceTime, take } from 'rxjs/operators';
import { leavesOf } from '../logic/sessionStatus';
import { osIconFor, recordOsIcon, OsIconEntry } from '../logic/osIconCache';
import { probeServerOs } from '../ssh/osProbe';

// Duck-typed shapes of the runtime bits we watch, mirroring sessionsTab's live-dot watchers: a
// terminal leaf re-emits sessionChanged$ on connect/disconnect/reconnect, and a session signals
// "now live" via its first output$ (its `open` flag flips true just before that byte arrives).
interface DetectableSession {
  open?: boolean;
  output$?: Observable<unknown>;
}
interface DetectableLeaf {
  sshSession?: unknown;
  session?: DetectableSession | null;
  sessionChanged$?: Observable<unknown>;
  profile?: { id?: string } | null;
}

/** Coalesce the burst of tab/session events a single connect produces into one scan. */
const SCAN_DEBOUNCE_MS = 200;

/**
 * Detects which distro each saved profile's server runs, once per connection, and caches the
 * result in `mobaxOsIcons.list` so the Sessions list can show that server's logo even while it is
 * offline (see logic/osIconCache.ts).
 *
 * A root service rather than part of SessionsTabComponent because that component is `*ngIf`'d out
 * whenever another inner tab is showing — connecting while the SFTP tab is open must still detect.
 * It is also deliberately independent of the status bar: a disabled status bar sends no polling
 * traffic, so the icon cannot ride along on the stats command.
 */
@Injectable({ providedIn: 'root' })
export class OsDetectService {
  private changed$ = new Subject<void>();
  private scan$ = new Subject<void>();
  private watchers = new Subscription();
  // Session instances already probed (or attempted). Keyed on the shell session object, so a
  // reconnect — which builds a fresh session — probes again and picks up a rebuilt server, while a
  // failed probe is not retried in a loop against a host whose exec channel is simply unavailable.
  private attempted = new WeakSet<object>();
  private started = false;

  constructor(
    private app: AppService,
    private config: ConfigService,
  ) {}

  /** Emits after a profile's cached slug actually changes, so the Sessions list can repaint. */
  get changes(): Observable<void> {
    return this.changed$;
  }

  /** The distro slug detected for a profile, or null if it has never been detected. */
  slugFor(profileId: string | null | undefined): string | null {
    return osIconFor(this.list, profileId);
  }

  /** Called once from SidebarBootstrap after the app is ready. Idempotent. */
  initialize(): void {
    if (this.started) {
      return;
    }
    this.started = true;
    this.scan$.pipe(debounceTime(SCAN_DEBOUNCE_MS)).subscribe(() => this.scan());
    merge(this.app.tabsChanged$, this.app.tabOpened$, this.app.activeTabChange$).subscribe(() =>
      this.scan$.next(),
    );
    this.scan();
  }

  /** Rebuild the per-leaf watchers for the current tabs and probe any newly connected SSH session. */
  private scan(): void {
    this.watchers.unsubscribe();
    this.watchers = new Subscription();
    for (const tab of this.app.tabs) {
      for (const raw of leavesOf(tab)) {
        const leaf = raw as DetectableLeaf | null;
        this.watchLeaf(leaf);
        void this.maybeProbe(leaf);
      }
    }
  }

  // Re-scan when a leaf swaps its session (connect/reconnect) and when a still-connecting session
  // emits its first byte. Both land in `watchers`, replaced wholesale on the next scan.
  private watchLeaf(leaf: DetectableLeaf | null): void {
    const bump = () => this.scan$.next();
    if (leaf?.sessionChanged$ instanceof Observable) {
      this.watchers.add(leaf.sessionChanged$.subscribe(bump));
    }
    const session = leaf?.session;
    if (session && session.open !== true && session.output$ instanceof Observable) {
      this.watchers.add(session.output$.pipe(take(1)).subscribe(bump));
    }
  }

  private async maybeProbe(leaf: DetectableLeaf | null): Promise<void> {
    const profileId = leaf?.profile?.id;
    const session = leaf?.session;
    if (!profileId || !leaf?.sshSession || !session || session.open !== true) {
      return;
    }
    if (this.attempted.has(session as object)) {
      return;
    }
    // Marked before awaiting, so the scans triggered while this probe is in flight don't pile up
    // duplicate exec channels onto the same session.
    this.attempted.add(session as object);
    const slug = await probeServerOs(leaf.sshSession);
    if (slug) {
      this.store(profileId, slug);
    }
  }

  private get list(): OsIconEntry[] {
    const raw = this.config.store.mobaxOsIcons?.list;
    return Array.isArray(raw) ? (raw as OsIconEntry[]) : [];
  }

  // Persist only on an actual change: the probe runs on every connection, and rewriting an
  // unchanged value would touch config.yaml (and repaint the list) on every tab open.
  private store(profileId: string, slug: string): void {
    const current = this.list;
    if (osIconFor(current, profileId) === slug) {
      return;
    }
    const bucket = this.config.store.mobaxOsIcons;
    if (!bucket) {
      return;
    }
    // Array-valued leaf on a ConfigProxy: assign the whole array, never mutate the parent object.
    Object.assign(bucket, { list: recordOsIcon(current, profileId, slug) });
    this.config.save();
    this.changed$.next();
  }
}
