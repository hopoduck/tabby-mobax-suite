import { ConfigProvider } from 'tabby-core';

export class SidebarConfigProvider extends ConfigProvider {
  defaults = {
    mobaxSidebar: {
      collapsed: false,
      width: 280,
      expandedGroups: [],
      // Per-rail-item visibility toggles (settings tab). The four tab/action items default on; the
      // rail is hidden entirely only when all four are off. `reload` is an extra rail action (reload
      // the Tabby window) that defaults OFF and does not count toward the rail's mount decision.
      tabs: { sessions: true, sftp: true, macros: true, tmux: true, reload: false },
    },
    mobaxStatusBar: {
      enabled: true,
      intervalSeconds: 3,
    },
    // SFTP list behaviour. `editorPath` = program used to open text files from the list
    // ('' = notepad on Windows); known-binary extensions always use the OS association.
    mobaxSftp: {
      editorPath: '',
    },
    mobaxMacros: {
      list: [],
    },
    // Usernames the sessions tab has launched a saved profile as via "다른 사용자로 접속", so the
    // row's context menu can offer them again. Flat MRU array of { profileId, user } — see
    // logic/loginAsHistory.ts for why it is an array rather than a per-profile map. Usernames only;
    // no credentials are stored here.
    mobaxLoginAs: {
      history: [],
    },
    // Distro detected the last time each saved profile was connected, so the Sessions list can show
    // that server's logo while it is offline. Flat array of { profileId, slug } for the same reason
    // mobaxLoginAs.history is one — see logic/osIconCache.ts. Refreshed on every connection; only
    // slugs OS_ICONS can render are ever stored.
    mobaxOsIcons: {
      list: [],
    },
    // Global, plain-text variables; ${name} tokens are substituted into macro command
    // steps at run time. Object-valued key → mutate the `list` leaf (ConfigProxy rule).
    mobaxVariables: {
      list: [],
    },
    // Terminal log highlighter (terminal/highlightSession.ts). `presets` keys are PresetKey in
    // logic/logHighlight.ts — a missing key reads as on. Colors come from each tab's own theme.
    mobaxHighlight: {
      enabled: true,
      presets: {
        level: true,
        timestamp: true,
        logger: true,
        sql: true,
        dump: true,
        exception: true,
        network: true,
        duration: true,
      },
    },
    // Plain keys taken over in a terminal's normal screen (terminal/terminalKeysDecorator.ts):
    // PageUp/PageDown page the scrollback, Ctrl+F opens the search panel. The alternate screen
    // (less, vim) always keeps them. A missing key reads as on (logic/terminalKeys.ts).
    mobaxTerminalKeys: {
      pageScroll: true,
      searchKey: true,
    },
    // Single global hotkey to open the macro palette. Deep-merged into Tabby's
    // own hotkeys defaults by the config system.
    hotkeys: {
      'mobax-macros:open': ['Ctrl-Space'],
    },
  };
}

/** Wait this long after the last shell output before re-reading /proc cwd. */
export const PROC_FOLLOW_DEBOUNCE_MS = 120;
/** Safety-net poll interval for cwd changes that produce no terminal output. */
export const PROC_FOLLOW_SAFETY_POLL_MS = 4000;
/** Minimum gap between cwd reads over the exec channel. */
export const EXEC_FOLLOW_MIN_INTERVAL_MS = 200;
/** Minimum gap between process scans while the shell is still unidentified. */
export const EXEC_FOLLOW_SCAN_INTERVAL_MS = 5000;
/** If OSC reported a cwd within this window, defer to it and skip /proc. */
export const OSC_DEFER_WINDOW_MS = 1500;
