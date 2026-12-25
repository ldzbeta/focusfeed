/**
 * Pure JSON filtering engine (Phase 3): JSON in -> filtered JSON + decisions.
 *
 * - No browser globals (runs in Vitest, MAIN world, or anywhere).
 * - Never mutates the input. When nothing is hidden, `json` is the original
 *   reference unchanged (fail open, zero copy).
 * - Preserves Relay `edges` structure, pagination metadata, and sibling keys.
 * - Reports `pagesEmptied` when a list of items becomes empty after filtering,
 *   so the caller can guard infinite-scroll stalls (see docs/PLAN.md §2.5).
 */
import { detectMediaItem, looksLikeFeedPayload, type MediaItem } from './detect';
import { evaluateItem, type EngineRules, type ItemDecision } from './rules';
import { removeArrayItems, walkJson, type ItemRef } from './walk';

export interface IdPair {
  username: string;
  pk: string;
}

export interface EngineStats {
  itemsSeen: number;
  itemsHidden: number;
  itemsKept: number;
  /** 1 when a feed-shaped payload yields zero detected items (canary). */
  unknownShapes: number;
  nodesVisited: number;
  /** Lists that had items and became empty after filtering (pagination hazard). */
  pagesEmptied: number;
}

export interface FilterResult {
  json: unknown;
  decisions: ItemDecision[];
  discoveredIds: IdPair[];
  stats: EngineStats;
}

export interface FilterOptions {
  /** Optional AI score keyed by media item id (Phase 8 hook). */
  aiScores?: Record<string, number>;
  maxDepth?: number;
  maxNodes?: number;
}

function emptyStats(): EngineStats {
  return {
    itemsSeen: 0,
    itemsHidden: 0,
    itemsKept: 0,
    unknownShapes: 0,
    nodesVisited: 0,
    pagesEmptied: 0,
  };
}

/** GraphQL returns HTTP 200 with `errors` and no `data` on rate limits. */
export function isGraphqlErrorPayload(root: unknown): boolean {
  if (root === null || typeof root !== 'object' || Array.isArray(root)) return false;
  const record = root as Record<string, unknown>;
  const errors = record.errors;
  if (errors === undefined || errors === null) return false;
  if (Array.isArray(errors) && errors.length === 0) return false;
  return record.data === undefined || record.data === null;
}

function asString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim().length > 0) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

/**
 * Filters a parsed JSON payload. On malformed input, kill switch, or GraphQL
 * error payloads the original `root` is returned unchanged.
 */
export function filterJson(
  root: unknown,
  rules: EngineRules,
  options: FilterOptions = {},
): FilterResult {
  const stats = emptyStats();
  if (root === null || typeof root !== 'object') {
    return { json: root, decisions: [], discoveredIds: [], stats };
  }
  if (rules === null || typeof rules !== 'object' || rules.killSwitch === true) {
    return { json: root, decisions: [], discoveredIds: [], stats };
  }
  if (isGraphqlErrorPayload(root)) {
    return { json: root, decisions: [], discoveredIds: [], stats };
  }

  const decisions: ItemDecision[] = [];
  const discoveredIds: IdPair[] = [];
  const seenUsernames = new Set<string>();
  const hideRefs: ItemRef[] = [];
  let itemsSeen = 0;

  const addIdPair = (username: string | undefined, pk: string | undefined): void => {
    if (username === undefined || pk === undefined) return;
    const key = username.toLowerCase();
    if (seenUsernames.has(key)) return;
    seenUsernames.add(key);
    discoveredIds.push({ username, pk });
  };

  const walkStats = walkJson(
    root,
    (record, ref) => {
      addIdPair(asString(record.username), asString(record.pk) ?? asString(record.id));

      const item: MediaItem | null = detectMediaItem(record, ref);
      if (item === null) return false;

      itemsSeen += 1;
      // Media children are skipped, so learn the author pair explicitly.
      addIdPair(item.author, item.authorId);

      const score = options.aiScores?.[item.id];
      const decision = evaluateItem(
        item,
        rules,
        typeof score === 'number' ? { aiScore: score } : {},
      );

      if (decision.action === 'hide') {
        if (item.ref === null) {
          // Cannot detach an item that does not live in a list: fail open.
          decision.action = 'keep';
          decision.reason = 'none';
        } else {
          hideRefs.push(item.ref);
        }
      }

      decisions.push(decision);
      return true;
    },
    { maxDepth: options.maxDepth, maxNodes: options.maxNodes },
  );

  const { json, removed, emptiedLists } = removeArrayItems(root, hideRefs);

  stats.itemsSeen = itemsSeen;
  stats.itemsHidden = removed;
  stats.itemsKept = itemsSeen - removed;
  stats.unknownShapes = itemsSeen === 0 && looksLikeFeedPayload(root) ? 1 : 0;
  stats.nodesVisited = walkStats.nodesVisited;
  stats.pagesEmptied = emptiedLists;

  return { json, decisions, discoveredIds, stats };
}

/**
 * Parses raw response text and filters it. Returns `null` on malformed or
 * empty text so the caller can return the original response untouched.
 */
export function filterJsonText(
  raw: string,
  rules: EngineRules,
  options: FilterOptions = {},
): FilterResult | null {
  if (typeof raw !== 'string' || raw.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  return filterJson(parsed, rules, options);
}

export type { EngineRules, ItemDecision } from './rules';
export type { MediaItem, MediaKind } from './detect';
