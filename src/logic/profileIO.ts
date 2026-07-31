// Pure, dependency-free import/export logic for profiles + profile groups (no Angular/Tabby
// imports) so it is unit-testable without Electron. Mirrors logic/macroIO.ts and the test policy
// in CLAUDE.md.
//
// The shapes here are deliberately structural rather than Tabby's `PartialProfile<Profile>` /
// `PartialProfileGroup<ProfileGroup>`: this file must not import tabby-core, and every field
// beyond id/name/group is passed through verbatim anyway (options, icon, color, type, defaults…),
// so an index signature carries them without this module having to know what they are.

export interface ProfileLike {
  id?: string;
  type?: string;
  name?: string;
  /** id of the owning group (folder); absent = ungrouped. */
  group?: string;
  [key: string]: unknown;
}

export interface GroupLike {
  id?: string;
  name?: string;
  [key: string]: unknown;
}

export interface ProfileExportFile {
  version: 1;
  profiles: ProfileLike[];
  groups: GroupLike[];
}

export interface ProfileSet {
  profiles: ProfileLike[];
  groups: GroupLike[];
}

export type ImportMode = 'replace' | 'merge';
export type ConflictPolicy = 'overwrite' | 'skip';

export interface ImportOptions {
  mode: ImportMode;
  onConflict: ConflictPolicy;
}

export interface ParseOk {
  ok: true;
  profiles: ProfileLike[];
  groups: GroupLike[];
  skipped: number;
}
export interface ParseError {
  ok: false;
  error: string;
}
export type ParseResult = ParseOk | ParseError;

// Explicit type guard, for the same reason as macroIO's: this project's tsconfig has
// strictNullChecks:false, which disables control-flow narrowing on a boolean discriminant.
export function isProfileParseOk(result: ParseResult): result is ParseOk {
  return result.ok;
}

/**
 * Everything, as one file. Profiles and groups are copied shallowly — callers hand us the
 * already-cloned config data (`getProfiles({ clone: true })`), and JSON.stringify walks the rest.
 */
export function buildProfileExport(profiles: ProfileLike[], groups: GroupLike[]): ProfileExportFile {
  return {
    version: 1,
    profiles: profiles.map((p) => ({ ...p })),
    groups: groups.map((g) => ({ ...g })),
  };
}

/**
 * A subset export: the profiles whose ids are listed, plus only the groups those profiles actually
 * sit in. Carrying unrelated folders would create empty folders on the importing machine.
 */
export function buildProfileSubsetExport(
  profiles: ProfileLike[],
  groups: GroupLike[],
  profileIds: Iterable<string>,
): ProfileExportFile {
  const wanted = new Set(profileIds);
  const picked = profiles.filter((p) => p.id && wanted.has(p.id));
  const used = new Set(picked.map((p) => p.group).filter((g): g is string => !!g));
  return buildProfileExport(
    picked,
    groups.filter((g) => g.id && used.has(g.id)),
  );
}

export function serializeProfileExport(file: ProfileExportFile): string {
  return JSON.stringify(file, null, 2) + '\n';
}

// A profile is only usable if Tabby can resolve a provider for it, which needs `type`; `name` is
// what the list renders. Anything else (options, icon, color, group…) rides along untouched.
function sanitizeProfile(item: unknown): ProfileLike | null {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) {
    return null;
  }
  const o = item as Record<string, unknown>;
  if (typeof o.type !== 'string' || !o.type || typeof o.name !== 'string') {
    return null;
  }
  const out: ProfileLike = { ...o, type: o.type, name: o.name };
  if (typeof o.id === 'string' && o.id) {
    out.id = o.id;
  } else {
    delete out.id;
  }
  if (typeof o.group === 'string' && o.group) {
    out.group = o.group;
  } else {
    delete out.group;
  }
  return out;
}

function sanitizeGroup(item: unknown): GroupLike | null {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) {
    return null;
  }
  const o = item as Record<string, unknown>;
  if (typeof o.id !== 'string' || !o.id || typeof o.name !== 'string') {
    return null;
  }
  return { ...o, id: o.id, name: o.name };
}

export function parseProfileImport(text: string): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: 'JSON 형식이 아닙니다.' };
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return { ok: false, error: '잘못된 파일 형식입니다.' };
  }
  const obj = data as Record<string, unknown>;
  if (obj.version !== 1) {
    return { ok: false, error: '지원하지 않는 버전입니다: ' + String(obj.version) };
  }
  if (!Array.isArray(obj.profiles) || !Array.isArray(obj.groups)) {
    return { ok: false, error: 'profiles / groups 항목이 배열이 아닙니다.' };
  }
  let skipped = 0;
  const profiles: ProfileLike[] = [];
  for (const item of obj.profiles) {
    const p = sanitizeProfile(item);
    if (p) {
      profiles.push(p);
    } else {
      skipped++;
    }
  }
  const groups: GroupLike[] = [];
  for (const item of obj.groups) {
    const g = sanitizeGroup(item);
    if (g) {
      groups.push(g);
    } else {
      skipped++;
    }
  }
  return { ok: true, profiles, groups, skipped };
}

/**
 * How many incoming items already exist locally. Keyed on **id**, not name: profile names are free
 * to repeat (two "web" rows in different folders are two different servers), while the id is what
 * macro scopes and login-as history are bound to — so an id match is the only thing that genuinely
 * means "the same entry".
 */
export function countProfileConflicts(existing: ProfileSet, incoming: ProfileSet): number {
  const pIds = new Set(existing.profiles.map((p) => p.id).filter(Boolean));
  const gIds = new Set(existing.groups.map((g) => g.id).filter(Boolean));
  let n = 0;
  for (const p of incoming.profiles) {
    if (p.id && pIds.has(p.id)) {
      n++;
    }
  }
  for (const g of incoming.groups) {
    if (g.id && gIds.has(g.id)) {
      n++;
    }
  }
  return n;
}

/**
 * Merge/replace one id-keyed list. Unlike macroIO's mergeList, incoming ids are **kept** — the id
 * is the profile's identity across machines (macro scopes reference it), so re-stamping every
 * import would orphan those bindings and turn a re-import into a pile of duplicates. An item that
 * arrives without an id gets a fresh one.
 */
function mergeById<T extends { id?: string }>(
  existing: T[],
  incoming: T[],
  opts: ImportOptions,
  makeId: () => string,
): T[] {
  const fresh = incoming.map((it) => ({ ...it, id: it.id || makeId() }));
  if (opts.mode === 'replace') {
    return fresh;
  }
  const result: T[] = existing.map((it) => ({ ...it }));
  const indexById = new Map<string, number>();
  result.forEach((it, i) => {
    if (it.id) {
      indexById.set(it.id, i);
    }
  });
  for (const it of fresh) {
    const idx = it.id === undefined ? undefined : indexById.get(it.id);
    if (idx === undefined) {
      result.push(it);
      if (it.id) {
        indexById.set(it.id, result.length - 1);
      }
    } else if (opts.onConflict === 'overwrite') {
      result[idx] = it;
    }
    // skip: leave the existing entry untouched
  }
  return result;
}

/** Drop `group` references that point at a folder no longer present — those rows fall to 미분류. */
function dropDanglingGroups(profiles: ProfileLike[], groups: GroupLike[]): ProfileLike[] {
  const ids = new Set(groups.map((g) => g.id).filter(Boolean));
  return profiles.map((p) => {
    if (!p.group || ids.has(p.group)) {
      return p;
    }
    const copy = { ...p };
    delete copy.group;
    return copy;
  });
}

export function applyProfileImport(
  existing: ProfileSet,
  incoming: ProfileSet,
  opts: ImportOptions,
  makeId: () => string,
): ProfileSet {
  const groups = mergeById(existing.groups, incoming.groups, opts, makeId);
  const profiles = mergeById(existing.profiles, incoming.profiles, opts, makeId);
  return { groups, profiles: dropDanglingGroups(profiles, groups) };
}
