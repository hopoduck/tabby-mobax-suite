// Pure, dependency-free macro logic (no Angular/Tabby imports) so it is unit-testable
// without Electron. Mirrors the test policy in CLAUDE.md.

export type MacroKey =
  | 'ctrl-c'
  | 'ctrl-d'
  | 'ctrl-z'
  | 'ctrl-l'
  | 'tab'
  | 'esc'
  | 'enter'
  | 'up'
  | 'down'
  | 'left'
  | 'right';

export interface CommandStep {
  id: string;
  type: 'command';
  text: string;
  enter: boolean;
  delayMs: number;
}

export interface KeyStep {
  id: string;
  type: 'key';
  key: MacroKey;
  delayMs: number;
}

export type MacroStep = CommandStep | KeyStep;

export interface Macro {
  id: string;
  name: string;
  steps: MacroStep[];
  // Scope: absent/null = global (available in every session); otherwise bound to the saved
  // profile with this id (available only when that profile's session is focused).
  profileId?: string | null;
}

// Raw bytes written to the PTY. Enter in a terminal is CR (\r), not LF.
export const KEY_SEQUENCES: Record<MacroKey, string> = {
  enter: '\r',
  'ctrl-c': '\x03',
  'ctrl-d': '\x04',
  'ctrl-z': '\x1a',
  'ctrl-l': '\x0c',
  tab: '\t',
  esc: '\x1b',
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  left: '\x1b[D',
};

export function stepToBytes(step: MacroStep): string {
  if (step.type === 'command') {
    return step.text + (step.enter ? '\r' : '');
  }
  return KEY_SEQUENCES[step.key] ?? '';
}

export interface MacroRunHooks {
  send: (data: string) => void;
  sleep: (ms: number) => Promise<void>;
}

// Sequential typing with inter-step delays. send/sleep are injected so this stays
// pure and unit-testable (no setTimeout, no Tabby session).
export async function runMacro(steps: MacroStep[], hooks: MacroRunHooks): Promise<void> {
  for (const step of steps) {
    hooks.send(stepToBytes(step));
    if (step.delayMs > 0) {
      await hooks.sleep(step.delayMs);
    }
  }
}

export function filterMacros(query: string, list: Macro[]): Macro[] {
  const q = query.trim().toLowerCase();
  if (!q) {
    return list;
  }
  return list.filter((m) => m.name.toLowerCase().includes(q));
}

// Macros visible/runnable for the active session: globals (no profileId) always, scoped ones
// only when the active scope key (saved-profile id or quick:<device> — see activeScopeKey)
// matches. Order preserved so reordering in the tab is respected.
export function macrosForProfile(list: Macro[], activeScopeKey: string | null): Macro[] {
  return list.filter((m) => !m.profileId || m.profileId === activeScopeKey);
}

// The macros tab renders a filtered subset (view) of the full list. CDK drop gives indices within
// that view, but the full list is what gets persisted — so map the drop back onto the full list,
// relocating the dragged item next to the visible neighbor it was dropped onto and leaving items
// not in the view exactly where they were. Returns a new array (never mutates full).
export function applyVisibleReorder<T>(
  full: T[],
  view: T[],
  fromVisible: number,
  toVisible: number,
): T[] {
  const result = full.slice();
  if (fromVisible === toVisible) {
    return result;
  }
  const moved = view[fromVisible];
  const target = view[toVisible];
  const fromFull = result.indexOf(moved);
  if (fromFull < 0 || moved === target) {
    return result;
  }
  result.splice(fromFull, 1);
  const targetIdx = result.indexOf(target);
  if (targetIdx < 0) {
    return full.slice();
  }
  // Moving down → insert after the target; moving up → insert before it.
  result.splice(toVisible > fromVisible ? targetIdx + 1 : targetIdx, 0, moved);
  return result;
}

// Name for a duplicated macro: "배포" → "배포 (복사본)", and when that is taken,
// "배포 (복사본 2)", "배포 (복사본 3)"… Duplicating a copy strips the existing suffix first so
// names never nest ("배포 (복사본) (복사본)"), which also means a copy of a copy reuses the base.
const COPY_SUFFIX_RE = / \(복사본(?: \d+)?\)$/;

export function copyMacroName(name: string, existingNames: string[]): string {
  const base = name.replace(COPY_SUFFIX_RE, '') || name;
  const taken = new Set(existingNames);
  let candidate = `${base} (복사본)`;
  // At most existingNames.length candidates can be taken, so this always terminates.
  for (let n = 2; taken.has(candidate); n++) {
    candidate = `${base} (복사본 ${n})`;
  }
  return candidate;
}

// Deep copy of a macro with fresh ids (macro + every step, so nothing is shared with the
// original) and a non-colliding name. makeId is injected to keep this pure/testable.
export function duplicateMacro(m: Macro, existingNames: string[], makeId: () => string): Macro {
  return {
    id: makeId(),
    name: copyMacroName(m.name, existingNames),
    profileId: m.profileId ?? null,
    steps: m.steps.map((s) => ({ ...s, id: makeId() })),
  };
}

// Duck-typed terminal leaf: any BaseTerminalTabComponent (SSH or local) exposes
// sendInput(); session.open guards against typing into a not-yet-connected shell.
// `frontend` is the tab's Frontend (xterm) — the only thing that owns DOM focus.
export interface TerminalLeafLike {
  sendInput?: (data: string) => void;
  session?: { open?: boolean } | null;
  frontend?: { focus?: () => void } | null;
}

export function isTerminalLeaf(leaf: TerminalLeafLike | null | undefined): boolean {
  return typeof leaf?.sendInput === 'function' && leaf?.session?.open === true;
}

/**
 * Hand DOM focus back to the terminal. Sending a macro only pushes bytes into the session —
 * the keyboard focus stays wherever the UI that triggered it lives (the palette's search input,
 * a macro row), so without this the user has to click the terminal before they can type again.
 * Mirrors what Tabby itself does on tab focus (`baseTerminalTab` → `frontend.focus()`), and
 * XTermFrontend.focus() defers by a tick, so calling it while an overlay is still mounted is
 * safe — the focus lands after Angular has torn the overlay down.
 *
 * Deliberately not gated on `isTerminalLeaf`: a still-connecting terminal should be focusable
 * too. No frontend (settings tab, welcome tab, split not laid out yet) = silent no-op.
 */
export function focusTerminalLeaf(leaf: TerminalLeafLike | null | undefined): boolean {
  const focus = leaf?.frontend?.focus;
  if (typeof focus !== 'function') {
    return false;
  }
  focus.call(leaf!.frontend);
  return true;
}
