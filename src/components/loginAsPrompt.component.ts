import {
  Component,
  Input,
  Output,
  EventEmitter,
  HostListener,
  AfterViewInit,
  ElementRef,
  ViewChild,
} from '@angular/core';

/**
 * "Log in as…" prompt — a small modal asking for the username to connect a saved profile with,
 * without touching the stored profile.
 *
 * Its own overlay rather than Tabby's `PromptModalComponent`: that component is marked `@hidden`
 * and is not re-exported from `tabby-core`'s entry point, so it cannot be reached the way the
 * profile-edit modals are (see src/hostProfileModals.ts). The markup/styles mirror
 * `folder-icon-picker`, which solves the same problem for the folder icon flow.
 */
@Component({
  selector: 'login-as-prompt',
  template: `
    <div class="mobax-login-as-backdrop" (mousedown)="closed.emit()">
      <div class="mobax-login-as" (mousedown)="$event.stopPropagation()">
        <div class="mobax-login-as-title">'{{ profileName }}' 다른 사용자로 접속</div>
        <div class="mobax-login-as-sub">{{ target }}</div>
        <input
          #userInput
          class="mobax-login-as-input"
          type="text"
          placeholder="사용자 이름"
          spellcheck="false"
          autocapitalize="off"
          [value]="defaultUser"
          (keydown.enter)="$event.stopPropagation(); submit(userInput.value)"
          (keydown.escape)="$event.stopPropagation(); closed.emit()"
        />
        <div class="mobax-login-as-actions">
          <button type="button" class="mobax-login-as-btn" (click)="closed.emit()">취소</button>
          <button
            type="button"
            class="mobax-login-as-btn primary"
            (click)="submit(userInput.value)"
          >
            접속
          </button>
        </div>
      </div>
    </div>
  `,
  styles: [
    `
      .mobax-login-as-backdrop {
        position: fixed;
        inset: 0;
        z-index: 100000;
        background: rgba(0, 0, 0, 0.4);
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .mobax-login-as {
        width: 320px;
        max-width: 90vw;
        background: var(--theme-bg-more-2, var(--bs-body-bg, #1e1e1e));
        color: var(--bs-body-color, #ddd);
        border: 1px solid var(--bs-border-color, #333);
        border-radius: 8px;
        padding: 12px;
        box-shadow: 0 8px 30px rgba(0, 0, 0, 0.5);
      }
      .mobax-login-as-title {
        font-weight: 600;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .mobax-login-as-sub {
        margin-top: 2px;
        font-size: 12px;
        opacity: 0.6;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .mobax-login-as-input {
        display: block;
        width: 100%;
        margin-top: 10px;
        padding: 6px 8px;
        background: var(--bs-body-bg, rgba(0, 0, 0, 0.25));
        border: 1px solid var(--bs-border-color, #333);
        border-radius: 4px;
        color: inherit;
        font: inherit;
        outline: none;
      }
      .mobax-login-as-input:focus {
        border-color: var(--bs-primary, #3b82f6);
      }
      .mobax-login-as-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
        margin-top: 12px;
      }
      .mobax-login-as-btn {
        padding: 6px 14px;
        background: var(--bs-secondary-bg, rgba(255, 255, 255, 0.08));
        border: 1px solid var(--bs-border-color, #333);
        border-radius: 4px;
        color: inherit;
        cursor: pointer;
      }
      .mobax-login-as-btn:hover {
        filter: brightness(1.15);
      }
      .mobax-login-as-btn.primary {
        background: var(--bs-primary, #3b82f6);
        border-color: transparent;
        color: #fff;
      }
    `,
  ],
})
export class LoginAsPromptComponent implements AfterViewInit {
  /** Row name, shown in the title. */
  @Input() profileName = '';
  /** `host:port` of the profile, shown as a reminder of what is being connected to. */
  @Input() target = '';
  /** Username the input starts with — the profile's own user, pre-selected so typing replaces it. */
  @Input() defaultUser = '';
  /** Emits the trimmed username to connect as. */
  @Output() submitted = new EventEmitter<string>();
  @Output() closed = new EventEmitter<void>();

  @ViewChild('userInput') private userInput?: ElementRef<HTMLInputElement>;

  ngAfterViewInit(): void {
    // Focus after the current CD pass so the caret lands here rather than on the row behind.
    setTimeout(() => {
      this.userInput?.nativeElement.focus();
      this.userInput?.nativeElement.select();
    });
  }

  @HostListener('document:keydown.escape', ['$event'])
  onEscape(event: KeyboardEvent): void {
    event.preventDefault();
    this.closed.emit();
  }

  /** An empty/whitespace-only name is not a valid login — treat it as "keep typing". */
  submit(raw: string): void {
    const user = raw.trim();
    if (user) {
      this.submitted.emit(user);
    }
  }
}
