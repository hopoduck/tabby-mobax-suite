import { describe, it, expect } from 'vitest';
import {
  currentUser,
  LoginAsProfile,
  profileAsUser,
  supportsLoginAs,
  targetLabel,
} from './loginAs';

const sshProfile = {
  id: 'p1',
  type: 'ssh',
  name: '웹서버',
  group: 'g1',
  options: { user: 'root', host: '10.0.0.5', port: 2222 },
};

describe('supportsLoginAs', () => {
  it('accepts an SSH profile with a host', () => {
    expect(supportsLoginAs(sshProfile)).toBe(true);
  });

  it('rejects non-SSH profiles and hostless ones', () => {
    expect(supportsLoginAs({ type: 'local', name: 'shell' })).toBe(false);
    expect(supportsLoginAs({ type: 'ssh', options: {} })).toBe(false);
    expect(supportsLoginAs(null)).toBe(false);
  });
});

describe('currentUser / targetLabel', () => {
  it('reads the profile user, empty when unset', () => {
    expect(currentUser(sshProfile)).toBe('root');
    expect(currentUser({ type: 'ssh', options: { host: 'h' } })).toBe('');
  });

  it('labels host:port, defaulting the port to 22', () => {
    expect(targetLabel(sshProfile)).toBe('10.0.0.5:2222');
    expect(targetLabel({ type: 'ssh', options: { host: 'h' } })).toBe('h:22');
    expect(targetLabel({ type: 'local' })).toBe('');
  });
});

describe('profileAsUser', () => {
  it('overrides the user and suffixes the name', () => {
    const out = profileAsUser(sshProfile, 'deploy');
    expect(out.options.user).toBe('deploy');
    expect(out.name).toBe('웹서버 (deploy)');
  });

  it('keeps the id and the rest of the options', () => {
    const out = profileAsUser(sshProfile, 'deploy');
    expect(out.id).toBe('p1');
    expect(out.group).toBe('g1');
    expect(out.options.host).toBe('10.0.0.5');
    expect(out.options.port).toBe(2222);
  });

  it('leaves the name alone when the user is unchanged', () => {
    expect(profileAsUser(sshProfile, 'root').name).toBe('웹서버');
  });

  it('falls back to user@host when the profile has no name', () => {
    const unnamed: LoginAsProfile = { type: 'ssh', options: { user: 'root', host: 'h' } };
    const out = profileAsUser(unnamed, 'deploy');
    expect(out.name).toBe('deploy@h');
  });

  it('drops the inline password so the original account password is not tried', () => {
    const withPassword = { ...sshProfile, options: { ...sshProfile.options, password: 's3cret' } };
    expect(profileAsUser(withPassword, 'deploy').options.password).toBeUndefined();
  });

  it('keeps the inline password when the user is unchanged', () => {
    const withPassword = { ...sshProfile, options: { ...sshProfile.options, password: 's3cret' } };
    expect(profileAsUser(withPassword, 'root').options.password).toBe('s3cret');
  });

  it('does not mutate the source profile', () => {
    const source = JSON.parse(JSON.stringify(sshProfile));
    profileAsUser(source, 'deploy');
    expect(source).toEqual(sshProfile);
  });
});
