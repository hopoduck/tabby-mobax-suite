// Pure, dependency-free logic for pulling each SSH profile's remembered password into
// `options.password` at export time (no Angular/Tabby imports, so it is unit-testable).
//
// Why a *resolved* profile is needed — the whole point of this module:
// Tabby stores remembered SSH passwords keyed by `{ user, host, port }` (vault) or
// `ssh@host[:port]` + account (keytar), and it resolves that key from the profile's **effective**
// options, i.e. after `SSHProfilesService.configDefaults` (`user: 'root'`, `port: 22`) and the
// group/global defaults are merged in. A raw `config.store.profiles` entry frequently carries
// neither `user` nor `port` — the profile edit dialog shows "root" and "저장된 비밀번호가 있습니다"
// purely from those defaults. Looking the password up against the raw entry therefore misses it
// (wrong key, or no account at all), which is exactly how profiles like a userless `[live] …` row
// exported with no password and prompted again after import.
//
// So: resolve for the *lookup*, but write the result onto the *raw* profile, so the exported file
// stays a faithful copy of what is stored rather than a snapshot of this machine's defaults.

export interface PasswordProfileLike {
  type?: string;
  options?: Record<string, unknown>;
  [key: string]: unknown;
}

/** Merges provider/group/global defaults into a profile, the way Tabby resolves it for storage lookups. */
export type ProfileResolver = (profile: PasswordProfileLike) => PasswordProfileLike;

/** Reads the remembered password for an already-resolved profile (vault / OS credential store). */
export type PasswordLoader = (resolved: PasswordProfileLike) => Promise<string | null>;

function optionsOf(profile: PasswordProfileLike): Record<string, unknown> {
  const options = profile?.options;
  return typeof options === 'object' && options !== null ? (options as Record<string, unknown>) : {};
}

function nonEmptyString(value: unknown): string {
  return typeof value === 'string' && value ? value : '';
}

/**
 * Should we go to password storage for this profile?
 *
 * - non-SSH profiles have no SSH password (a `local` shell, a serial port…)
 * - a profile that already carries an inline `options.password` keeps it — the inline field is what
 *   the connection actually uses, so storage would at best duplicate it
 * - without a host there is no storage key to build
 *
 * Note there is deliberately **no** `user` condition: a missing user is the normal case that this
 * module exists to handle, and the resolved profile supplies it.
 */
export function needsStoredPassword(raw: PasswordProfileLike, resolved: PasswordProfileLike): boolean {
  if (!nonEmptyString(raw?.type).startsWith('ssh')) {
    return false;
  }
  if (nonEmptyString(optionsOf(raw).password)) {
    return false;
  }
  return !!nonEmptyString(optionsOf(resolved).host);
}

/**
 * Copy of `raw` carrying the looked-up password. The username the password was stored under is
 * pinned alongside it when the raw profile has none: the pair is only meaningful together, and the
 * importing machine would otherwise re-derive the user from *its* defaults, which can differ.
 * Everything else stays exactly as it was stored.
 */
export function withInlinePassword<T extends PasswordProfileLike>(
  raw: T,
  resolved: PasswordProfileLike,
  password: string,
): T {
  const options: Record<string, unknown> = { ...optionsOf(raw), password };
  const user = nonEmptyString(optionsOf(resolved).user);
  if (!nonEmptyString(options.user) && user) {
    options.user = user;
  }
  return { ...raw, options };
}

/**
 * Inline every remembered password we can reach. Profiles we skip — and lookups that fail (vault
 * locked, keytar unavailable, resolver blowing up) — are passed through untouched, so a partial
 * failure degrades to "exported without that password" rather than a failed export.
 */
export async function withStoredPasswords<T extends PasswordProfileLike>(
  profiles: T[],
  resolve: ProfileResolver,
  load: PasswordLoader,
): Promise<T[]> {
  const out: T[] = [];
  for (const raw of profiles) {
    let resolved: PasswordProfileLike;
    try {
      resolved = resolve(raw) ?? raw;
    } catch {
      resolved = raw;
    }
    if (!needsStoredPassword(raw, resolved)) {
      out.push(raw);
      continue;
    }
    const password = await load(resolved).catch(() => null);
    out.push(password ? withInlinePassword(raw, resolved, password) : raw);
  }
  return out;
}
