// Hooks the log highlighter into every terminal tab (SSH, local, serial). Tabby calls attach()
// once per terminal tab, right after its xterm frontend is open, and detach() on destroy.

import { Injectable } from '@angular/core';
import { ConfigService } from 'tabby-core';
import { BaseTerminalProfile, BaseTerminalTabComponent, TerminalDecorator } from 'tabby-terminal';
import { HighlightSession } from './highlightSession';
import { asXTerminal } from './xtermTypes';

@Injectable()
export class LogHighlightDecorator extends TerminalDecorator {
  private readonly sessions = new WeakMap<object, HighlightSession>();

  constructor(private readonly config: ConfigService) {
    super();
  }

  attach(tab: BaseTerminalTabComponent<BaseTerminalProfile>): void {
    // `frontend` is typed as the abstract Frontend; both concrete frontends (xterm and
    // xterm-webgl) expose the xterm Terminal as a public `xterm` field.
    const frontend = tab.frontend as unknown as { xterm?: unknown } | undefined;
    const xterm = asXTerminal(frontend?.xterm);
    if (!xterm || this.sessions.has(tab)) {
      return;
    }
    this.sessions.set(tab, new HighlightSession(xterm, this.config));
  }

  detach(tab: BaseTerminalTabComponent<BaseTerminalProfile>): void {
    this.sessions.get(tab)?.dispose();
    this.sessions.delete(tab);
    super.detach(tab);
  }
}
