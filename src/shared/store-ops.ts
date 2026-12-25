/**
 * Pure, testable store mutations used by the single-writer background worker.
 * Every function returns a new StoreV1 (or throws a descriptive Error on
 * invalid input) so callers can keep mutations atomic and easy to verify.
 */
import {
  MODE_PRESET_FLAGS,
  type HideFlags,
  type KeywordMode,
  type KeywordRule,
  type KeywordScope,
  type ModePreset,
  type Profile,
  type StoreV1,
} from './schema';

const KEYWORD_MODES: readonly KeywordMode[] = ['contains', 'word', 'regex'];
const KEYWORD_SCOPES: readonly KeywordScope[] = ['caption', 'hashtag', 'alt', 'comment'];

export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@+/, '').trim().toLowerCase();
}

export function detectPreset(hide: HideFlags, followingOnly: boolean): ModePreset {
  for (const preset of Object.keys(MODE_PRESET_FLAGS) as ModePreset[]) {
    const config = MODE_PRESET_FLAGS[preset];
    if (config.followingOnly !== followingOnly) continue;
    const keys = Object.keys(config.hide) as (keyof HideFlags)[];
    if (keys.every((key) => config.hide[key] === hide[key])) return preset;
  }
  return 'smart_filter';
}

function updateProfile(
  store: StoreV1,
  profileId: string | undefined,
  updater: (profile: Profile) => Profile,
): StoreV1 {
  const targetId = profileId ?? store.activeProfileId;
  if (!store.profiles.some((p) => p.id === targetId)) return store;
  return {
    ...store,
    profiles: store.profiles.map((p) => (p.id === targetId ? updater(p) : p)),
  };
}

export function setProfilePreset(
  store: StoreV1,
  profileId: string | undefined,
  preset: ModePreset,
): StoreV1 {
  const config = MODE_PRESET_FLAGS[preset];
  if (!config) return store;
  return updateProfile(store, profileId, (p) => ({
    ...p,
    modePreset: preset,
    followingOnly: config.followingOnly,
    hide: { ...config.hide },
  }));
}

export function setHideFlag(
  store: StoreV1,
  profileId: string | undefined,
  flag: keyof HideFlags,
  value: boolean,
): StoreV1 {
  return updateProfile(store, profileId, (p) => {
    const hide = { ...p.hide, [flag]: value };
    return { ...p, hide, modePreset: detectPreset(hide, p.followingOnly) };
  });
}

export function setFollowingOnly(
  store: StoreV1,
  profileId: string | undefined,
  value: boolean,
): StoreV1 {
  return updateProfile(store, profileId, (p) => ({
    ...p,
    followingOnly: value,
    modePreset: detectPreset(p.hide, value),
  }));
}

export function setWhitelistEnabled(
  store: StoreV1,
  profileId: string | undefined,
  value: boolean,
): StoreV1 {
  return updateProfile(store, profileId, (p) => ({
    ...p,
    whitelist: { ...p.whitelist, enabled: value },
  }));
}

function sanitizeKeyword(rule: KeywordRule): KeywordRule | null {
  const text = typeof rule.text === 'string' ? rule.text.trim() : '';
  if (!text) return null;
  const mode: KeywordMode = KEYWORD_MODES.includes(rule.mode) ? rule.mode : 'contains';
  const scope = Array.isArray(rule.scope)
    ? Array.from(new Set(rule.scope.filter((s): s is KeywordScope => KEYWORD_SCOPES.includes(s))))
    : [];
  return { text, mode, scope: scope.length > 0 ? scope : ['caption', 'hashtag', 'alt'] };
}

export function addKeyword(
  store: StoreV1,
  profileId: string | undefined,
  rawRule: KeywordRule,
): StoreV1 {
  const rule = sanitizeKeyword(rawRule);
  if (!rule) throw new Error('Keyword text is required');
  return updateProfile(store, profileId, (p) => {
    const exists = p.keywords.some(
      (k) =>
        k.text.toLowerCase() === rule.text.toLowerCase() &&
        k.mode === rule.mode &&
        [...k.scope].sort().join(',') === [...rule.scope].sort().join(','),
    );
    if (exists) return p;
    return { ...p, keywords: [...p.keywords, rule] };
  });
}

export function removeKeyword(
  store: StoreV1,
  profileId: string | undefined,
  index: number,
): StoreV1 {
  return updateProfile(store, profileId, (p) => {
    if (!Number.isInteger(index) || index < 0 || index >= p.keywords.length) return p;
    return { ...p, keywords: p.keywords.filter((_, i) => i !== index) };
  });
}

function addUser(
  list: { id?: string; username: string }[],
  rawUsername: string,
  rawId?: string,
): { id?: string; username: string }[] {
  const username = normalizeUsername(rawUsername);
  if (!username) throw new Error('Username is required');
  if (username.length > 64) throw new Error('Username is too long');
  const id = rawId?.trim() || undefined;
  const exists = list.some(
    (u) => u.username === username || (id !== undefined && u.id !== undefined && u.id === id),
  );
  if (exists) return list;
  return [...list, id ? { id, username } : { username }];
}

export function addBlockedUser(
  store: StoreV1,
  profileId: string | undefined,
  username: string,
  id?: string,
): StoreV1 {
  return updateProfile(store, profileId, (p) => ({
    ...p,
    blockedUsers: addUser(p.blockedUsers, username, id),
  }));
}

export function removeBlockedUser(
  store: StoreV1,
  profileId: string | undefined,
  index: number,
): StoreV1 {
  return updateProfile(store, profileId, (p) => {
    if (!Number.isInteger(index) || index < 0 || index >= p.blockedUsers.length) return p;
    return { ...p, blockedUsers: p.blockedUsers.filter((_, i) => i !== index) };
  });
}

export function addWhitelistUser(
  store: StoreV1,
  profileId: string | undefined,
  username: string,
  id?: string,
): StoreV1 {
  return updateProfile(store, profileId, (p) => ({
    ...p,
    whitelist: { ...p.whitelist, users: addUser(p.whitelist.users, username, id) },
  }));
}

export function removeWhitelistUser(
  store: StoreV1,
  profileId: string | undefined,
  index: number,
): StoreV1 {
  return updateProfile(store, profileId, (p) => {
    if (!Number.isInteger(index) || index < 0 || index >= p.whitelist.users.length) return p;
    return {
      ...p,
      whitelist: {
        ...p.whitelist,
        users: p.whitelist.users.filter((_, i) => i !== index),
      },
    };
  });
}

function newProfileId(store: StoreV1): string {
  const base = `profile-${Date.now().toString(36)}`;
  let candidate = base;
  let n = 1;
  while (store.profiles.some((p) => p.id === candidate)) {
    candidate = `${base}-${n}`;
    n += 1;
  }
  return candidate;
}

export function addProfile(
  store: StoreV1,
  input: { name: string; extendsProfileId?: string; preset?: ModePreset },
): StoreV1 {
  const name = input.name.trim().slice(0, 40);
  if (!name) throw new Error('Profile name is required');
  if (store.profiles.length >= 20) throw new Error('Profile limit reached (20)');
  const preset: ModePreset = input.preset && MODE_PRESET_FLAGS[input.preset] ? input.preset : 'focus_feed';
  const config = MODE_PRESET_FLAGS[preset];
  const extendsProfileId =
    input.extendsProfileId && store.profiles.some((p) => p.id === input.extendsProfileId)
      ? input.extendsProfileId
      : undefined;
  const profile: Profile = {
    id: newProfileId(store),
    name,
    ...(extendsProfileId ? { extendsProfileId } : {}),
    modePreset: preset,
    hide: { ...config.hide },
    followingOnly: config.followingOnly,
    blockedUsers: [],
    keywords: [],
    whitelist: { enabled: false, users: [] },
  };
  return { ...store, profiles: [...store.profiles, profile] };
}

export function deleteProfile(store: StoreV1, profileId: string): StoreV1 {
  if (!store.profiles.some((p) => p.id === profileId)) return store;
  if (store.profiles.length <= 1) throw new Error('At least one profile is required');
  const remaining = store.profiles
    .filter((p) => p.id !== profileId)
    .map((p) => (p.extendsProfileId === profileId ? { ...p, extendsProfileId: undefined } : p));
  const activeProfileId =
    store.activeProfileId === profileId ? remaining[0]!.id : store.activeProfileId;
  return { ...store, profiles: remaining, activeProfileId };
}

export function renameProfile(store: StoreV1, profileId: string, rawName: string): StoreV1 {
  const name = rawName.trim().slice(0, 40);
  if (!name) throw new Error('Profile name is required');
  return updateProfile(store, profileId, (p) => ({ ...p, name }));
}

export function setProfileInheritance(
  store: StoreV1,
  profileId: string,
  parentId: string | undefined,
): StoreV1 {
  const target = store.profiles.find((p) => p.id === profileId);
  if (!target) throw new Error('Profile not found');
  if (parentId === profileId) throw new Error('A profile cannot inherit from itself');
  if (parentId !== undefined) {
    if (!store.profiles.some((p) => p.id === parentId)) throw new Error('Parent profile not found');
    // Walk up from the proposed parent; if we reach the child, it would form a cycle.
    let cursor: Profile | undefined = store.profiles.find((p) => p.id === parentId);
    const visited = new Set<string>();
    while (cursor && !visited.has(cursor.id)) {
      if (cursor.id === profileId) throw new Error('Inheritance cycle detected');
      visited.add(cursor.id);
      cursor = cursor.extendsProfileId
        ? store.profiles.find((p) => p.id === cursor!.extendsProfileId)
        : undefined;
    }
  }
  return updateProfile(store, profileId, (p) => {
    const next: Profile = { ...p };
    if (parentId === undefined) delete next.extendsProfileId;
    else next.extendsProfileId = parentId;
    return next;
  });
}
