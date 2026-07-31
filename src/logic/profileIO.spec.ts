import { describe, it, expect } from 'vitest';
import {
  buildProfileExport,
  buildProfileSubsetExport,
  serializeProfileExport,
  parseProfileImport,
  countProfileConflicts,
  applyProfileImport,
  isProfileParseOk,
  ProfileLike,
  GroupLike,
} from './profileIO';

const profile = (id: string, extra: Partial<ProfileLike> = {}): ProfileLike => ({
  id,
  type: 'ssh',
  name: id,
  options: { host: id + '.example.com', user: 'root' },
  ...extra,
});
const group = (id: string, extra: Partial<GroupLike> = {}): GroupLike => ({
  id,
  name: id.toUpperCase(),
  ...extra,
});
const seqId = (): (() => string) => {
  let n = 0;
  return () => 'gen' + n++;
};

describe('buildProfileExport', () => {
  it('stamps version 1 and carries profiles and groups verbatim', () => {
    const file = buildProfileExport([profile('a', { group: 'g1', color: '#f00' })], [group('g1')]);
    expect(file.version).toBe(1);
    expect(file.profiles).toEqual([
      { id: 'a', type: 'ssh', name: 'a', options: { host: 'a.example.com', user: 'root' }, group: 'g1', color: '#f00' },
    ]);
    expect(file.groups).toEqual([{ id: 'g1', name: 'G1' }]);
  });

  it('copies the top level so later mutation of the source does not leak into the file', () => {
    const p = profile('a');
    const file = buildProfileExport([p], []);
    p.name = 'renamed';
    expect(file.profiles[0].name).toBe('a');
  });
});

describe('buildProfileSubsetExport', () => {
  const profiles = [profile('a', { group: 'g1' }), profile('b', { group: 'g2' }), profile('c')];
  const groups = [group('g1'), group('g2'), group('g3')];

  it('keeps only the requested profiles', () => {
    const file = buildProfileSubsetExport(profiles, groups, ['a', 'c']);
    expect(file.profiles.map((p) => p.id)).toEqual(['a', 'c']);
  });

  it('keeps only the groups those profiles actually sit in', () => {
    const file = buildProfileSubsetExport(profiles, groups, ['a']);
    expect(file.groups.map((g) => g.id)).toEqual(['g1']);
  });

  it('emits no groups when every picked profile is ungrouped', () => {
    const file = buildProfileSubsetExport(profiles, groups, ['c']);
    expect(file.groups).toEqual([]);
  });

  it('ignores ids that do not exist', () => {
    const file = buildProfileSubsetExport(profiles, groups, ['a', 'nope']);
    expect(file.profiles.map((p) => p.id)).toEqual(['a']);
  });
});

describe('parseProfileImport', () => {
  const round = (file: unknown): string => JSON.stringify(file);

  it('reads back what serializeProfileExport wrote', () => {
    const file = buildProfileExport([profile('a', { group: 'g1' })], [group('g1')]);
    const parsed = parseProfileImport(serializeProfileExport(file));
    expect(isProfileParseOk(parsed)).toBe(true);
    if (!isProfileParseOk(parsed)) {
      return;
    }
    expect(parsed.profiles).toEqual(file.profiles);
    expect(parsed.groups).toEqual(file.groups);
    expect(parsed.skipped).toBe(0);
  });

  it('rejects non-JSON', () => {
    const parsed = parseProfileImport('nope');
    expect(isProfileParseOk(parsed)).toBe(false);
  });

  it('rejects an unknown version', () => {
    const parsed = parseProfileImport(round({ version: 2, profiles: [], groups: [] }));
    expect(isProfileParseOk(parsed)).toBe(false);
  });

  it('rejects a file whose profiles/groups are not arrays', () => {
    const parsed = parseProfileImport(round({ version: 1, profiles: {}, groups: [] }));
    expect(isProfileParseOk(parsed)).toBe(false);
  });

  it('skips profiles missing type or name, counting them', () => {
    const parsed = parseProfileImport(
      round({
        version: 1,
        profiles: [profile('a'), { name: 'no type' }, { type: 'ssh' }, 42],
        groups: [],
      }),
    );
    expect(isProfileParseOk(parsed)).toBe(true);
    if (!isProfileParseOk(parsed)) {
      return;
    }
    expect(parsed.profiles.map((p) => p.id)).toEqual(['a']);
    expect(parsed.skipped).toBe(3);
  });

  it('skips groups missing id or name', () => {
    const parsed = parseProfileImport(
      round({ version: 1, profiles: [], groups: [group('g1'), { name: 'no id' }] }),
    );
    expect(isProfileParseOk(parsed)).toBe(true);
    if (!isProfileParseOk(parsed)) {
      return;
    }
    expect(parsed.groups.map((g) => g.id)).toEqual(['g1']);
    expect(parsed.skipped).toBe(1);
  });

  it('drops a blank id / blank group rather than keeping an empty string', () => {
    const parsed = parseProfileImport(
      round({ version: 1, profiles: [{ type: 'ssh', name: 'a', id: '', group: '' }], groups: [] }),
    );
    expect(isProfileParseOk(parsed)).toBe(true);
    if (!isProfileParseOk(parsed)) {
      return;
    }
    expect('id' in parsed.profiles[0]).toBe(false);
    expect('group' in parsed.profiles[0]).toBe(false);
  });

  it('preserves an inline password so a shared file can connect as-is', () => {
    const parsed = parseProfileImport(
      round({
        version: 1,
        profiles: [{ type: 'ssh', name: 'a', options: { host: 'h', user: 'root', password: 'pw' } }],
        groups: [],
      }),
    );
    expect(isProfileParseOk(parsed)).toBe(true);
    if (!isProfileParseOk(parsed)) {
      return;
    }
    expect((parsed.profiles[0].options as { password: string }).password).toBe('pw');
  });
});

describe('countProfileConflicts', () => {
  it('counts id matches across both lists', () => {
    const existing = { profiles: [profile('a'), profile('b')], groups: [group('g1')] };
    const incoming = { profiles: [profile('b'), profile('c')], groups: [group('g1'), group('g2')] };
    expect(countProfileConflicts(existing, incoming)).toBe(2);
  });

  it('does not treat a shared name with a different id as a conflict', () => {
    const existing = { profiles: [profile('a', { name: 'web' })], groups: [] };
    const incoming = { profiles: [profile('b', { name: 'web' })], groups: [] };
    expect(countProfileConflicts(existing, incoming)).toBe(0);
  });
});

describe('applyProfileImport', () => {
  const existing = {
    profiles: [profile('a', { group: 'g1' }), profile('b')],
    groups: [group('g1')],
  };

  it('replace keeps only the incoming set', () => {
    const next = applyProfileImport(
      existing,
      { profiles: [profile('c')], groups: [group('g9')] },
      { mode: 'replace', onConflict: 'overwrite' },
      seqId(),
    );
    expect(next.profiles.map((p) => p.id)).toEqual(['c']);
    expect(next.groups.map((g) => g.id)).toEqual(['g9']);
  });

  it('merge appends new ids and keeps the incoming id (macro scopes stay bound)', () => {
    const next = applyProfileImport(
      existing,
      { profiles: [profile('c')], groups: [] },
      { mode: 'merge', onConflict: 'overwrite' },
      seqId(),
    );
    expect(next.profiles.map((p) => p.id)).toEqual(['a', 'b', 'c']);
  });

  it('merge/overwrite replaces the matching id in place', () => {
    const next = applyProfileImport(
      existing,
      { profiles: [profile('b', { name: 'updated' })], groups: [] },
      { mode: 'merge', onConflict: 'overwrite' },
      seqId(),
    );
    expect(next.profiles.map((p) => p.id)).toEqual(['a', 'b']);
    expect(next.profiles[1].name).toBe('updated');
  });

  it('merge/skip leaves the existing entry untouched', () => {
    const next = applyProfileImport(
      existing,
      { profiles: [profile('b', { name: 'updated' })], groups: [] },
      { mode: 'merge', onConflict: 'skip' },
      seqId(),
    );
    expect(next.profiles[1].name).toBe('b');
  });

  it('gives an id-less incoming profile a fresh id', () => {
    const next = applyProfileImport(
      { profiles: [], groups: [] },
      { profiles: [{ type: 'ssh', name: 'x' }], groups: [] },
      { mode: 'merge', onConflict: 'overwrite' },
      seqId(),
    );
    expect(next.profiles[0].id).toBe('gen0');
  });

  it('drops a group reference that no folder satisfies (row falls to ungrouped)', () => {
    const next = applyProfileImport(
      { profiles: [], groups: [] },
      { profiles: [profile('a', { group: 'missing' })], groups: [] },
      { mode: 'merge', onConflict: 'overwrite' },
      seqId(),
    );
    expect('group' in next.profiles[0]).toBe(false);
  });

  it('keeps a group reference satisfied by an incoming folder', () => {
    const next = applyProfileImport(
      { profiles: [], groups: [] },
      { profiles: [profile('a', { group: 'g5' })], groups: [group('g5')] },
      { mode: 'merge', onConflict: 'overwrite' },
      seqId(),
    );
    expect(next.profiles[0].group).toBe('g5');
  });

  it('replace drops a reference to a folder that only existed locally', () => {
    const next = applyProfileImport(
      existing,
      { profiles: [profile('c', { group: 'g1' })], groups: [] },
      { mode: 'replace', onConflict: 'overwrite' },
      seqId(),
    );
    expect('group' in next.profiles[0]).toBe(false);
  });

  it('does not mutate the existing set', () => {
    const snapshot = JSON.stringify(existing);
    applyProfileImport(
      existing,
      { profiles: [profile('b', { name: 'updated' })], groups: [] },
      { mode: 'merge', onConflict: 'overwrite' },
      seqId(),
    );
    expect(JSON.stringify(existing)).toBe(snapshot);
  });
});
