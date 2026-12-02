// Gives plain PageUp/PageDown (scrollback paging) and Ctrl+F (search panel) to every terminal tab
// while it shows the normal screen, so `tail -f` can be paged and searched without the mouse; in
// the alternate screen (less, vim, htop) the keys keep going to the program. Decisions live in
// logic/terminalKeys.ts; this file only wires DOM events to Tabby's tab → manual QA.
//
// xterm's own key hook (attachCustomKeyEventHandler) holds a single handler and Tabby's frontend
// already owns it for its hotkeys, so this listens in the capture phase on the terminal's root
// element instead: that runs before the event reaches xterm's textarea, and stopping it there keeps
// the key from being sent to the shell. Keyup is left alone — xterm sends nothing on keyup and
// Tabby's hotkey service ignores a keyup it never saw go down.

import { Injectable, NgZone } from '@angular/core';
import { ConfigService } from 'tabby-core';
import { BaseTerminalProfile, BaseTerminalTabComponent, TerminalDecorator } from 'tabby-terminal';
import {
  normalizeTerminalKeysFlags,
  terminalKeyAction,
  TerminalKeyAction,
} from '../logic/terminalKeys';
import { asXTerminal } from './xtermTypes';

type TerminalTab = BaseTerminalTabComponent<BaseTerminalProfile>;

@Injectable()
export class TerminalKeysDecorator extends TerminalDecorator {
  private readonly detachers = new WeakMap<object, () => void>();

  constructor(
    private readonly config: ConfigService,
    private readonly zone: NgZone,
  ) {
    super();
  }

  attach(tab: TerminalTab): void {
    const frontend = tab.frontend as unknown as { xterm?: unknown } | undefined;
    const xterm = asXTerminal(frontend?.xterm);
    const host = xterm?.element;
    if (!xterm || !host || this.detachers.has(tab)) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      const action = terminalKeyAction(
        event,
        xterm.buffer.active.type,
        normalizeTerminalKeysFlags(this.config.store.mobaxTerminalKeys),
      );
      if (!action) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      this.zone.run(() => this.perform(tab, action));
    };
    host.addEventListener('keydown', onKeyDown, true);
    this.detachers.set(tab, () => host.removeEventListener('keydown', onKeyDown, true));
  }

  detach(tab: TerminalTab): void {
    this.detachers.get(tab)?.();
    this.detachers.delete(tab);
    super.detach(tab);
  }

  private perform(tab: TerminalTab, action: TerminalKeyAction): void {
    if (action === 'search') {
      openSearchPanel(tab);
      return;
    }
    // Frontend.scrollPages also updates the frontend's "pinned to bottom" state, so paging up
    // stops the view from jumping back down on new output — same as Tabby's own scroll hotkeys.
    tab.frontend?.scrollPages(action === 'page-up' ? -1 : 1);
  }
}

/** What Tabby's own `search` hotkey does (baseTerminalTab.component.ts): show the panel, then seed
 *  it with the selection and focus it once it has rendered. */
function openSearchPanel(tab: TerminalTab): void {
  tab.showSearchPanel = true;
  setTimeout(() => {
    const root = tab.element?.nativeElement as HTMLElement | undefined;
    const input = root?.querySelector<HTMLInputElement>('.search-input');
    if (!input) {
      return;
    }
    const selected = (tab.frontend?.getSelection() ?? '').trim();
    if (selected) {
      input.value = selected;
    }
    input.focus();
    input.select();
  }, 0);
}
