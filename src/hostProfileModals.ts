import { NgbModal } from '@ng-bootstrap/ng-bootstrap';
import {
  PartialProfile,
  PartialProfileGroup,
  Profile,
  ProfileGroup,
  ProfileProvider,
  ProfilesService,
} from 'tabby-core';

/**
 * Thin bridge to the two profile-editing modals that live in the host's `tabby-settings` plugin
 * (`EditProfileModalComponent`, `EditProfileGroupModalComponent`), so the sessions list can offer
 * "편집..." without rebuilding either editor.
 *
 * They are reached by a runtime `nodeRequire` + cast rather than a normal import, for two reasons:
 *
 *  1. Our pinned build-time typings (`tabby-settings@1.0.231-nightly.0`) export only
 *     `SettingsTabComponent` from `typings/index.d.ts`. The classes exist at runtime — the app's
 *     own `index.ts` does export both — but `import { EditProfileModalComponent } from
 *     'tabby-settings'` fails to type-check against those typings.
 *  2. Worse, the typings lie about the shape. The running component declares
 *     `@Input('profile') partialProfile: P` — the Angular alias is `profile`, the *class property*
 *     is `partialProfile` — while the pinned typings declare a `profile` property. We assign to
 *     `componentInstance` (the class instance, not a template binding), so following the typings
 *     would compile cleanly and silently assign nothing, opening an empty editor.
 *
 * This is exactly how tabby-core reaches the same modals from outside tabby-settings
 * (`components/profileTree.component.ts`), so the pattern is the host's own, not a workaround we
 * invented. Keeping the lookup and the hand-written interfaces here means a future Tabby change
 * only has to be re-verified in this one file.
 */

/** The subset of the running `EditProfileModalComponent` we drive. Names are the class properties. */
interface ProfileModalInstance {
  partialProfile: PartialProfile<Profile>;
  profileProvider: ProfileProvider<Profile>;
}

/** The subset of the running `EditProfileGroupModalComponent` we drive. */
interface GroupModalInstance {
  group: PartialProfileGroup<ProfileGroup>;
  providers: ProfileProvider<Profile>[];
}

/** What the group modal closes with; `provider` is only ever set from the defaults column. */
interface GroupModalResult {
  group?: PartialProfileGroup<ProfileGroup>;
  provider?: ProfileProvider<Profile>;
}

type ModalClass = new (...args: never[]) => unknown;

function hostSettingsModule(): Record<string, unknown> | null {
  const nodeRequire = (window as unknown as { nodeRequire?: (id: string) => unknown }).nodeRequire;
  if (!nodeRequire) {
    return null;
  }
  try {
    return nodeRequire('tabby-settings') as Record<string, unknown>;
  } catch {
    // tabby-settings is a built-in plugin, so this should not happen — but a missing/renamed
    // module must degrade to a disabled menu item, never a thrown error out of a context menu.
    return null;
  }
}

function modalClass(name: string): ModalClass | null {
  const exported = hostSettingsModule()?.[name];
  return typeof exported === 'function' ? (exported as ModalClass) : null;
}

/**
 * Hand the modal a detached copy: it mutates what it is given, and a dismissed dialog must not
 * leave half-edited values behind in the live config. Tabby uses `clone-deep` here; profiles and
 * groups are plain JSON config data, so a JSON round-trip is equivalent without pulling another
 * dependency into the bundle.
 */
function detachedClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function hostProfileModalAvailable(): boolean {
  return !!modalClass('EditProfileModalComponent');
}

export function hostProfileGroupModalAvailable(): boolean {
  return !!modalClass('EditProfileGroupModalComponent');
}

/**
 * Open Tabby's profile editor. Resolves to the edited profile (caller writes it), or null if the
 * dialog was cancelled / the modal is unavailable / the profile has no provider.
 */
export async function openHostProfileModal(
  modals: NgbModal,
  profilesService: ProfilesService,
  profile: PartialProfile<Profile>,
): Promise<PartialProfile<Profile> | null> {
  const cls = modalClass('EditProfileModalComponent');
  if (!cls) {
    return null;
  }
  const provider = profilesService.providerForProfile(profile);
  if (!provider) {
    return null;
  }

  const modal = modals.open(cls, { size: 'lg' });
  const instance = modal.componentInstance as ProfileModalInstance;
  instance.partialProfile = detachedClone(profile);
  instance.profileProvider = provider;

  const result = (await modal.result.catch(() => null)) as PartialProfile<Profile> | null;
  if (!result) {
    return null;
  }
  // The modal edits a provider-agnostic object; Tabby re-stamps the provider id before writing.
  result.type = provider.id;
  return result;
}

/**
 * Open Tabby's profile-group (folder) editor for name / parent / icon / color.
 *
 * `providers` is deliberately empty. The modal's right-hand "default profile group settings"
 * column is `*ngIf='providers.length !== 0'`, and clicking a provider there *closes* this modal
 * and returns `{ group, provider }`, expecting the caller to open the profile editor in defaults
 * mode and then re-open the group modal — a three-step hand-off Tabby implements in
 * `profilesSettingsTab.component.ts`. We only need the left column, so the column is dropped
 * rather than reimplemented; group defaults remain editable in Settings → Profiles.
 */
export async function openHostProfileGroupModal(
  modals: NgbModal,
  group: PartialProfileGroup<ProfileGroup>,
): Promise<PartialProfileGroup<ProfileGroup> | null> {
  const cls = modalClass('EditProfileGroupModalComponent');
  if (!cls) {
    return null;
  }

  const modal = modals.open(cls, { size: 'lg' });
  const instance = modal.componentInstance as GroupModalInstance;
  instance.group = detachedClone(group);
  instance.providers = [];

  const result = (await modal.result.catch(() => null)) as GroupModalResult | null;
  return result?.group ?? null;
}
