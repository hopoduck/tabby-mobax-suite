// Pure logic for the per-profile OS-icon cache: the distro detected the last time a saved profile
// was connected, so the Sessions list can show that server's logo even while it is offline.
//
// Shape mirrors `mobaxLoginAs.history` — a flat array of `{ profileId, slug }` rather than a
// `{ [profileId]: slug }` map — because `ConfigService.store` is a ConfigProxy whose object-valued
// keys are getter-only: replacing a whole array leaf (`Object.assign(store.mobaxOsIcons, { list })`)
// is the pattern `mobaxMacros.list` already proves, while deleting a key out of a nested object is
// an unverified path. Order is insertion order and carries no meaning (one entry per profile).
//
// A slug is only ever stored if `OS_ICONS` can actually render it, so the read side never has to
// guard against a stale name left by an older build or a hand-edited config file.

import { OS_ICONS } from './osIcons';

export interface OsIconEntry {
  profileId: string;
  /** Key into OS_ICONS, as produced by `osIconSlug()`. */
  slug: string;
}

/**
 * Drop malformed / unrenderable / duplicate entries. The config file is user-editable and may also
 * carry entries written by an older build, so every read and write goes through this rather than
 * trusting the stored shape. First entry wins per profile.
 */
function sanitize(list: readonly OsIconEntry[] | null | undefined): OsIconEntry[] {
  if (!Array.isArray(list)) {
    return [];
  }
  const out: OsIconEntry[] = [];
  const seen = new Set<string>();
  for (const raw of list) {
    const profileId = typeof raw?.profileId === 'string' ? raw.profileId.trim() : '';
    const slug = typeof raw?.slug === 'string' ? raw.slug.trim() : '';
    if (!profileId || !slug || !OS_ICONS[slug] || seen.has(profileId)) {
      continue;
    }
    seen.add(profileId);
    out.push({ profileId, slug });
  }
  return out;
}

/** The detected OS-icon slug for `profileId`, or null when it has never been detected. */
export function osIconFor(
  list: readonly OsIconEntry[] | null | undefined,
  profileId: string | null | undefined,
): string | null {
  const id = (profileId ?? '').trim();
  if (!id) {
    return null;
  }
  return sanitize(list).find((entry) => entry.profileId === id)?.slug ?? null;
}

/**
 * Record `slug` as `profileId`'s detected OS, overwriting any previous value **in place** so a
 * rebuilt or upgraded server changes its logo without reshuffling the list. An unknown slug or a
 * blank id is ignored (the caller keeps whatever was already there).
 */
export function recordOsIcon(
  list: readonly OsIconEntry[] | null | undefined,
  profileId: string | null | undefined,
  slug: string | null | undefined,
): OsIconEntry[] {
  const clean = sanitize(list);
  const id = (profileId ?? '').trim();
  const name = (slug ?? '').trim();
  if (!id || !name || !OS_ICONS[name]) {
    return clean;
  }
  const at = clean.findIndex((entry) => entry.profileId === id);
  if (at < 0) {
    return [...clean, { profileId: id, slug: name }];
  }
  const out = [...clean];
  out[at] = { profileId: id, slug: name };
  return out;
}

/** Forget a profile's detected OS — called when the profile itself is deleted, so no orphans remain. */
export function forgetOsIcon(
  list: readonly OsIconEntry[] | null | undefined,
  profileId: string | null | undefined,
): OsIconEntry[] {
  const id = (profileId ?? '').trim();
  return sanitize(list).filter((entry) => entry.profileId !== id);
}
