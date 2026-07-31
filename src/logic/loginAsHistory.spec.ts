import { describe, it, expect } from 'vitest';
import {
  forgetProfile,
  LoginAsHistoryEntry,
  LOGIN_AS_HISTORY_LIMIT,
  recordLoginAs,
  removeLoginAs,
  usersFor,
} from './loginAsHistory';

/** `[['p1','a'], ['p2','b']]` → history entries, in the given (newest-first) order. */
function history(...pairs: Array<[string, string]>): LoginAsHistoryEntry[] {
  return pairs.map(([profileId, user]) => ({ profileId, user }));
}

describe('recordLoginAs', () => {
  it('inserts a new username at the front', () => {
    const out = recordLoginAs(history(['p1', 'deploy']), 'p1', 'ubuntu');
    expect(usersFor(out, 'p1')).toEqual(['ubuntu', 'deploy']);
  });

  it('moves an existing username to the front instead of duplicating it', () => {
    const out = recordLoginAs(history(['p1', 'deploy'], ['p1', 'ubuntu']), 'p1', 'ubuntu');
    expect(usersFor(out, 'p1')).toEqual(['ubuntu', 'deploy']);
  });

  it('trims the username', () => {
    expect(usersFor(recordLoginAs([], 'p1', '  deploy \n'), 'p1')).toEqual(['deploy']);
  });

  it('ignores a blank username or a missing profile id', () => {
    const base = history(['p1', 'deploy']);
    expect(recordLoginAs(base, 'p1', '   ')).toEqual(base);
    expect(recordLoginAs(base, '', 'ubuntu')).toEqual(base);
    expect(recordLoginAs(base, null, 'ubuntu')).toEqual(base);
  });

  it('caps a profile at LOGIN_AS_HISTORY_LIMIT, dropping its oldest entry', () => {
    let out: LoginAsHistoryEntry[] = [];
    for (let i = 0; i < LOGIN_AS_HISTORY_LIMIT; i++) {
      out = recordLoginAs(out, 'p1', `u${i}`);
    }
    expect(usersFor(out, 'p1')).toHaveLength(LOGIN_AS_HISTORY_LIMIT);
    out = recordLoginAs(out, 'p1', 'newest');
    const users = usersFor(out, 'p1');
    expect(users).toHaveLength(LOGIN_AS_HISTORY_LIMIT);
    expect(users[0]).toBe('newest');
    expect(users).not.toContain('u0');
  });

  it('caps per profile, not globally', () => {
    let out: LoginAsHistoryEntry[] = [{ profileId: 'p2', user: 'keepme' }];
    for (let i = 0; i <= LOGIN_AS_HISTORY_LIMIT; i++) {
      out = recordLoginAs(out, 'p1', `u${i}`);
    }
    expect(usersFor(out, 'p2')).toEqual(['keepme']);
  });

  it('does not mutate the input array', () => {
    const source = history(['p1', 'deploy']);
    recordLoginAs(source, 'p1', 'ubuntu');
    expect(source).toEqual(history(['p1', 'deploy']));
  });
});

describe('usersFor', () => {
  it('returns only the given profile, newest first', () => {
    const h = history(['p1', 'a'], ['p2', 'x'], ['p1', 'b']);
    expect(usersFor(h, 'p1')).toEqual(['a', 'b']);
  });

  it("excludes the profile's own current username", () => {
    const h = history(['p1', 'deploy'], ['p1', 'root']);
    expect(usersFor(h, 'p1', 'root')).toEqual(['deploy']);
  });

  it('returns an empty list for an unknown or missing profile id', () => {
    const h = history(['p1', 'deploy']);
    expect(usersFor(h, 'nope')).toEqual([]);
    expect(usersFor(h, '')).toEqual([]);
    expect(usersFor(h, null)).toEqual([]);
  });

  it('tolerates a missing or malformed stored history', () => {
    expect(usersFor(null, 'p1')).toEqual([]);
    expect(usersFor(undefined, 'p1')).toEqual([]);
    const junk = [
      null,
      { profileId: 'p1' },
      { profileId: 'p1', user: '  ' },
      { profileId: 'p1', user: 'ok' },
      { profileId: 'p1', user: 'ok' },
    ] as unknown as LoginAsHistoryEntry[];
    expect(usersFor(junk, 'p1')).toEqual(['ok']);
  });
});

describe('removeLoginAs', () => {
  it('drops only the matching entry', () => {
    const h = history(['p1', 'a'], ['p1', 'b'], ['p2', 'a']);
    const out = removeLoginAs(h, 'p1', 'a');
    expect(usersFor(out, 'p1')).toEqual(['b']);
    expect(usersFor(out, 'p2')).toEqual(['a']);
  });

  it('is a no-op for an entry that is not there', () => {
    const h = history(['p1', 'a']);
    expect(removeLoginAs(h, 'p1', 'zzz')).toEqual(h);
  });
});

describe('forgetProfile', () => {
  it('drops every entry of one profile and keeps the others', () => {
    const h = history(['p1', 'a'], ['p2', 'x'], ['p1', 'b']);
    const out = forgetProfile(h, 'p1');
    expect(usersFor(out, 'p1')).toEqual([]);
    expect(usersFor(out, 'p2')).toEqual(['x']);
  });
});
