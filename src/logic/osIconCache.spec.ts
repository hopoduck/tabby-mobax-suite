import { describe, it, expect } from 'vitest';
import { forgetOsIcon, osIconFor, OsIconEntry, recordOsIcon } from './osIconCache';

/** `[['p1','ubuntu']]` → cache entries, in the given order. */
function cache(...pairs: Array<[string, string]>): OsIconEntry[] {
  return pairs.map(([profileId, slug]) => ({ profileId, slug }));
}

describe('osIconFor', () => {
  it('returns null for a profile that has never been detected', () => {
    expect(osIconFor(cache(['p1', 'ubuntu']), 'p2')).toBeNull();
  });

  it('returns null for a missing or malformed list', () => {
    expect(osIconFor(null, 'p1')).toBeNull();
    expect(osIconFor(undefined, 'p1')).toBeNull();
    expect(osIconFor('nonsense' as unknown as OsIconEntry[], 'p1')).toBeNull();
  });

  it('reads back a recorded slug', () => {
    expect(osIconFor(recordOsIcon([], 'p1', 'ubuntu'), 'p1')).toBe('ubuntu');
  });

  it('ignores an entry whose slug is not a known OS icon', () => {
    expect(osIconFor(cache(['p1', 'plan9']), 'p1')).toBeNull();
  });

  it('ignores an entry with a blank profile id', () => {
    expect(osIconFor(cache(['', 'ubuntu']), '')).toBeNull();
  });

  it('keeps the first of two entries for the same profile', () => {
    expect(osIconFor(cache(['p1', 'ubuntu'], ['p1', 'debian']), 'p1')).toBe('ubuntu');
  });
});

describe('recordOsIcon', () => {
  it('appends a newly detected profile', () => {
    const out = recordOsIcon(cache(['p1', 'ubuntu']), 'p2', 'debian');
    expect(out).toEqual(cache(['p1', 'ubuntu'], ['p2', 'debian']));
  });

  it('overwrites a profile in place when the server now reports a different distro', () => {
    const out = recordOsIcon(cache(['p1', 'centos'], ['p2', 'debian']), 'p1', 'rockylinux');
    expect(out).toEqual(cache(['p1', 'rockylinux'], ['p2', 'debian']));
  });

  it('rejects a slug with no OS icon, leaving the cache untouched', () => {
    const before = cache(['p1', 'ubuntu']);
    expect(recordOsIcon(before, 'p2', 'plan9')).toEqual(before);
  });

  it('rejects a blank profile id', () => {
    const before = cache(['p1', 'ubuntu']);
    expect(recordOsIcon(before, '  ', 'debian')).toEqual(before);
    expect(recordOsIcon(before, null, 'debian')).toEqual(before);
  });

  it('drops malformed stored entries as it writes', () => {
    const dirty = [{ profileId: 'p1' }, null, { slug: 'ubuntu' }] as unknown as OsIconEntry[];
    expect(recordOsIcon(dirty, 'p2', 'fedora')).toEqual(cache(['p2', 'fedora']));
  });
});

describe('forgetOsIcon', () => {
  it('removes only the named profile', () => {
    const out = forgetOsIcon(cache(['p1', 'ubuntu'], ['p2', 'debian']), 'p1');
    expect(out).toEqual(cache(['p2', 'debian']));
  });

  it('is a no-op for a profile that was never cached', () => {
    expect(forgetOsIcon(cache(['p1', 'ubuntu']), 'p9')).toEqual(cache(['p1', 'ubuntu']));
  });
});
