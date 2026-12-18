import {
  Component,
  OnInit,
  OnDestroy,
  AfterViewInit,
  ChangeDetectorRef,
  ViewChild,
  ElementRef,
} from '@angular/core';
import { Observable, Subject, Subscription, interval } from 'rxjs';
import { takeUntil } from 'rxjs/operators';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { AppService, ConfigService } from 'tabby-core';
import { focusedLeaf, resolveSSHBinding, tmuxTopmostTab, SSHLeafLike } from '../logic/activeSession';
import {
  buildStatsCommand,
  parseStats,
  emptyStats,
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
  sessionEndpoint,
  formatEndpoint,
  internalIp,
  Endpoint,
  ServerStats,
  CpuSample,
  DiskUsage,
  Severity,
} from '../logic/serverStats';
import { runStatsCommand } from '../ssh/statsExec';
import { OS_ICONS } from '../logic/osIcons';
import { sparkPoints, smoothPath, areaPath, Point } from '../logic/sparkline';

interface SessionState {
  prevCpu: CpuSample | null;
  cpuHistory: number[];
  last: ServerStats | null;
}

interface WillDestroySession {
  willDestroy$?: Observable<void>;
}

const HISTORY_MAX = 30;
const SPARK_W = 56;
const SPARK_H = 18;
const SPARK_PAD = 2;
// The CPU hover popover's larger chart (same geometry as the bar's sparkline, just bigger).
const POP_SPARK_W = 260;
const POP_SPARK_H = 48;
const POP_SPARK_PAD = 3;

// Hover timing: a short delay before the first popover so sweeping the mouse across the bar does
// not flash it, an instant switch once one is open, and a grace period on leave so the pointer can
// cross the gap into the popover (or briefly overshoot a cell) without closing it.
const HOVER_SHOW_MS = 90;
const HOVER_HIDE_MS = 180;
// Keep the popover this far from the window edges and above the hovered cell.
const POP_EDGE_MARGIN = 8;
const POP_GAP = 9;

/** Which popover to show: one per bar cell; `disk:<mount>` is a single mount, `disks` all of them. */
type PopKey = 'host' | 'cpu' | 'mem' | 'up' | 'user' | 'disks' | `disk:${string}`;

@Component({
  selector: 'server-stats-bar',
  template: `
    <div
      class="ssb"
      #ssbEl
      [class.fade-left]="fadeLeft"
      [class.fade-right]="fadeRight"
      (scroll)="onBarScroll()"
      (mouseleave)="scheduleHide()"
      *ngIf="hasSSH"
    >
      <ng-container *ngIf="stats?.ok; else unavailable">
        <span
          class="ssb-cell ssb-host"
          data-pop="host"
          [class.hot]="hoverKey === 'host'"
          (mouseenter)="hover('host')"
          *ngIf="stats?.host"
        >
          <span
            class="ssb-os-wrap"
            *ngIf="osIconHtml() as iconHtml; else serverIcon"
            [innerHTML]="iconHtml"
            aria-hidden="true"
          ></span>
          <ng-template #serverIcon><i class="fas fa-server"></i></ng-template>
          {{ stats?.host }}
          <span class="ssb-addr" *ngIf="barAddress() as addr">{{ addr }}</span>
        </span>
        <span class="ssb-sep"></span>
        <span
          class="ssb-cell"
          data-pop="cpu"
          [class.hot]="hoverKey === 'cpu'"
          (mouseenter)="hover('cpu')"
          [class.warn]="cpuClass() === 'warn'"
          [class.danger]="cpuClass() === 'danger'"
        >
          <i class="fas fa-microchip"></i>
          CPU {{ stats?.cpuPct == null ? '–' : stats?.cpuPct + '%' }}
          <svg class="ssb-spark" viewBox="0 0 56 18" *ngIf="cpuHistory.length >= 1">
            <defs>
              <linearGradient id="mobaxCpuSpark" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stop-color="currentColor" stop-opacity="0.42" />
                <stop offset="100%" stop-color="currentColor" stop-opacity="0" />
              </linearGradient>
            </defs>
            <path [attr.d]="sparkArea()" fill="url(#mobaxCpuSpark)" />
            <path
              [attr.d]="sparkLine()"
              fill="none"
              stroke="currentColor"
              stroke-width="1.3"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <circle [attr.cx]="sparkDotX()" [attr.cy]="sparkDotY()" r="1.6" fill="currentColor" />
          </svg>
        </span>
        <span class="ssb-sep"></span>
        <span
          class="ssb-cell"
          data-pop="mem"
          [class.hot]="hoverKey === 'mem'"
          (mouseenter)="hover('mem')"
          [class.warn]="memClass() === 'warn'"
          [class.danger]="memClass() === 'danger'"
        >
          <i class="fas fa-memory"></i> MEM {{ mem() }}
        </span>
        <span class="ssb-sep"></span>
        <span
          class="ssb-cell"
          data-pop="up"
          [class.hot]="hoverKey === 'up'"
          (mouseenter)="hover('up')"
          ><i class="fas fa-clock"></i> {{ uptime() }}</span
        >
        <span class="ssb-sep"></span>
        <span
          class="ssb-cell"
          data-pop="user"
          [class.hot]="hoverKey === 'user'"
          (mouseenter)="hover('user')"
          *ngIf="stats?.user"
        >
          <i class="fas fa-user"></i> {{ stats?.user
          }}<ng-container *ngIf="stats?.sessions"> (x{{ stats?.sessions }})</ng-container>
        </span>
        <span class="ssb-sep"></span>
        <span
          class="ssb-cell ssb-disk-icon"
          data-pop="disks"
          [class.hot]="hoverKey === 'disks'"
          (mouseenter)="hover('disks')"
          *ngIf="stats?.disks?.length"
        >
          <i class="fas fa-hdd"></i>
        </span>
        <span
          class="ssb-cell ssb-disk"
          *ngFor="let d of stats?.disks; trackBy: trackDisk"
          [attr.data-pop]="'disk:' + d.mount"
          [class.hot]="hoverKey === 'disk:' + d.mount"
          (mouseenter)="hover('disk:' + d.mount)"
          [class.warn]="diskClass(d.usePct) === 'warn'"
          [class.danger]="diskClass(d.usePct) === 'danger'"
        >
          {{ d.mount }} {{ d.usePct }}%
        </span>
      </ng-container>
      <ng-template #unavailable>
        <span class="ssb-cell ssb-muted">stats unavailable</span>
      </ng-template>
    </div>

    <!-- Hover detail popover. This layer is moved to <body> in ngAfterViewInit: the bar scrolls
         horizontally and carries a CSS mask, both of which would clip anything rendered inside it. -->
    <div class="ssb-pop-layer" #popLayer>
      <div
        class="ssb-pop"
        *ngIf="hoverKey && stats?.ok"
        (mouseenter)="cancelHide()"
        (mouseleave)="scheduleHide()"
      >
        <ng-template #noData><div class="pop-muted">정보를 가져오지 못했습니다</div></ng-template>
        <ng-container [ngSwitch]="popKind()">
          <ng-container *ngSwitchCase="'host'">
            <h4>호스트</h4>
            <div class="kv">
              <div class="k">이름</div>
              <div class="v">{{ stats.host }}</div>
              <ng-container *ngIf="connectedAddress() as addr">
                <div class="k">접속 주소</div>
                <div class="v">{{ addr }}</div>
              </ng-container>
              <ng-container *ngIf="serverInternalIp() as ip">
                <div class="k">내부 IP</div>
                <div class="v">{{ ip }}</div>
              </ng-container>
              <ng-container *ngIf="stats.osName">
                <div class="k">OS</div>
                <div class="v">{{ stats.osName }}</div>
              </ng-container>
              <ng-container *ngIf="stats.kernel">
                <div class="k">커널</div>
                <div class="v">{{ stats.kernel }}</div>
              </ng-container>
              <ng-container *ngIf="stats.arch">
                <div class="k">아키텍처</div>
                <div class="v">{{ stats.arch }}</div>
              </ng-container>
              <ng-container *ngIf="stats.cores">
                <div class="k">코어</div>
                <div class="v">{{ stats.cores }}개</div>
              </ng-container>
            </div>
          </ng-container>

          <ng-container *ngSwitchCase="'cpu'">
            <h4>
              CPU ·
              <span [class.warn]="cpuClass() === 'warn'" [class.danger]="cpuClass() === 'danger'">{{
                stats.cpuPct == null ? '–' : stats.cpuPct + '%'
              }}</span>
            </h4>
            <ng-container *ngIf="cpuHistory.length >= 1">
              <svg
                class="pop-chart"
                [class.warn]="cpuClass() === 'warn'"
                [class.danger]="cpuClass() === 'danger'"
                viewBox="0 0 260 48"
                preserveAspectRatio="none"
              >
                <defs>
                  <linearGradient id="mobaxCpuSparkPop" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stop-color="currentColor" stop-opacity="0.42" />
                    <stop offset="100%" stop-color="currentColor" stop-opacity="0" />
                  </linearGradient>
                </defs>
                <path [attr.d]="popSpark().area" fill="url(#mobaxCpuSparkPop)" />
                <path
                  [attr.d]="popSpark().line"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.5"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  vector-effect="non-scaling-stroke"
                />
              </svg>
              <div class="pop-axis">
                <span>{{ historySpan() }} 전</span>
                <span *ngIf="cpuHistoryStats() as h"
                  >최소 {{ h.min }} · 평균 {{ h.avg }} · 최대 {{ h.max }}%</span
                >
                <span>지금</span>
              </div>
            </ng-container>
            <div class="kv">
              <ng-container *ngIf="stats.cpuBreakdown as b">
                <div class="k">user</div>
                <div class="v">{{ pct1(b.user) }}</div>
                <div class="k">system</div>
                <div class="v">{{ pct1(b.system) }}</div>
                <div class="k">iowait</div>
                <div class="v">{{ pct1(b.iowait) }}</div>
                <div class="k">steal</div>
                <div class="v">{{ pct1(b.steal) }}</div>
                <div class="kv-sep" *ngIf="stats.load || stats.cores"></div>
              </ng-container>
              <ng-container *ngIf="stats.load as l">
                <div class="k">load 1·5·15분</div>
                <div
                  class="v"
                  [class.warn]="loadClass(l[0]) === 'warn'"
                  [class.danger]="loadClass(l[0]) === 'danger'"
                >
                  {{ loadText(l) }}
                </div>
              </ng-container>
              <ng-container *ngIf="stats.cores">
                <div class="k">코어</div>
                <div class="v">{{ stats.cores }}개</div>
              </ng-container>
            </div>
          </ng-container>

          <ng-container *ngSwitchCase="'mem'">
            <ng-container *ngIf="stats.mem as m; else noData">
              <h4>
                메모리 ·
                <span [class.warn]="memClass() === 'warn'" [class.danger]="memClass() === 'danger'"
                  >{{ memPct() }}%</span
                >
              </h4>
              <div class="thin">
                <div
                  class="seg"
                  [class.warn]="memClass() === 'warn'"
                  [class.danger]="memClass() === 'danger'"
                  [style.width.%]="memUsedPct()"
                ></div>
                <div class="seg cache" [style.width.%]="memCachePct()"></div>
              </div>
              <div class="kv">
                <div class="k">사용</div>
                <div class="v">{{ gb(m.usedBytes) }} GB</div>
                <div class="k">buffers/cache</div>
                <div class="v">{{ gb(m.cacheBytes) }} GB</div>
                <div class="k">사용 가능</div>
                <div class="v">{{ gb(m.availBytes) }} GB</div>
                <div class="k">전체</div>
                <div class="v">{{ gb(m.totalBytes) }} GB</div>
                <div class="kv-sep"></div>
                <div class="k">swap</div>
                <div class="v">
                  {{
                    m.swapTotalBytes > 0
                      ? gb(m.swapUsedBytes) + ' / ' + gb(m.swapTotalBytes) + ' GB'
                      : '없음'
                  }}
                </div>
              </div>
            </ng-container>
          </ng-container>

          <ng-container *ngSwitchCase="'up'">
            <h4>가동 시간</h4>
            <div class="kv" *ngIf="stats.uptimeSec != null; else noData">
              <div class="k">가동</div>
              <div class="v">{{ uptimeLong() }}</div>
              <div class="k">부팅 시각</div>
              <div class="v">{{ bootTime() }}</div>
            </div>
          </ng-container>

          <ng-container *ngSwitchCase="'user'">
            <h4>
              접속자<ng-container *ngIf="stats.logins.length">
                · {{ stats.logins.length }}세션</ng-container
              >
            </h4>
            <table class="logins" *ngIf="stats.logins.length; else noLogins">
              <tr *ngFor="let l of stats.logins">
                <td>{{ l.user }}</td>
                <td class="pop-muted">{{ l.tty }}</td>
                <td>{{ l.from || '로컬' }}</td>
                <td class="pop-muted">{{ l.login }}</td>
              </tr>
            </table>
            <ng-template #noLogins>
              <div class="pop-muted">로그인 세션 정보가 없습니다</div>
            </ng-template>
          </ng-container>

          <ng-container *ngSwitchCase="'disks'">
            <h4>디스크</h4>
            <div class="disk-row" *ngFor="let d of stats.disks; trackBy: trackDisk">
              <div class="kv">
                <div class="k mount">{{ d.mount }}</div>
                <div
                  class="v"
                  [class.warn]="diskClass(d.usePct) === 'warn'"
                  [class.danger]="diskClass(d.usePct) === 'danger'"
                >
                  {{ size(d.usedBytes) }} / {{ size(d.sizeBytes) }} · {{ d.usePct }}%
                </div>
              </div>
              <div class="thin">
                <div
                  class="seg"
                  [class.warn]="diskClass(d.usePct) === 'warn'"
                  [class.danger]="diskClass(d.usePct) === 'danger'"
                  [style.width.%]="d.usePct"
                ></div>
              </div>
            </div>
          </ng-container>

          <ng-container *ngSwitchCase="'disk'">
            <ng-container *ngIf="popDisk() as d; else noData">
              <h4>
                디스크 {{ d.mount }} ·
                <span
                  [class.warn]="diskClass(d.usePct) === 'warn'"
                  [class.danger]="diskClass(d.usePct) === 'danger'"
                  >{{ d.usePct }}%</span
                >
              </h4>
              <div class="thin">
                <div
                  class="seg"
                  [class.warn]="diskClass(d.usePct) === 'warn'"
                  [class.danger]="diskClass(d.usePct) === 'danger'"
                  [style.width.%]="d.usePct"
                ></div>
              </div>
              <div class="kv">
                <div class="k">장치</div>
                <div class="v">{{ d.device }}</div>
                <div class="k">사용</div>
                <div class="v">{{ size(d.usedBytes) }}</div>
                <div class="k">전체</div>
                <div class="v">{{ size(d.sizeBytes) }}</div>
                <div class="k">남음</div>
                <div class="v">{{ size(d.availBytes) }}</div>
              </div>
            </ng-container>
          </ng-container>
        </ng-container>
      </div>
    </div>
  `,
  styles: [
    `
      :host {
        display: block;
        flex: 0 0 auto;
      }
      .ssb {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: nowrap;
        overflow-x: auto;
        /* Hide the scrollbar (it eats vertical space in the 28px bar) while keeping
           wheel/drag scrolling. */
        scrollbar-width: none;
        height: 28px;
        padding: 0 10px;
        font-size: 13px;
        line-height: 1;
        white-space: nowrap;
        border-top: 1px solid var(--bs-border-color, #333);
        background: var(--bs-tertiary-bg, rgba(0, 0, 0, 0.2));
        color: var(--bs-body-color, #ccc);
      }
      .ssb::-webkit-scrollbar {
        display: none;
      }
      /* Fade an edge only while content overflows past it (toggled in JS / updateFade, so a
         bar that already fits is never dimmed). Combined selector handles both at once;
         its higher specificity wins over the single-edge rules. */
      .ssb.fade-right {
        -webkit-mask-image: linear-gradient(to right, #000 calc(100% - 20px), transparent);
        mask-image: linear-gradient(to right, #000 calc(100% - 20px), transparent);
      }
      .ssb.fade-left {
        -webkit-mask-image: linear-gradient(to right, transparent, #000 20px);
        mask-image: linear-gradient(to right, transparent, #000 20px);
      }
      .ssb.fade-left.fade-right {
        -webkit-mask-image: linear-gradient(
          to right,
          transparent,
          #000 20px,
          #000 calc(100% - 20px),
          transparent
        );
        mask-image: linear-gradient(
          to right,
          transparent,
          #000 20px,
          #000 calc(100% - 20px),
          transparent
        );
      }
      .ssb-cell {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        opacity: 0.9;
      }
      .ssb-cell i {
        opacity: 0.7;
      }
      .ssb-host {
        font-weight: 600;
      }
      .ssb-addr {
        font-weight: 400;
        opacity: 0.8;
      }
      .ssb-os-wrap {
        display: inline-flex;
        align-items: center;
        flex: 0 0 auto;
      }
      .ssb-sep {
        flex: 0 0 auto;
        width: 1px;
        height: 16px;
        background: var(--bs-border-color, #444);
        opacity: 0.6;
      }
      .ssb-spark {
        width: 56px;
        height: 18px;
        margin-left: 4px;
        opacity: 0.9;
        color: var(--mobax-info);
      }
      .ssb-cell.warn .ssb-spark {
        color: var(--mobax-warning);
      }
      .ssb-cell.danger .ssb-spark {
        color: var(--mobax-danger);
      }
      .ssb-muted {
        opacity: 0.5;
        font-style: italic;
      }
      .ssb-cell.warn,
      .ssb-cell.warn i {
        color: var(--mobax-warning);
      }
      .ssb-cell.danger,
      .ssb-cell.danger i {
        color: var(--mobax-danger);
      }
      /* Padding for the hover highlight, cancelled by an equal negative margin so the bar's
         layout (and how much of it fits before scrolling) is unchanged. */
      .ssb-cell {
        align-self: stretch;
        padding: 0 3px;
        margin: 0 -3px;
        border-radius: 3px;
      }
      .ssb-cell.hot {
        background: rgba(127, 127, 127, 0.16);
        opacity: 1;
      }

      /* ---- hover popover (lives under <body>, see the template comment) ---- */
      .ssb-pop {
        position: fixed;
        z-index: 1060;
        min-width: 210px;
        max-width: 420px;
        padding: 8px 11px 9px;
        background: var(--bs-body-bg, #1e1e1e);
        color: var(--bs-body-color, #ddd);
        border: 1px solid var(--bs-border-color, #444);
        border-radius: 7px;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.5);
        font-size: 12px;
        line-height: 1.35;
        animation: ssbPopIn 0.12s ease-out;
      }
      @keyframes ssbPopIn {
        from {
          opacity: 0;
          transform: translateY(4px);
        }
        to {
          opacity: 1;
          transform: none;
        }
      }
      /* Arrow pointing at the hovered cell; --ax is set to the cell's centre in placePopover(). */
      .ssb-pop::after {
        content: '';
        position: absolute;
        bottom: -6px;
        left: var(--ax, 50%);
        width: 10px;
        height: 10px;
        background: var(--bs-body-bg, #1e1e1e);
        border-right: 1px solid var(--bs-border-color, #444);
        border-bottom: 1px solid var(--bs-border-color, #444);
        transform: translateX(-50%) rotate(45deg);
      }
      .ssb-pop h4 {
        margin: 0 0 6px;
        font-size: 10.5px;
        font-weight: 600;
        letter-spacing: 0.07em;
        text-transform: uppercase;
        opacity: 0.6;
      }
      .ssb-pop h4 .warn,
      .ssb-pop h4 .danger {
        opacity: 1;
      }
      .ssb-pop .warn {
        color: var(--mobax-warning);
      }
      .ssb-pop .danger {
        color: var(--mobax-danger);
      }
      .kv {
        display: grid;
        grid-template-columns: auto auto;
        gap: 3px 16px;
      }
      .kv .k {
        opacity: 0.6;
        white-space: nowrap;
      }
      .kv .v {
        text-align: right;
        font-family: var(--bs-font-monospace, monospace);
        overflow-wrap: anywhere;
      }
      .kv .k.mount {
        opacity: 1;
        font-family: var(--bs-font-monospace, monospace);
      }
      .kv-sep {
        grid-column: 1 / -1;
        border-top: 1px solid var(--bs-border-color, #444);
        margin: 3px 0 1px;
      }
      .pop-muted {
        opacity: 0.55;
      }
      .pop-chart {
        display: block;
        width: 260px;
        height: 48px;
        color: var(--mobax-info);
      }
      .pop-chart.warn {
        color: var(--mobax-warning);
      }
      .pop-chart.danger {
        color: var(--mobax-danger);
      }
      .pop-axis {
        display: flex;
        justify-content: space-between;
        gap: 8px;
        margin: 3px 0 7px;
        font-size: 11px;
        opacity: 0.55;
      }
      .thin {
        display: flex;
        height: 5px;
        margin: 2px 0 8px;
        border-radius: 3px;
        overflow: hidden;
        background: rgba(127, 127, 127, 0.2);
      }
      .thin .seg {
        height: 100%;
        background: var(--mobax-info);
      }
      .thin .seg.warn {
        background: var(--mobax-warning);
      }
      .thin .seg.danger {
        background: var(--mobax-danger);
      }
      .thin .seg.cache {
        background: #64748b;
      }
      .disk-row {
        margin-bottom: 6px;
      }
      .disk-row .thin {
        margin: 4px 0 0;
      }
      .logins {
        border-collapse: collapse;
        font-family: var(--bs-font-monospace, monospace);
        font-size: 11.5px;
      }
      .logins td {
        padding: 2px 12px 2px 0;
        white-space: nowrap;
      }
      .logins td:last-child {
        padding-right: 0;
      }
    `,
  ],
})
export class ServerStatsBarComponent implements OnInit, AfterViewInit, OnDestroy {
  private _hasSSH = false;

  // The bar only exists for a live SSH session. Besides *ngIf-ing the content out, mirror the
  // state onto the host element as a class: StatusBarService's injected CSS keys both the 28px
  // bottom strip and the sibling tab-panes' `height: calc(100% - 28px)` off it, so a non-SSH tab
  // (settings, local shell, welcome screen) gets its full height back instead of an empty gap.
  // Toggled imperatively rather than via @HostBinding because host bindings live in the parent
  // view, which this root-attached component's own detectChanges() does not refresh.
  get hasSSH(): boolean {
    return this._hasSSH;
  }

  set hasSSH(value: boolean) {
    this._hasSSH = value;
    this.hostRef?.nativeElement?.classList.toggle('mobax-ssb-on', value);
  }

  stats: ServerStats | null = null;
  cpuHistory: number[] = [];
  /** Where the active session was connected to, from its profile. */
  private endpoint: Endpoint | null = null;
  fadeLeft = false;
  fadeRight = false;
  /** The bar cell whose detail popover is open, or null. */
  hoverKey: PopKey | null = null;

  private ssbRef?: ElementRef<HTMLElement>;
  private resizeObs?: ResizeObserver;
  private showTimer?: ReturnType<typeof setTimeout>;
  private hideTimer?: ReturnType<typeof setTimeout>;

  @ViewChild('popLayer') private popLayer?: ElementRef<HTMLElement>;

  @ViewChild('ssbEl')
  set ssbEl(ref: ElementRef<HTMLElement> | undefined) {
    this.ssbRef = ref;
    this.resizeObs?.disconnect();
    this.resizeObs = undefined;
    const el = ref?.nativeElement;
    if (el && typeof ResizeObserver !== 'undefined') {
      // Column/sidebar resize changes clientWidth (flipping the overflow state) without a
      // scroll or content event, so observe the element itself to recompute the fade.
      this.resizeObs = new ResizeObserver(() => this.updateFade());
      this.resizeObs.observe(el);
    }
  }

  private destroyed$ = new Subject<void>();
  private states = new Map<unknown, SessionState>();
  private destroySubs = new Map<unknown, Subscription>();
  private activeSession: unknown = null;
  private currentTab: unknown = null;
  private splitFocusSub: Subscription | null = null;
  private busy = false;
  private alive = true;
  private intervalMs = 3000;
  // SafeHtml per OS slug; built once per icon (inner SVG injected via [innerHTML]).
  private iconHtmlCache = new Map<string, SafeHtml>();

  constructor(
    private app: AppService,
    private config: ConfigService,
    private cdr: ChangeDetectorRef,
    private sanitizer: DomSanitizer,
    private hostRef: ElementRef<HTMLElement>,
  ) {}

  ngOnInit(): void {
    const cfgSec = this.config.store.mobaxStatusBar?.intervalSeconds;
    this.intervalMs = Math.max(1, Number(cfgSec) || 3) * 1000;

    this.app.activeTabChange$
      .pipe(takeUntil(this.destroyed$))
      .subscribe((tab) => this.onActiveTab(tab));
    this.onActiveTab(this.app.activeTab);

    interval(this.intervalMs)
      .pipe(takeUntil(this.destroyed$))
      .subscribe(() => {
        // A freshly opened SSH session isn't `open` yet when its tab activates, so the initial
        // bind misses it and nothing re-fires until the user clicks (focus change). Re-attempt
        // the bind here while unbound so the bar appears on its own within one interval.
        if (!this.activeSession) {
          this.rebind(this.currentTab);
        }
        void this.poll();
      });
  }

  ngAfterViewInit(): void {
    // See the template comment: the popover must escape the bar's overflow clip and mask. The
    // moved node keeps its Angular bindings and encapsulated-style attributes; Angular only
    // removes the host element on destroy, so ngOnDestroy removes this layer itself.
    const layer = this.popLayer?.nativeElement;
    if (layer) {
      document.body.appendChild(layer);
    }
  }

  ngOnDestroy(): void {
    this.alive = false;
    clearTimeout(this.showTimer);
    clearTimeout(this.hideTimer);
    this.popLayer?.nativeElement.remove();
    this.resizeObs?.disconnect();
    this.resizeObs = undefined;
    this.destroyed$.next();
    this.destroyed$.complete();
    this.splitFocusSub?.unsubscribe();
    for (const sub of this.destroySubs.values()) {
      sub.unsubscribe();
    }
    this.destroySubs.clear();
    this.states.clear();
  }

  // --- active-session binding (mirrors sftpTab) ---

  private onActiveTab(activeTab: unknown): void {
    this.currentTab = activeTab;
    this.splitFocusSub?.unsubscribe();
    this.splitFocusSub = null;
    const focusChanged$ = (activeTab as { focusChanged$?: Observable<unknown> })?.focusChanged$;
    if (focusChanged$) {
      this.splitFocusSub = focusChanged$
        .pipe(takeUntil(this.destroyed$))
        .subscribe(() => this.rebind(activeTab));
    }
    this.rebind(activeTab);
  }

  private rebind(activeTab: unknown): void {
    const leaf = focusedLeaf(activeTab) as SSHLeafLike | null;
    let binding = resolveSSHBinding(leaf);
    if (!binding) {
      // tabby-tmux control-mode tab: the focused leaf is a tmux *pane*, not the SSH tab, so the
      // lookup above fails. The live SSH tab survives hidden as the tmux context's topmostTab;
      // bind stats to it (mirrors sftpTab). Stats run on the SSH session's own exec channel
      // (openSessionChannel), independent of the tmux-driven shell, so polling works exactly as
      // in direct SSH mode.
      const topmost = tmuxTopmostTab(activeTab);
      if (topmost) {
        binding = resolveSSHBinding(focusedLeaf(topmost) as SSHLeafLike);
      }
    }
    if (!binding) {
      this.activeSession = null;
      this.hasSSH = false;
      this.stats = null;
      this.cpuHistory = [];
      this.detect();
      return;
    }
    const session = binding.sshSession;
    this.activeSession = session;
    this.endpoint = sessionEndpoint(session);
    this.hasSSH = true;
    this.trackDestroy(session);
    const state = this.ensureState(session);
    // Render this session's preserved snapshot instantly (no blank flash on tab switch).
    this.stats = state.last;
    this.cpuHistory = state.cpuHistory;
    this.detect();
  }

  private ensureState(session: unknown): SessionState {
    let st = this.states.get(session);
    if (!st) {
      st = { prevCpu: null, cpuHistory: [], last: null };
      this.states.set(session, st);
    }
    return st;
  }

  private trackDestroy(session: unknown): void {
    if (this.destroySubs.has(session)) {
      return;
    }
    const willDestroy$ = (session as WillDestroySession).willDestroy$;
    if (!willDestroy$) {
      return;
    }
    const sub = willDestroy$.pipe(takeUntil(this.destroyed$)).subscribe(() => {
      this.states.delete(session);
      this.destroySubs.get(session)?.unsubscribe();
      this.destroySubs.delete(session);
      if (this.activeSession === session) {
        this.activeSession = null;
        this.hasSSH = false;
        this.stats = null;
        this.cpuHistory = [];
        this.detect();
      }
    });
    this.destroySubs.set(session, sub);
  }

  // --- polling (active session only) ---

  private async poll(): Promise<void> {
    const session = this.activeSession;
    if (!session || this.busy) {
      return;
    }
    this.busy = true;
    try {
      const raw = await runStatsCommand(session, buildStatsCommand(), this.intervalMs - 200);
      // The active session may have changed while awaiting; discard stale results.
      if (!this.alive || this.activeSession !== session) {
        return;
      }
      const state = this.ensureState(session);
      if (raw == null) {
        // Keep last values; show "unavailable" only if we never got data for this session.
        if (!state.last) {
          this.stats = emptyStats();
          this.detect();
        }
        return;
      }
      const parsed = parseStats(raw, state.prevCpu);
      if (parsed.cpuSample) {
        state.prevCpu = parsed.cpuSample;
      }
      if (parsed.cpuPct != null) {
        state.cpuHistory = [...state.cpuHistory, parsed.cpuPct].slice(-HISTORY_MAX);
      }
      state.last = parsed;
      this.stats = parsed;
      this.cpuHistory = state.cpuHistory;
      this.detect();
    } finally {
      this.busy = false;
    }
  }

  // --- view helpers ---

  // Trusted inner-SVG for the detected OS rendered height-14/width-auto (so wide wordmark
  // logos stay legible), or null so the template shows the fa-server fallback. Cached per slug.
  osIconHtml(): SafeHtml | null {
    const id = this.stats?.osId;
    if (!id) {
      return null;
    }
    const ic = OS_ICONS[id];
    if (!ic) {
      return null;
    }
    let html = this.iconHtmlCache.get(id);
    if (!html) {
      const color = ic.color ? `color:${ic.color};` : '';
      const svg = `<svg viewBox="${ic.viewBox}" style="height:14px;width:auto;display:block;${color}" aria-hidden="true">${ic.inner}</svg>`;
      html = this.sanitizer.bypassSecurityTrustHtml(svg);
      this.iconHtmlCache.set(id, html);
    }
    return html;
  }

  // Profile address beside the hostname; omitted when the two are the same text.
  barAddress(): string | null {
    const host = this.endpoint?.host;
    return host && host !== this.stats?.host ? host : null;
  }

  connectedAddress(): string | null {
    return this.endpoint ? formatEndpoint(this.endpoint) : null;
  }

  serverInternalIp(): string | null {
    return internalIp(this.stats?.serverIp ?? null, this.endpoint?.host ?? null);
  }

  uptime(): string {
    const sec = this.stats?.uptimeSec;
    return sec == null ? '–' : formatUptime(sec);
  }

  mem(): string {
    return this.stats?.mem ? formatMemPair(this.stats.mem) : '–';
  }

  cpuClass(): Severity {
    return severityOf(this.stats?.cpuPct ?? null);
  }

  memClass(): Severity {
    return this.stats?.mem ? severityOf(memPercent(this.stats.mem)) : 'normal';
  }

  diskClass(pct: number): Severity {
    return severityOf(pct);
  }

  trackDisk(_: number, d: DiskUsage): string {
    return d.mount;
  }

  // --- hover popover ---

  hover(key: PopKey): void {
    clearTimeout(this.hideTimer);
    if (this.hoverKey === key) {
      return;
    }
    clearTimeout(this.showTimer);
    if (this.hoverKey) {
      this.setHover(key);
    } else {
      this.showTimer = setTimeout(() => this.setHover(key), HOVER_SHOW_MS);
    }
  }

  scheduleHide(): void {
    clearTimeout(this.showTimer);
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.setHover(null), HOVER_HIDE_MS);
  }

  cancelHide(): void {
    clearTimeout(this.hideTimer);
  }

  onBarScroll(): void {
    this.updateFade();
    this.placePopover();
  }

  private setHover(key: PopKey | null): void {
    if (this.hoverKey === key) {
      return;
    }
    this.hoverKey = key;
    this.detect();
  }

  /** The popover template to render; every `disk:<mount>` key shares the single-disk one. */
  popKind(): string {
    return this.hoverKey?.startsWith('disk:') ? 'disk' : (this.hoverKey ?? '');
  }

  popDisk(): DiskUsage | null {
    const key = this.hoverKey;
    if (!key?.startsWith('disk:')) {
      return null;
    }
    const mount = key.slice('disk:'.length);
    return this.stats?.disks.find((d) => d.mount === mount) ?? null;
  }

  private findCell(key: PopKey): HTMLElement | null {
    return (
      this.ssbRef?.nativeElement.querySelector<HTMLElement>(`[data-pop="${CSS.escape(key)}"]`) ??
      null
    );
  }

  // Pin the popover above its cell, centred on it but clamped inside the window, and point the
  // arrow (--ax) at the cell's centre. Imperative because it needs the rendered popover width.
  private placePopover(): void {
    const pop = this.popLayer?.nativeElement.firstElementChild as HTMLElement | null;
    const cell = this.hoverKey ? this.findCell(this.hoverKey) : null;
    if (!pop || !cell) {
      return;
    }
    const r = cell.getBoundingClientRect();
    const w = pop.offsetWidth;
    const centre = r.left + r.width / 2;
    const left = Math.max(
      POP_EDGE_MARGIN,
      Math.min(centre - w / 2, window.innerWidth - w - POP_EDGE_MARGIN),
    );
    pop.style.left = `${left}px`;
    pop.style.bottom = `${window.innerHeight - r.top + POP_GAP}px`;
    pop.style.setProperty('--ax', `${Math.max(12, Math.min(w - 12, centre - left))}px`);
  }

  private popSparkCache?: { src: number[]; line: string; area: string };

  popSpark(): { line: string; area: string } {
    if (!this.popSparkCache || this.popSparkCache.src !== this.cpuHistory) {
      const pts = sparkPoints(
        this.cpuHistory,
        POP_SPARK_W,
        POP_SPARK_H,
        POP_SPARK_PAD,
        HISTORY_MAX,
      );
      const line = smoothPath(pts);
      this.popSparkCache = { src: this.cpuHistory, line, area: areaPath(line, pts, POP_SPARK_H) };
    }
    return this.popSparkCache;
  }

  /** Time the full chart width covers (HISTORY_MAX polls). */
  historySpan(): string {
    return formatSpan((HISTORY_MAX * this.intervalMs) / 1000);
  }

  cpuHistoryStats(): { min: number; avg: number; max: number } | null {
    return historyStats(this.cpuHistory);
  }

  pct1(n: number): string {
    return `${n.toFixed(1)}%`;
  }

  loadText(l: [number, number, number]): string {
    return l.map((n) => n.toFixed(2)).join(' · ');
  }

  loadClass(load: number): Severity {
    return loadSeverity(load, this.stats?.cores ?? null);
  }

  memPct(): number {
    return this.stats?.mem ? memPercent(this.stats.mem) : 0;
  }

  memUsedPct(): number {
    const m = this.stats?.mem;
    return m && m.totalBytes > 0 ? (m.usedBytes / m.totalBytes) * 100 : 0;
  }

  // buff/cache can overlap "used" on some kernels, so clamp the grey segment to what is left.
  memCachePct(): number {
    const m = this.stats?.mem;
    if (!m || m.totalBytes <= 0) {
      return 0;
    }
    return Math.max(0, Math.min((m.cacheBytes / m.totalBytes) * 100, 100 - this.memUsedPct()));
  }

  gb(bytes: number): string {
    return formatGB(bytes);
  }

  size(bytes: number): string {
    return formatSize(bytes);
  }

  uptimeLong(): string {
    const sec = this.stats?.uptimeSec;
    return sec == null ? '–' : formatUptimeLong(sec);
  }

  bootTime(): string {
    const sec = this.stats?.uptimeSec;
    return sec == null ? '–' : formatBootTime(Date.now(), sec);
  }

  // CPU sparkline geometry (pure math in logic/sparkline.ts). Cached per cpuHistory array
  // reference so the four template bindings recompute it at most once per change-detection pass
  // (cpuHistory is reassigned with a fresh array on every poll). A single sample renders as a flat
  // line so the chart appears on the first reading (CPU% needs two /proc/stat samples to exist).
  private sparkCache?: { src: number[]; line: string; area: string; dot: Point };

  private spark(): { line: string; area: string; dot: Point } {
    if (!this.sparkCache || this.sparkCache.src !== this.cpuHistory) {
      const pts = sparkPoints(this.cpuHistory, SPARK_W, SPARK_H, SPARK_PAD, HISTORY_MAX);
      const line = smoothPath(pts);
      const dot = pts[pts.length - 1] ?? { x: 0, y: SPARK_H };
      this.sparkCache = { src: this.cpuHistory, line, area: areaPath(line, pts, SPARK_H), dot };
    }
    return this.sparkCache;
  }

  sparkLine(): string {
    return this.spark().line;
  }

  sparkArea(): string {
    return this.spark().area;
  }

  sparkDotX(): number {
    return this.spark().dot.x;
  }

  sparkDotY(): number {
    return this.spark().dot.y;
  }

  // Fade an edge only while content overflows and we are not pinned to it: left fade once
  // scrolled off the start, right fade until scrolled to the end. Layout-only reads, toggling
  // a class that changes the mask (never the box size) so this can't loop.
  updateFade(): void {
    const el = this.ssbRef?.nativeElement;
    let left = false;
    let right = false;
    if (el && el.scrollWidth - el.clientWidth > 1) {
      left = el.scrollLeft > 1;
      right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    }
    if (left !== this.fadeLeft || right !== this.fadeRight) {
      this.fadeLeft = left;
      this.fadeRight = right;
      if (this.alive) {
        this.cdr.detectChanges();
      }
    }
  }

  private detect(): void {
    if (this.alive) {
      this.cdr.detectChanges();
      // Recompute after content changes (e.g. disks appearing) grow/shrink scrollWidth.
      this.updateFade();
      if (this.hoverKey) {
        if (this.findCell(this.hoverKey)) {
          // Content (and so the popover's width) may have changed with the new stats.
          this.placePopover();
        } else {
          // The hovered cell is gone (tab switched away from SSH, stats unavailable, disk
          // unmounted): close rather than leave a popover pointing at nothing.
          clearTimeout(this.hideTimer);
          this.hoverKey = null;
          this.cdr.detectChanges();
        }
      }
    }
  }
}
