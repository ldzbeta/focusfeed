/**
 * Minimal pure JSON probe used by the Phase 2 interception skeleton.
 *
 * It walks any parsed JSON response and finds likely Instagram media items
 * and passive `username -> pk` pairs. It does NOT mutate the input and does
 * NOT depend on browser globals so it runs in Vitest, MAIN world, or anywhere.
 *
 * Full shape detection / filtering arrives with the Phase 3 engine
 * (`src/engine/detect.ts`, `rules.ts`, ...).
 */

export type ProbeKind = 'post' | 'reel' | 'carousel' | 'ad' | 'suggested' | 'story';

export interface ProbeItem {
  pk?: string;
  code?: string;
  author?: string;
  authorId?: string;
  kind: ProbeKind;
  hasCaption: boolean;
}

export interface IdPair {
  username: string;
  pk: string;
}

export interface ScanStats {
  itemsSeen: number;
  unknownShapes: number;
  nodesVisited: number;
}

export interface ProbeResult {
  items: ProbeItem[];
  idPairs: IdPair[];
  stats: ScanStats;
}

const MAX_DEPTH = 64;
const MAX_NODES = 50_000;
const MEDIA_MARKER_KEYS = [
  'pk',
  'id',
  'code',
  'product_type',
  'media_type',
  'image_versions2',
  'video_versions',
  'carousel_media',
  'clips_metadata',
  'is_ad',
  'ad_id',
  'reel_type',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim().length > 0) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function recordAt(
  record: Record<string, unknown>,
  key: string,
): Record<string, unknown> | undefined {
  const value = record[key];
  return isRecord(value) ? value : undefined;
}

function userRecordOf(record: Record<string, unknown>): Record<string, unknown> | undefined {
  return recordAt(record, 'user') ?? recordAt(record, 'owner');
}

function hasMediaMarkers(record: Record<string, unknown>): boolean {
  return MEDIA_MARKER_KEYS.some((key) => record[key] !== undefined && record[key] !== null);
}

/**
 * Shape probe order follows docs/instagram-shapes.md:
 * story -> ad -> reel -> carousel -> suggested -> post.
 */
function detectKind(record: Record<string, unknown>): ProbeKind | null {
  if (!hasMediaMarkers(record)) return null;

  if (typeof record.reel_type === 'string') return 'story';
  if (record.is_ad === true || asString(record.ad_id) !== undefined) return 'ad';

  const mediaType = record.media_type;
  if (
    record.product_type === 'clips' ||
    isRecord(record.clips_metadata) ||
    (mediaType === 2 && record.video_versions !== undefined)
  ) {
    return 'reel';
  }

  if (Array.isArray(record.carousel_media) || mediaType === 8) return 'carousel';

  const user = userRecordOf(record);
  const friendship = user ? recordAt(user, 'friendship_status') : undefined;
  if (
    record.is_suggested === true ||
    typeof record.follow_ranking_token === 'string' ||
    friendship?.following === false
  ) {
    return 'suggested';
  }

  if ((asString(record.pk) !== undefined || asString(record.code) !== undefined) && user) {
    return 'post';
  }
  return null;
}

function toProbeItem(record: Record<string, unknown>, kind: ProbeKind): ProbeItem {
  const user = userRecordOf(record);
  const caption = recordAt(record, 'caption');
  const captionText = typeof caption?.text === 'string' ? caption.text.trim() : '';
  const altText =
    typeof record.accessibility_caption === 'string' ? record.accessibility_caption.trim() : '';

  const item: ProbeItem = {
    kind,
    hasCaption: captionText.length > 0 || altText.length > 0,
  };

  const pk = asString(record.pk);
  if (pk !== undefined) item.pk = pk;

  const code = asString(record.code);
  if (code !== undefined) item.code = code;

  const author = asString(user?.username);
  if (author !== undefined) item.author = author;

  const authorId = asString(user?.pk) ?? asString(user?.id);
  if (authorId !== undefined) item.authorId = authorId;

  return item;
}

function collectIdPair(
  record: Record<string, unknown>,
  seen: Set<string>,
  out: IdPair[],
): void {
  const username = asString(record.username);
  if (username === undefined) return;
  const pk = asString(record.pk) ?? asString(record.id);
  if (pk === undefined) return;

  const key = username.toLowerCase();
  if (seen.has(key)) return;
  seen.add(key);
  out.push({ username, pk });
}

function looksLikeFeedPayload(root: unknown): boolean {
  if (Array.isArray(root)) return root.length > 0;
  if (!isRecord(root)) return false;
  if (
    root.data !== undefined ||
    root.feed_items !== undefined ||
    root.items !== undefined ||
    root.edges !== undefined
  ) {
    return true;
  }
  return Object.keys(root).some((key) => key.startsWith('xdt_api__'));
}

/**
 * Walks a parsed JSON value without recursion, with cycle and depth guards,
 * and returns media items, passive id pairs, and canary stats.
 */
export function probeJson(root: unknown): ProbeResult {
  const items: ProbeItem[] = [];
  const idPairs: IdPair[] = [];
  const idSeen = new Set<string>();
  const visited = new WeakSet<object>();
  const stats: ScanStats = { itemsSeen: 0, unknownShapes: 0, nodesVisited: 0 };

  const stack: { value: unknown; depth: number }[] = [{ value: root, depth: 0 }];

  while (stack.length > 0 && stats.nodesVisited < MAX_NODES) {
    const frame = stack.pop();
    if (!frame) break;
    const { value, depth } = frame;
    if (value === null || typeof value !== 'object' || depth > MAX_DEPTH) continue;
    if (visited.has(value)) continue;
    visited.add(value);
    stats.nodesVisited += 1;

    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i -= 1) {
        stack.push({ value: value[i], depth: depth + 1 });
      }
      continue;
    }

    const record = value as Record<string, unknown>;
    collectIdPair(record, idSeen, idPairs);
    // Media items are not descended into, so learn id pairs from their
    // author records explicitly.
    const authorRecord = recordAt(record, 'user') ?? recordAt(record, 'owner');
    if (authorRecord) collectIdPair(authorRecord, idSeen, idPairs);

    const kind = detectKind(record);
    if (kind !== null) {
      items.push(toProbeItem(record, kind));
      stats.itemsSeen += 1;
      // Do not descend into a detected media item (avoids counting carousel
      // slides or nested media as separate feed items).
      continue;
    }

    for (const child of Object.values(record)) {
      if (child !== null && typeof child === 'object') {
        stack.push({ value: child, depth: depth + 1 });
      }
    }
  }

  if (stats.itemsSeen === 0 && looksLikeFeedPayload(root)) {
    stats.unknownShapes = 1;
  }

  return { items, idPairs, stats };
}
