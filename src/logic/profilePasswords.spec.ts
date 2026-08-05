import { describe, it, expect, vi } from 'vitest';
import {
  needsStoredPassword,
  withInlinePassword,
  withStoredPasswords,
  PasswordProfileLike,
} from './profilePasswords';

// Stands in for Tabby's SSHProfilesService.configDefaults + group/global defaults: a raw profile
// with no user/port resolves to root@…:22, which is the key its remembered password is stored under.
const resolveSshDefaults = (p: PasswordProfileLike): PasswordProfileLike => ({
  ...p,
  options: { user: 'root', port: 22, ...p.options },
});

// Reads options off a profile without the literal-type narrowing the fixtures would otherwise force.
const opts = (p: PasswordProfileLike): Record<string, unknown> =>
  (p.options ?? {}) as Record<string, unknown>;

// Mimics PasswordStorageService: only an exact {user, host, port} match returns a password.
const vault = (entries: { user: string; host: string; port: number; password: string }[]) =>
  vi.fn(async (resolved: PasswordProfileLike) => {
    const o = (resolved.options ?? {}) as Record<string, unknown>;
    const hit = entries.find((e) => e.user === o.user && e.host === o.host && e.port === o.port);
    return hit ? hit.password : null;
  });

describe('needsStoredPassword', () => {
  it('is true for an SSH profile with no inline password', () => {
    const raw = { type: 'ssh', options: { host: 'h' } };
    expect(needsStoredPassword(raw, resolveSshDefaults(raw))).toBe(true);
  });

  it('does not care that the raw profile has no user — that is the case this module exists for', () => {
    const raw = { type: 'ssh', options: { host: 'h' } };
    expect(needsStoredPassword(raw, resolveSshDefaults(raw))).toBe(true);
  });

  it('is false when an inline password is already there', () => {
    const raw = { type: 'ssh', options: { host: 'h', password: 'inline' } };
    expect(needsStoredPassword(raw, resolveSshDefaults(raw))).toBe(false);
  });

  it('is false for non-SSH profiles', () => {
    const raw = { type: 'local', options: { command: 'bash' } };
    expect(needsStoredPassword(raw, resolveSshDefaults(raw))).toBe(false);
  });

  it('is false without a host', () => {
    const raw = { type: 'ssh', options: {} };
    expect(needsStoredPassword(raw, resolveSshDefaults(raw))).toBe(false);
  });

  it('accepts ssh sub-types (quick connect)', () => {
    const raw = { type: 'ssh:custom', options: { host: 'h' } };
    expect(needsStoredPassword(raw, resolveSshDefaults(raw))).toBe(true);
  });
});

describe('withInlinePassword', () => {
  it('writes the password and pins the resolved user when the raw profile has none', () => {
    const raw = { type: 'ssh', name: 'turn', options: { host: 'h', privateKeys: [] } };
    const out = withInlinePassword(raw, resolveSshDefaults(raw), 'secret');
    expect(out.options).toEqual({ host: 'h', privateKeys: [], password: 'secret', user: 'root' });
  });

  it('keeps an explicit user instead of the resolved default', () => {
    const raw = { type: 'ssh', options: { host: 'h', user: 'jboss' } };
    const out = withInlinePassword(raw, resolveSshDefaults(raw), 'secret');
    expect(opts(out).user).toBe('jboss');
  });

  it('does not bake in other resolved defaults (port stays absent)', () => {
    const raw = { type: 'ssh', options: { host: 'h' } };
    const out = withInlinePassword(raw, resolveSshDefaults(raw), 'secret');
    expect(opts(out).port).toBeUndefined();
  });

  it('leaves the source profile untouched', () => {
    const raw = { type: 'ssh', options: { host: 'h' } };
    withInlinePassword(raw, resolveSshDefaults(raw), 'secret');
    expect(raw.options).toEqual({ host: 'h' });
  });
});

describe('withStoredPasswords', () => {
  it('finds the password of a userless profile via the resolved key (the reported bug)', async () => {
    const raw = [{ type: 'ssh', name: 'turn', options: { host: '175.126.148.105', privateKeys: [] } }];
    const load = vault([{ user: 'root', host: '175.126.148.105', port: 22, password: 'pw' }]);
    const out = await withStoredPasswords(raw, resolveSshDefaults, load);
    expect(out[0].options).toEqual({
      host: '175.126.148.105',
      privateKeys: [],
      password: 'pw',
      user: 'root',
    });
  });

  it('would find nothing if the lookup used the raw profile — proves the resolver is what fixes it', async () => {
    const raw = [{ type: 'ssh', options: { host: 'h', privateKeys: [] } }];
    const load = vault([{ user: 'root', host: 'h', port: 22, password: 'pw' }]);
    const out = await withStoredPasswords(raw, (p) => p, load);
    expect(opts(out[0]).password).toBeUndefined();
  });

  it('uses the profile own user when it has one', async () => {
    const raw = [{ type: 'ssh', options: { host: 'h', user: 'jboss', port: 2222 } }];
    const load = vault([
      { user: 'root', host: 'h', port: 22, password: 'wrong' },
      { user: 'jboss', host: 'h', port: 2222, password: 'right' },
    ]);
    const out = await withStoredPasswords(raw, resolveSshDefaults, load);
    expect(opts(out[0]).password).toBe('right');
  });

  it('passes through profiles it skips without calling storage', async () => {
    const inline = { type: 'ssh', options: { host: 'h', password: 'inline' } };
    const local = { type: 'local', options: { command: 'bash' } };
    const load = vault([{ user: 'root', host: 'h', port: 22, password: 'stored' }]);
    const out = await withStoredPasswords([inline, local], resolveSshDefaults, load);
    expect(out[0]).toBe(inline);
    expect(out[1]).toBe(local);
    expect(load).not.toHaveBeenCalled();
  });

  it('passes a profile through when storage has nothing for it', async () => {
    const raw = { type: 'ssh', options: { host: 'nothing-stored' } };
    const out = await withStoredPasswords([raw], resolveSshDefaults, vault([]));
    expect(out[0]).toBe(raw);
  });

  it('degrades to "no password" when the lookup rejects (vault locked)', async () => {
    const raw = { type: 'ssh', options: { host: 'h' } };
    const load = vi.fn(async () => {
      throw new Error('Vault is locked');
    });
    const out = await withStoredPasswords([raw], resolveSshDefaults, load);
    expect(out[0]).toBe(raw);
  });

  it('falls back to the raw profile when the resolver throws', async () => {
    const raw = { type: 'ssh', options: { host: 'h', user: 'jboss', port: 22 } };
    const load = vault([{ user: 'jboss', host: 'h', port: 22, password: 'pw' }]);
    const out = await withStoredPasswords(
      [raw],
      () => {
        throw new Error('no provider for profile');
      },
      load,
    );
    expect(opts(out[0]).password).toBe('pw');
  });

  it('keeps input order', async () => {
    const profiles = [
      { type: 'ssh', name: 'a', options: { host: 'a' } },
      { type: 'local', name: 'b', options: {} },
      { type: 'ssh', name: 'c', options: { host: 'c' } },
    ];
    const out = await withStoredPasswords(profiles, resolveSshDefaults, vault([]));
    expect(out.map((p) => p.name)).toEqual(['a', 'b', 'c']);
  });
});
