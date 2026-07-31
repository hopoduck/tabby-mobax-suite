// Pure logic for the "다른 사용자로 접속" (login as) username history — the usernames a saved
// profile has been launched as, so they can be re-launched from the row's context-menu submenu.
//
// Shape: a flat MRU array of `{ profileId, user }`, newest first — NOT a `{ [profileId]: string[] }`
// map. `ConfigService.store` is a ConfigProxy where object-valued keys are getter-only and deleting
// a key out of a nested object is an unverified path, whereas replacing a whole array leaf
// (`Object.assign(store.mobaxLoginAs, { history })`) is the pattern `mobaxMacros.list` already
// proves. Global array order doubles as each profile's MRU order, so `usersFor` is a plain filter.
//
// Usernames only — no passwords or keys are ever stored here.

export interface LoginAsHistoryEntry {
  profileId: string;
  user: string;
}

/** Per-profile cap; that profile's oldest entries fall off once it is exceeded. */
export const LOGIN_AS_HISTORY_LIMIT = 8;

/** Dedupe key. JSON-encoding the pair sidesteps any separator character appearing in either half. */
function entryKey(profileId: string, user: string): string {
  return JSON.stringify([profileId, user]);
}

/**
 * Drop malformed / duplicate entries. The config file is user-editable and may also carry entries
 * written by an older build, so every read goes through this rather than trusting the stored shape.
 */
function sanitize(
  history: readonly LoginAsHistoryEntry[] | null | undefined,
): LoginAsHistoryEntry[] {
  if (!Array.isArray(history)) {
    return [];
  }
  const out: LoginAsHistoryEntry[] = [];
  const seen = new Set<string>();
  for (const raw of history) {
    const profileId = typeof raw?.profileId === 'string' ? raw.profileId.trim() : '';
    const user = typeof raw?.user === 'string' ? raw.user.trim() : '';
    if (!profileId || !user) {
      continue;
    }
    const key = entryKey(profileId, user);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    out.push({ profileId, user });
  }
  return out;
}

/** Keep only the newest LOGIN_AS_HISTORY_LIMIT entries of `profileId`; other profiles pass through. */
function capProfile(entries: LoginAsHistoryEntry[], profileId: string): LoginAsHistoryEntry[] {
  let kept = 0;
  return entries.filter((entry) => {
    if (entry.profileId !== profileId) {
      return true;
    }
    kept += 1;
    return kept <= LOGIN_AS_HISTORY_LIMIT;
  });
}

/**
 * Move `user` to the front of `profileId`'s history (inserting it if new) and re-apply the cap.
 *
 * Recorded at *launch* time, not on a successful connection: `launchProfile()` resolves when the
 * tab is created, before SSH authenticates, so a typo'd username lands here too — which is exactly
 * why `removeLoginAs` exists and the prompt offers a per-entry delete.
 */
export function recordLoginAs(
  history: readonly LoginAsHistoryEntry[] | null | undefined,
  profileId: string | null | undefined,
  user: string | null | undefined,
): LoginAsHistoryEntry[] {
  const clean = sanitize(history);
  const id = (profileId ?? '').trim();
  const name = (user ?? '').trim();
  if (!id || !name) {
    return clean;
  }
  const rest = clean.filter((entry) => !(entry.profileId === id && entry.user === name));
  return capProfile([{ profileId: id, user: name }, ...rest], id);
}

/**
 * Usernames previously used for `profileId`, newest first.
 *
 * `excludeUser` (the profile's *current* username) is filtered here at read time rather than being
 * kept out at write time: changing the saved profile's user later then drops that name from the
 * menu automatically — "다른 사용자" should never offer the account the row already connects as —
 * and changing it back brings the entry straight back.
 */
export function usersFor(
  history: readonly LoginAsHistoryEntry[] | null | undefined,
  profileId: string | null | undefined,
  excludeUser?: string | null,
): string[] {
  const id = (profileId ?? '').trim();
  if (!id) {
    return [];
  }
  const skip = (excludeUser ?? '').trim();
  return sanitize(history)
    .filter((entry) => entry.profileId === id && entry.user !== skip)
    .map((entry) => entry.user);
}

/** Forget one username for one profile (the prompt's per-row × button). */
export function removeLoginAs(
  history: readonly LoginAsHistoryEntry[] | null | undefined,
  profileId: string | null | undefined,
  user: string | null | undefined,
): LoginAsHistoryEntry[] {
  const id = (profileId ?? '').trim();
  const name = (user ?? '').trim();
  return sanitize(history).filter((entry) => !(entry.profileId === id && entry.user === name));
}

/** Forget a whole profile's history — called when the profile itself is deleted, so no orphans remain. */
export function forgetProfile(
  history: readonly LoginAsHistoryEntry[] | null | undefined,
  profileId: string | null | undefined,
): LoginAsHistoryEntry[] {
  const id = (profileId ?? '').trim();
  return sanitize(history).filter((entry) => entry.profileId !== id);
}
