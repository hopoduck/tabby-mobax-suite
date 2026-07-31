import { Injector } from '@angular/core';

/**
 * Thin bridge to the host's `PasswordStorageService` (`tabby-ssh`), used by the profile export to
 * pull a profile's saved SSH password out of storage and inline it into the exported file.
 *
 * It is reached by a runtime `nodeRequire` for the same reason as the profile modals in
 * `hostProfileModals.ts`: the class exists at runtime (the app's own `tabby-ssh/src/index.ts`
 * exports it), but our pinned build-time typings (`tabby-ssh@1.0.231-nightly.0`) export only
 * `SFTPFile` / `SFTPSession` / `SFTPPanelComponent` and the api barrel, so a plain
 * `import { PasswordStorageService } from 'tabby-ssh'` fails to type-check.
 *
 * Why this is needed at all: Tabby does **not** keep "remembered" SSH passwords on the profile.
 * `PasswordStorageService` puts them in the vault (when enabled) or the OS credential store
 * (keytar), keyed by user/host/port — so a plain dump of `config.store.profiles` carries no
 * password. Reading it back here is what makes an exported file usable on someone else's machine.
 *
 * The import side needs no counterpart: the password travels as `options.password`, which
 * `SSHSession.buildAuthMethods` offers as a `saved-password` method directly.
 */

/** The one method we call. Named to match the running service. */
interface PasswordStorageLike {
  loadPassword(profile: unknown): Promise<string | null>;
}

type ServiceClass = new (...args: never[]) => unknown;

function hostSshModule(): Record<string, unknown> | null {
  const nodeRequire = (window as unknown as { nodeRequire?: (id: string) => unknown }).nodeRequire;
  if (!nodeRequire) {
    return null;
  }
  try {
    return nodeRequire('tabby-ssh') as Record<string, unknown>;
  } catch {
    // tabby-ssh is a built-in plugin, so this should not happen — but a missing/renamed module
    // must degrade to "no stored passwords in the export", never a thrown error.
    return null;
  }
}

/**
 * Resolve the singleton via Angular DI (the service is `providedIn: 'root'`, and the host owns the
 * root injector our plugin shares). Returns null when the class or the instance can't be reached.
 */
export function hostPasswordStorage(injector: Injector): PasswordStorageLike | null {
  const cls = hostSshModule()?.['PasswordStorageService'];
  if (typeof cls !== 'function') {
    return null;
  }
  try {
    return injector.get(cls as ServiceClass) as unknown as PasswordStorageLike;
  } catch {
    return null;
  }
}
