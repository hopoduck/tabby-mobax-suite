// Pure logic for "connect as another user" (MobaXterm's "login as"): build a throwaway copy of a
// saved profile whose SSH username is overridden, without touching the stored profile.
//
// Tabby's `ProfilesService.launchProfile()` accepts any profile-shaped object (that is how quick
// connect launches an unsaved host), and it only writes the object to `localStorage.recentProfiles`
// — never back into the config — so handing it a modified copy is safe.

/** The duck-typed slice of a profile this module reads/writes (no Tabby imports, per test policy). */
export interface LoginAsProfile {
  type?: string;
  name?: string;
  options?: { user?: string; host?: string; port?: number; password?: string };
}

/**
 * Only SSH profiles have a username to override. Local/serial/telnet rows show the menu item
 * disabled rather than hidden, so the list's context menu keeps a stable shape.
 */
export function supportsLoginAs(profile: LoginAsProfile | null | undefined): boolean {
  return profile?.type === 'ssh' && !!profile.options?.host;
}

/** Username the prompt starts with: the profile's own user (Tabby's SSH default is `root`). */
export function currentUser(profile: LoginAsProfile | null | undefined): string {
  return profile?.options?.user ?? '';
}

/** `host:port` shown under the prompt title as a reminder of what is being connected to. */
export function targetLabel(profile: LoginAsProfile | null | undefined): string {
  const opts = profile?.options;
  if (!opts?.host) {
    return '';
  }
  return `${opts.host}:${opts.port ?? 22}`;
}

/**
 * A detached copy of `profile` connecting as `user`.
 *
 * - `name` is suffixed with the username (when it actually differs) because `newTabParametersForProfile`
 *   passes `profile.name` through as the tab title — so the tab says which account it is.
 * - `id` is deliberately kept: the launched pane still belongs to this saved profile, which is what
 *   the row's live-connection dots (`sessionStatus.ts`) and per-profile macro scopes key on. Nothing
 *   in Tabby writes a launched profile back to config by id.
 * - Auth stays correct on its own: Tabby keys stored SSH passwords by `{user, host, port}`, and the
 *   connection multiplexer keys reused sessions by user too, so another user neither reuses the
 *   original account's password nor its open connection.
 * - `options.password` (the profile's *inline* password field) is the one exception: it is not keyed
 *   by user, and `SSHSession` pushes it as the first `saved-password` auth method, so a copy carrying
 *   it would spend one failed attempt trying the original account's password as the new user (a real
 *   cost where fail2ban/PAM lockout counts failures). Dropped when the user actually changes; Tabby
 *   then falls back to the password stored *for that username* (`populateStoredPasswordsForResolvedUsername`)
 *   or prompts. Key/agent auth is untouched — it is account-independent anyway.
 */
export function profileAsUser<T extends LoginAsProfile>(profile: T, user: string): T {
  const clone = JSON.parse(JSON.stringify(profile)) as T;
  clone.options = { ...clone.options, user };
  if (user !== currentUser(profile)) {
    delete clone.options.password;
    const base = profile.name?.trim();
    clone.name = base ? `${base} (${user})` : `${user}@${profile.options?.host ?? ''}`;
  }
  return clone;
}
