/**
 * Deterministic Tier 0 rule evaluation (Phase 3).
 *
 * Strict precedence (docs/PLAN.md §4.3):
 *   kill switch (fail open) > Whitelist > User explicit block/mute >
 *   Hard hide toggles (Reels / Ads / Suggested / Stories) > Following-only >
 *   Keyword / hashtag / regex rules > AI score > keep.
 *
 * Whitelist entries, block entries, and AI all stay optional. Missing follow
 * information or an unknown shape biases to KEEP (precision over recall).
 */
import type { HideFlags, Profile } from '../shared/schema';
import type { MediaItem, MediaKind } from './detect';
import { normalizeText } from './normalize';

export type KeywordMode = 'contains' | 'word' | 'regex';
export type KeywordScope = 'caption' | 'hashtag' | 'alt' | 'comment';

export interface KeywordRule {
  text: string;
  mode: KeywordMode;
  scope: KeywordScope[];
}

export interface EngineRules {
  killSwitch: boolean;
  hide: HideFlags;
  followingOnly: boolean;
  blockedUsers: Profile['blockedUsers'];
  whitelist: Profile['whitelist'];
  /** Tier 0 keyword rules (Phase 3). */
  keywords?: KeywordRule[];
  /** Passive username (lowercased) -> numeric pk map. */
  idMap?: Record<string, string>;
  /** Optional AI score gate (Phase 8); ignored when absent. */
  ai?: { threshold: number };
}

export type DecisionAction = 'hide' | 'keep';

export type DecisionReason =
  | 'kill-switch'
  | 'whitelist'
  | 'blocked-user'
  | 'sponsored'
  | 'reel'
  | 'suggested'
  | 'story'
  | 'following-only'
  | 'keyword'
  | 'ai'
  | 'none';

export interface ItemDecision {
  itemId: string;
  pk?: string;
  code?: string;
  kind: MediaKind;
  author?: string;
  authorId?: string;
  action: DecisionAction;
  reason: DecisionReason;
  /** The rule text that matched, for "Why hidden?" explainability. */
  keyword?: string;
}

export interface EvaluateOptions {
  aiScore?: number;
}

const HARD_HIDE_BY_KIND: Partial<
  Record<MediaKind, { flag: keyof HideFlags; reason: DecisionReason }>
> = {
  ad: { flag: 'sponsored', reason: 'sponsored' },
  reel: { flag: 'reels', reason: 'reel' },
  suggested: { flag: 'suggested', reason: 'suggested' },
  story: { flag: 'stories', reason: 'story' },
};

function normalizeUsername(username: string | undefined): string {
  return typeof username === 'string' ? username.trim().toLowerCase() : '';
}

function asId(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim().length > 0) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

/**
 * Matches a list entry (whitelist / blocked user) against an item's author.
 * Matches by numeric id, by username, and by idMap lookup so a renamed handle
 * still matches when its pk is known.
 */
function authorMatches(
  item: MediaItem,
  target: { id?: string; username: string },
  idMap: Record<string, string> | undefined,
): boolean {
  const targetName = normalizeUsername(target.username);
  const itemName = normalizeUsername(item.author);
  const targetPk = asId(target.id) ?? (targetName && idMap ? idMap[targetName] : undefined);
  const itemPk = item.authorId ?? (itemName && idMap ? idMap[itemName] : undefined);

  if (targetPk !== undefined && itemPk !== undefined && targetPk === itemPk) return true;
  return targetName.length > 0 && targetName === itemName;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function containsWholeWord(normalizedText: string, normalizedNeedle: string): boolean {
  if (normalizedNeedle.length === 0) return false;
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])${escapeRegExp(normalizedNeedle)}(?![\\p{L}\\p{N}])`,
    'u',
  );
  return pattern.test(normalizedText);
}

function scopesOf(rule: KeywordRule): KeywordScope[] {
  if (!Array.isArray(rule.scope) || rule.scope.length === 0) {
    return ['caption', 'hashtag', 'alt'];
  }
  return rule.scope;
}

function keywordMatches(rule: KeywordRule, item: MediaItem): boolean {
  if (typeof rule.text !== 'string' || rule.text.trim().length === 0) return false;
  const scopes = scopesOf(rule);

  if (rule.mode === 'regex') {
    let pattern: RegExp;
    try {
      pattern = new RegExp(rule.text, 'iu');
    } catch {
      // Invalid rule text: fail open, never hide because of a bad regex.
      return false;
    }
    if (scopes.includes('caption') && item.caption !== undefined && pattern.test(item.caption)) {
      return true;
    }
    if (scopes.includes('alt') && item.altText !== undefined && pattern.test(item.altText)) {
      return true;
    }
    if (scopes.includes('hashtag') && item.hashtags.some((tag) => pattern.test(tag))) {
      return true;
    }
    return false;
  }

  const needle = normalizeText(rule.text);
  if (needle.length === 0) return false;

  const matchesText = (text: string): boolean => {
    const normalized = normalizeText(text);
    return rule.mode === 'word'
      ? containsWholeWord(normalized, needle)
      : normalized.includes(needle);
  };

  if (scopes.includes('caption') && item.caption !== undefined && matchesText(item.caption)) {
    return true;
  }
  if (scopes.includes('alt') && item.altText !== undefined && matchesText(item.altText)) {
    return true;
  }
  if (scopes.includes('hashtag')) {
    const hashtagMatch = item.hashtags.some((tag) =>
      rule.mode === 'word' ? containsWholeWord(tag, needle) : tag.includes(needle),
    );
    if (hashtagMatch) return true;
  }
  return false;
}

const MODES: readonly KeywordMode[] = ['contains', 'word', 'regex'];

function findMatchingKeyword(item: MediaItem, rules: EngineRules): string | undefined {
  if (!Array.isArray(rules.keywords)) return undefined;
  for (const rule of rules.keywords) {
    if (!rule || !MODES.includes(rule.mode)) continue;
    if (keywordMatches(rule, item)) return rule.text;
  }
  return undefined;
}

/** Evaluates one normalized media item against the rules snapshot. */
export function evaluateItem(
  item: MediaItem,
  rules: EngineRules,
  options: EvaluateOptions = {},
): ItemDecision {
  const idMap = rules.idMap;
  const decision: ItemDecision = {
    itemId: item.id,
    kind: item.kind,
    action: 'keep',
    reason: 'none',
  };
  if (item.code !== undefined) decision.code = item.code;
  if (item.author !== undefined) decision.author = item.author;
  if (item.authorId !== undefined) decision.authorId = item.authorId;
  if (item.id.length > 0 && item.code === undefined) decision.pk = item.id;

  if (rules.killSwitch) {
    decision.reason = 'kill-switch';
    return decision;
  }

  // 1. Whitelist overrides everything.
  if (
    rules.whitelist?.enabled === true &&
    Array.isArray(rules.whitelist.users) &&
    rules.whitelist.users.some((user) => authorMatches(item, user, idMap))
  ) {
    decision.reason = 'whitelist';
    return decision;
  }

  // 2. User explicit block / mute.
  if (
    Array.isArray(rules.blockedUsers) &&
    rules.blockedUsers.some((user) => authorMatches(item, user, idMap))
  ) {
    decision.action = 'hide';
    decision.reason = 'blocked-user';
    return decision;
  }

  // 3. Hard hide toggles.
  const hardHide = HARD_HIDE_BY_KIND[item.kind];
  if (hardHide && rules.hide?.[hardHide.flag] === true) {
    decision.action = 'hide';
    decision.reason = hardHide.reason;
    return decision;
  }

  // 4. Following-only mode. Unknown follow state keeps the item (fail open).
  if (rules.followingOnly && item.isFollowing === false) {
    decision.action = 'hide';
    decision.reason = 'following-only';
    return decision;
  }

  // 5. Tier 0 keyword / hashtag / regex rules.
  const keyword = findMatchingKeyword(item, rules);
  if (keyword !== undefined) {
    decision.action = 'hide';
    decision.reason = 'keyword';
    decision.keyword = keyword;
    return decision;
  }

  // 6. Optional AI score gate.
  if (
    rules.ai !== undefined &&
    typeof options.aiScore === 'number' &&
    Number.isFinite(options.aiScore) &&
    options.aiScore >= rules.ai.threshold
  ) {
    decision.action = 'hide';
    decision.reason = 'ai';
    return decision;
  }

  return decision;
}
