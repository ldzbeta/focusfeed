import {
  createDefaultStore,
  MODE_PRESET_FLAGS,
  SCHEMA_VERSION,
  todayKey,
  type HideFlags,
  type KeywordMode,
  type KeywordRule,
  type KeywordScope,
  type ModePreset,
  type Profile,
  type StoreV1,
} from './schema';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeHideFlags(raw: unknown, fallback: HideFlags): HideFlags {
  if (!isRecord(raw)) return { ...fallback };
  return {
    reels: typeof raw.reels === 'boolean' ? raw.reels : fallback.reels,
    dmReels: typeof raw.dmReels === 'boolean' ? raw.dmReels : fallback.dmReels,
    explore: typeof raw.explore === 'boolean' ? raw.explore : fallback.explore,
    suggested: typeof raw.suggested === 'boolean' ? raw.suggested : fallback.suggested,
    sponsored: typeof raw.sponsored === 'boolean' ? raw.sponsored : fallback.sponsored,
    stories: typeof raw.stories === 'boolean' ? raw.stories : fallback.stories,
  };
}

function isModePreset(value: unknown): value is ModePreset {
  return typeof value === 'string' && value in MODE_PRESET_FLAGS;
}

const KEYWORD_MODES: readonly KeywordMode[] = ['contains', 'word', 'regex'];
const KEYWORD_SCOPES: readonly KeywordScope[] = ['caption', 'hashtag', 'alt', 'comment'];

function sanitizeKeywords(raw: unknown, fallback: KeywordRule[]): KeywordRule[] {
  if (!Array.isArray(raw)) return fallback.map((rule) => ({ ...rule, scope: [...rule.scope] }));
  const out: KeywordRule[] = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const text = typeof entry.text === 'string' ? entry.text.trim() : '';
    if (!text) continue;
    const mode =
      typeof entry.mode === 'string' && (KEYWORD_MODES as readonly string[]).includes(entry.mode)
        ? (entry.mode as KeywordMode)
        : 'contains';
    const scope = Array.isArray(entry.scope)
      ? Array.from(
          new Set(
            entry.scope.filter(
              (value): value is KeywordScope =>
                typeof value === 'string' &&
                (KEYWORD_SCOPES as readonly string[]).includes(value),
            ),
          ),
        )
      : [];
    out.push({ text, mode, scope });
  }
  return out;
}

function sanitizeProfile(raw: unknown, fallback: Profile): Profile {
  if (!isRecord(raw)) return { ...fallback, hide: { ...fallback.hide } };
  const modePreset: ModePreset = isModePreset(raw.modePreset)
    ? raw.modePreset
    : fallback.modePreset;

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : fallback.id,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : fallback.name,
    extendsProfileId:
      typeof raw.extendsProfileId === 'string' && raw.extendsProfileId.trim()
        ? raw.extendsProfileId
        : undefined,
    modePreset,
    hide: sanitizeHideFlags(raw.hide, fallback.hide),
    followingOnly:
      typeof raw.followingOnly === 'boolean' ? raw.followingOnly : fallback.followingOnly,
    blockedUsers: Array.isArray(raw.blockedUsers)
      ? raw.blockedUsers
          .filter(isRecord)
          .map((u) => ({
            id: typeof u.id === 'string' ? u.id : undefined,
            username: typeof u.username === 'string' ? u.username : '',
          }))
          .filter((u) => u.username.length > 0)
      : [...fallback.blockedUsers],
    keywords: sanitizeKeywords(raw.keywords, fallback.keywords),
    whitelist: isRecord(raw.whitelist)
      ? {
          enabled:
            typeof raw.whitelist.enabled === 'boolean'
              ? raw.whitelist.enabled
              : fallback.whitelist.enabled,
          users: Array.isArray(raw.whitelist.users)
            ? raw.whitelist.users
                .filter(isRecord)
                .map((u) => ({
                  id: typeof u.id === 'string' ? u.id : undefined,
                  username: typeof u.username === 'string' ? u.username : '',
                }))
                .filter((u) => u.username.length > 0)
            : [...fallback.whitelist.users],
        }
      : { enabled: fallback.whitelist.enabled, users: [...fallback.whitelist.users] },
  };
}

/**
 * Safely migrates and validates any unknown stored blob into a valid StoreV1.
 * Fail-safe: corrupted or missing fields fall back cleanly to defaults.
 */
export function migrateStore(raw: unknown, now: Date = new Date()): StoreV1 {
  const defaults = createDefaultStore(now);
  if (!isRecord(raw)) return defaults;

  const defaultProfile = defaults.profiles[0]!;
  const profilesRaw = Array.isArray(raw.profiles) ? raw.profiles : [];
  const profiles =
    profilesRaw.length > 0
      ? profilesRaw.map((p, idx) => sanitizeProfile(p, defaults.profiles[idx] ?? defaultProfile))
      : defaults.profiles;

  const activeId =
    typeof raw.activeProfileId === 'string' &&
    profiles.some((p) => p.id === raw.activeProfileId)
      ? raw.activeProfileId
      : profiles[0]!.id;

  const idMap: Record<string, string> = {};
  if (isRecord(raw.idMap)) {
    for (const [k, v] of Object.entries(raw.idMap)) {
      if (typeof v === 'string' && k.trim()) {
        idMap[k.toLowerCase()] = v;
      }
    }
  }

  const today = todayKey(now);
  const stats =
    isRecord(raw.stats) && raw.stats.date === today && typeof raw.stats.hiddenToday === 'number'
      ? { date: today, hiddenToday: Math.max(0, Math.floor(raw.stats.hiddenToday)) }
      : { date: today, hiddenToday: 0 };

  return {
    schemaVersion: SCHEMA_VERSION,
    activeProfileId: activeId,
    profiles,
    idMap,
    killSwitch: typeof raw.killSwitch === 'boolean' ? raw.killSwitch : false,
    stats,
  };
}
