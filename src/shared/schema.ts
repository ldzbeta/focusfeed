export const SCHEMA_VERSION = 1 as const;

export type ModePreset =
  | 'messages_only'
  | 'following_stories'
  | 'focus_feed'
  | 'smart_filter';

export interface HideFlags {
  reels: boolean;
  dmReels: boolean;
  explore: boolean;
  suggested: boolean;
  sponsored: boolean;
  stories: boolean;
}

export type KeywordMode = 'contains' | 'word' | 'regex';
export type KeywordScope = 'caption' | 'hashtag' | 'alt' | 'comment';

export interface KeywordRule {
  text: string;
  mode: KeywordMode;
  scope: KeywordScope[];
}

export interface Profile {
  id: string;
  name: string;
  /** Optional parent profile ID whose flags/rules are inherited before applying overrides. */
  extendsProfileId?: string;
  modePreset: ModePreset;
  hide: HideFlags;
  followingOnly: boolean;
  /** Local-only user controls prepared for Phase 4. */
  blockedUsers: { id?: string; username: string }[];
  keywords: KeywordRule[];
  whitelist: { enabled: boolean; users: { id?: string; username: string }[] };
}

export interface StoreV1 {
  schemaVersion: typeof SCHEMA_VERSION;
  activeProfileId: string;
  profiles: Profile[];
  /** Passively learned map: lowercased username -> numeric user pk (populated in Phase 2/3). */
  idMap: Record<string, string>;
  killSwitch: boolean;
  /** Optional per-day local counter displayed in popup (resets daily). */
  stats: {
    date: string;
    hiddenToday: number;
  };
}

export const MODE_PRESET_FLAGS: Record<
  ModePreset,
  { hide: HideFlags; followingOnly: boolean; label: string; description: string }
> = {
  messages_only: {
    label: 'Messages only',
    description: 'Keep DMs usable; hide Reels, Explore, Stories, Suggested, and home feed distractions.',
    followingOnly: true,
    hide: {
      reels: true,
      dmReels: true,
      explore: true,
      suggested: true,
      sponsored: true,
      stories: true,
    },
  },
  following_stories: {
    label: 'Following & Stories',
    description: 'See friends you follow and Stories without Reels, Explore, or Suggested posts.',
    followingOnly: true,
    hide: {
      reels: true,
      dmReels: false,
      explore: true,
      suggested: true,
      sponsored: true,
      stories: false,
    },
  },
  focus_feed: {
    label: 'Focus feed',
    description: 'Hide Reels, Explore, Suggested, and Sponsored while keeping the rest normal.',
    followingOnly: false,
    hide: {
      reels: true,
      dmReels: true,
      explore: true,
      suggested: true,
      sponsored: true,
      stories: false,
    },
  },
  smart_filter: {
    label: 'Custom / Smart',
    description: 'Tune every toggle independently, then fine-tune keywords and block lists in Settings.',
    followingOnly: false,
    hide: {
      reels: true,
      dmReels: false,
      explore: false,
      suggested: true,
      sponsored: true,
      stories: false,
    },
  },
};

export function todayKey(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function createDefaultStore(now: Date = new Date()): StoreV1 {
  const defaultProfile: Profile = {
    id: 'default',
    name: 'Focus',
    modePreset: 'focus_feed',
    hide: { ...MODE_PRESET_FLAGS.focus_feed.hide },
    followingOnly: MODE_PRESET_FLAGS.focus_feed.followingOnly,
    blockedUsers: [],
    keywords: [],
    whitelist: { enabled: false, users: [] },
  };

  const studyProfile: Profile = {
    id: 'study',
    name: 'Study',
    extendsProfileId: 'default',
    modePreset: 'messages_only',
    hide: { ...MODE_PRESET_FLAGS.messages_only.hide },
    followingOnly: true,
    blockedUsers: [],
    keywords: [],
    whitelist: { enabled: false, users: [] },
  };

  return {
    schemaVersion: SCHEMA_VERSION,
    activeProfileId: defaultProfile.id,
    profiles: [defaultProfile, studyProfile],
    idMap: {},
    killSwitch: false,
    stats: {
      date: todayKey(now),
      hiddenToday: 0,
    },
  };
}

/**
 * Resolves a profile's effective hide flags and user lists by walking `extendsProfileId`.
 * Guards against cycles cleanly with a visited set.
 */
export function resolveEffectiveProfile(
  store: StoreV1,
  profileId: string = store.activeProfileId,
): Profile {
  const byId = new Map(store.profiles.map((p) => [p.id, p]));
  const chain: Profile[] = [];
  const visited = new Set<string>();

  let current = byId.get(profileId);
  while (current && !visited.has(current.id)) {
    visited.add(current.id);
    chain.push(current);
    current = current.extendsProfileId ? byId.get(current.extendsProfileId) : undefined;
  }

  if (chain.length === 0) {
    return createDefaultStore().profiles[0]!;
  }

  // Merge from root ancestor down to target profile so child overrides win
  // and blocked/whitelisted users accumulate.
  const ordered = chain.reverse();
  const base = ordered[0]!;
  const mergedHide: HideFlags = { ...base.hide };
  const blockedMap = new Map<string, { id?: string; username: string }>();
  const whitelistMap = new Map<string, { id?: string; username: string }>();
  const keywordMap = new Map<string, KeywordRule>();

  let followingOnly = base.followingOnly;
  let whitelistEnabled = base.whitelist.enabled;

  for (const p of ordered) {
    Object.assign(mergedHide, p.hide);
    followingOnly = p.followingOnly;
    whitelistEnabled = whitelistEnabled || p.whitelist.enabled;
    for (const u of p.blockedUsers) {
      blockedMap.set((u.id ?? u.username).toLowerCase(), u);
    }
    for (const u of p.whitelist.users) {
      whitelistMap.set((u.id ?? u.username).toLowerCase(), u);
    }
    for (const rule of Array.isArray(p.keywords) ? p.keywords : []) {
      const key = `${rule.mode}\u0000${rule.text}\u0000${[...rule.scope].sort().join(',')}`;
      if (!keywordMap.has(key)) keywordMap.set(key, { ...rule, scope: [...rule.scope] });
    }
  }

  const leaf = ordered[ordered.length - 1]!;
  return {
    id: leaf.id,
    name: leaf.name,
    extendsProfileId: leaf.extendsProfileId,
    modePreset: leaf.modePreset,
    hide: mergedHide,
    followingOnly,
    blockedUsers: Array.from(blockedMap.values()),
    keywords: Array.from(keywordMap.values()),
    whitelist: {
      enabled: whitelistEnabled,
      users: Array.from(whitelistMap.values()),
    },
  };
}
