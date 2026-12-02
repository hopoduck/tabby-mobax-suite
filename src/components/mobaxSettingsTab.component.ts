import { existsSync } from 'fs';
import { Component } from '@angular/core';
import { ConfigService } from 'tabby-core';
import { getRemoteDialog } from '../electronDialog';
import { matchPreset, resolvePresets, PresetId } from '../logic/editorPresets';
import type { PresetKey } from '../logic/logHighlight';
import { normalizeTerminalKeysFlags, TerminalKeysFlags } from '../logic/terminalKeys';
import { PLUGIN_VERSION } from '../version';

type TabKey = 'sessions' | 'sftp' | 'macros' | 'tmux' | 'reload';

// Settings rows for the log-highlight presets, in PRESET_KEYS order. Examples are rendered via
// interpolation, so brackets and arrows in them are safe in the JIT template.
const HIGHLIGHT_PRESETS: { key: PresetKey; label: string; example: string }[] = [
  {
    key: 'level',
    label: '로그 레벨',
    example: 'ERROR · WARN 줄 배경, DEBUG · JBoss [stdout] 머리말 흐리게',
  },
  { key: 'timestamp', label: '타임스탬프', example: '줄 앞 시간 흐리게' },
  { key: 'logger', label: '로거 이름', example: '패키지 흐리게, 클래스명 강조' },
  { key: 'sql', label: 'SQL (MyBatis)', example: '==> / <== 표시, 키워드·문자열·주석' },
  { key: 'dump', label: '객체 덤프', example: 'key=null, 빈 값 흐리게' },
  { key: 'exception', label: '예외', example: '예외 이름, Caused by:, 스택 프레임' },
  { key: 'network', label: '요청·네트워크', example: 'URL, 요청 경로, IP:포트' },
  { key: 'duration', label: '소요 시간', example: '18ms 초록, 1초 이상 빨강' },
];

@Component({
  selector: 'mobax-settings-tab',
  template: `
    <div class="content-box">
      <div class="version-row">
        <span class="plugin-name">MobaX Suite</span>
        <span class="plugin-version">v{{ version }}</span>
      </div>

      <h3>사이드바 탭</h3>
      <p class="hint">
        레일에 표시할 항목을 선택합니다. 끄면 아이콘이 숨겨지고, 해당 기능의 서버 프로브/폴링도
        전송되지 않습니다.
      </p>
      <div class="form-row">
        <toggle [ngModel]="tabs.sessions" (ngModelChange)="setTab('sessions', $event)"></toggle>
        Sessions
      </div>
      <div class="form-row">
        <toggle [ngModel]="tabs.sftp" (ngModelChange)="setTab('sftp', $event)"></toggle>
        SFTP
      </div>
      <div class="form-row">
        <toggle [ngModel]="tabs.macros" (ngModelChange)="setTab('macros', $event)"></toggle>
        매크로
      </div>
      <div class="form-row">
        <toggle [ngModel]="tabs.tmux" (ngModelChange)="setTab('tmux', $event)"></toggle>
        tmux 버튼
      </div>
      <p class="hint text-warning" *ngIf="!anyTab">탭을 모두 끄면 사이드바가 완전히 숨겨집니다.</p>

      <div class="form-row">
        <toggle [ngModel]="tabs.reload" (ngModelChange)="setTab('reload', $event)"></toggle>
        새로고침 버튼 (Tabby 리로드)
      </div>
      <p class="hint">
        레일 맨 아래에 Tabby 창을 새로고침하는 버튼을 추가합니다. 누르면 바로 리로드되어, 빌드된
        플러그인이 다시 적용됩니다. 접속 중인 SSH 세션은 끊겼다가 재연결됩니다. (기본 꺼짐)
      </p>

      <h3 class="section">상태바</h3>
      <div class="form-row">
        <toggle [ngModel]="statusBarEnabled" (ngModelChange)="setStatusBarEnabled($event)"></toggle>
        하단 서버 통계바 표시
      </div>
      <div class="form-row" [class.disabled]="!statusBarEnabled">
        <span>폴링 주기(초)</span>
        <input
          type="number"
          min="1"
          class="form-control interval"
          [disabled]="!statusBarEnabled"
          [ngModel]="intervalSeconds"
          (ngModelChange)="setInterval($event)"
        />
      </div>

      <h3 class="section">SFTP</h3>
      <div class="form-row">
        <span>기본 에디터</span>
        <select
          class="form-control preset-select"
          [ngModel]="selectedPreset"
          (ngModelChange)="applyPreset($event)"
        >
          <option value="notepad">메모장 (기본)</option>
          <option value="notepadpp" [disabled]="presetMissing('notepadpp')">
            Notepad++{{ presetMissing('notepadpp') ? ' (설치 안됨)' : '' }}
          </option>
          <option value="vscode" [disabled]="presetMissing('vscode')">
            VS Code{{ presetMissing('vscode') ? ' (설치 안됨)' : '' }}
          </option>
          <option value="custom" disabled>직접 지정</option>
        </select>
      </div>
      <div class="form-row">
        <input
          type="text"
          class="form-control editor-path"
          placeholder="비워두면 메모장(notepad)"
          [ngModel]="editorPath"
          (ngModelChange)="setEditorPath($event)"
        />
        <button class="btn btn-secondary" (click)="browseEditor()">찾아보기</button>
      </div>
      <p class="hint">
        SFTP 목록에서 파일을 열 때 사용할 프로그램입니다(.exe 실행 파일만 지원). 이미지·압축
        파일 등 바이너리 확장자는 OS 기본 프로그램으로 열립니다.
      </p>

      <h3 class="section">로그 하이라이트</h3>
      <div class="form-row">
        <toggle [ngModel]="highlightEnabled" (ngModelChange)="setHighlightEnabled($event)"></toggle>
        터미널 로그 하이라이트
      </div>
      <p class="hint">
        모든 터미널 탭의 로그를 테마 색으로 칠합니다. vim·less 화면에도 적용되며, 프로그램이 이미
        칠한 글자는 건드리지 않습니다.
      </p>
      <div
        class="form-row"
        *ngFor="let p of highlightPresets"
        [class.disabled]="!highlightEnabled"
      >
        <toggle
          [ngModel]="highlightPreset(p.key)"
          (ngModelChange)="setHighlightPreset(p.key, $event)"
          [disabled]="!highlightEnabled"
        ></toggle>
        <span>{{ p.label }}</span>
        <span class="preset-example">{{ p.example }}</span>
      </div>

      <h3 class="section">터미널 키</h3>
      <div class="form-row">
        <toggle
          [ngModel]="terminalKeys.pageScroll"
          (ngModelChange)="setTerminalKey('pageScroll', $event)"
        ></toggle>
        PageUp / PageDown으로 스크롤백 넘기기
      </div>
      <div class="form-row">
        <toggle
          [ngModel]="terminalKeys.searchKey"
          (ngModelChange)="setTerminalKey('searchKey', $event)"
        ></toggle>
        Ctrl+F로 검색 열기
      </div>
      <p class="hint">
        일반 화면(셸, tail -f 등)에서만 동작합니다. less·vim 같은 전체 화면 프로그램에서는 키가 그대로
        프로그램에 전달됩니다. 셸 프롬프트의 Ctrl+F(커서 오른쪽 이동)는 쓸 수 없게 됩니다.
      </p>

      <h3 class="section">자동 잠금 해제</h3>
      <auto-unlock-settings-tab></auto-unlock-settings-tab>
    </div>
  `,
  styles: [
    `
      .content-box {
        padding: 16px;
        max-width: 640px;
      }
      h3.section {
        margin-top: 24px;
      }
      .version-row {
        display: flex;
        align-items: baseline;
        gap: 8px;
        padding-bottom: 12px;
        margin-bottom: 16px;
        border-bottom: 1px solid rgba(127, 127, 127, 0.25);
      }
      .plugin-name {
        font-weight: 600;
      }
      .plugin-version {
        font-family: monospace;
        font-size: 12px;
        opacity: 0.7;
      }
      .hint {
        opacity: 0.7;
        font-size: 12px;
        margin: 4px 0 12px;
      }
      .form-row {
        display: flex;
        align-items: center;
        gap: 8px;
        margin: 8px 0;
      }
      .form-row.disabled {
        opacity: 0.5;
      }
      /* Tabby's <toggle> floats its switch inside a block .form-check, which collapses to zero
         height and drops the switch below the row's centre; it also keeps ~0.5em of empty space and
         a 10px host right-padding before the label. Re-lay .form-check as a centered flex row (no
         float, no padding) and drop the host right-padding so only the row gap spaces the label. */
      .form-row ::ng-deep toggle {
        padding-right: 0;
      }
      .form-row ::ng-deep .form-check {
        display: flex;
        align-items: center;
        margin: 0;
        min-height: 0;
        padding: 0;
      }
      .form-row ::ng-deep .form-check-input {
        float: none;
        margin: 0;
      }
      .interval {
        width: 80px;
      }
      .editor-path {
        flex: 1;
      }
      .preset-select {
        flex: 1;
      }
      .preset-example {
        font-family: monospace;
        font-size: 12px;
        opacity: 0.6;
      }
      .text-warning {
        color: var(--mobax-warning);
      }
      /* The embedded auto-unlock component renders its own .content-box with padding; strip the
         duplicated outer padding so the section aligns with the others. */
      auto-unlock-settings-tab ::ng-deep .content-box {
        padding: 0;
      }
    `,
  ],
})
export class MobaxSettingsTabComponent {
  readonly version = PLUGIN_VERSION;

  constructor(private config: ConfigService) {}

  get tabs(): {
    sessions: boolean;
    sftp: boolean;
    macros: boolean;
    tmux: boolean;
    reload: boolean;
  } {
    return (
      this.config.store.mobaxSidebar?.tabs ?? {
        sessions: true,
        sftp: true,
        macros: true,
        tmux: true,
        reload: false,
      }
    );
  }

  get anyTab(): boolean {
    const t = this.tabs;
    return t.sessions || t.sftp || t.macros || t.tmux;
  }

  setTab(key: TabKey, val: boolean): void {
    // tabs is a nested object on the ConfigProxy; its boolean leaves are writable in place.
    Object.assign(this.config.store.mobaxSidebar.tabs, { [key]: val });
    this.config.save();
  }

  get statusBarEnabled(): boolean {
    return this.config.store.mobaxStatusBar?.enabled !== false;
  }

  setStatusBarEnabled(val: boolean): void {
    Object.assign(this.config.store.mobaxStatusBar, { enabled: val });
    this.config.save();
  }

  get intervalSeconds(): number {
    return this.config.store.mobaxStatusBar?.intervalSeconds ?? 3;
  }

  setInterval(val: number | string): void {
    const n = Math.max(1, Math.round(Number(val) || 3));
    Object.assign(this.config.store.mobaxStatusBar, { intervalSeconds: n });
    this.config.save();
  }

  // Resolved once at construction: settings-tab lifetime is short and an install mid-session is
  // an edge case not worth polling the filesystem for on every change-detection pass.
  private resolvedPresets = resolvePresets(
    process.env as Record<string, string | undefined>,
    existsSync,
  );

  get selectedPreset(): PresetId | 'custom' {
    return matchPreset(this.editorPath, this.resolvedPresets);
  }

  presetMissing(id: PresetId): boolean {
    return this.resolvedPresets[id] === null;
  }

  applyPreset(id: string): void {
    if (id === 'custom') {
      return; // display-only state, not an action
    }
    const path = this.resolvedPresets[id as PresetId];
    if (path === null || path === undefined) {
      return; // not installed (option is disabled anyway)
    }
    this.setEditorPath(path);
  }

  get editorPath(): string {
    return this.config.store.mobaxSftp?.editorPath ?? '';
  }

  setEditorPath(val: string): void {
    Object.assign(this.config.store.mobaxSftp, { editorPath: val });
    this.config.save();
  }

  async browseEditor(): Promise<void> {
    const dialog = getRemoteDialog();
    if (!dialog) {
      return;
    }
    const res = await dialog.showOpenDialog({
      title: '기본 에디터 선택',
      filters: [
        { name: '실행 파일', extensions: ['exe'] },
        { name: '모든 파일', extensions: ['*'] },
      ],
      properties: ['openFile'],
    });
    if (!res.canceled && res.filePaths?.length) {
      this.setEditorPath(res.filePaths[0]);
    }
  }

  readonly highlightPresets = HIGHLIGHT_PRESETS;

  get highlightEnabled(): boolean {
    return this.config.store.mobaxHighlight?.enabled !== false;
  }

  setHighlightEnabled(val: boolean): void {
    Object.assign(this.config.store.mobaxHighlight, { enabled: val });
    this.config.save();
  }

  highlightPreset(key: PresetKey): boolean {
    return this.config.store.mobaxHighlight?.presets?.[key] !== false;
  }

  setHighlightPreset(key: PresetKey, val: boolean): void {
    // presets is a nested object on the ConfigProxy; its boolean leaves are writable in place.
    Object.assign(this.config.store.mobaxHighlight.presets, { [key]: val });
    this.config.save();
  }

  get terminalKeys(): TerminalKeysFlags {
    return normalizeTerminalKeysFlags(this.config.store.mobaxTerminalKeys);
  }

  setTerminalKey(key: keyof TerminalKeysFlags, val: boolean): void {
    Object.assign(this.config.store.mobaxTerminalKeys, { [key]: val });
    this.config.save();
  }
}
