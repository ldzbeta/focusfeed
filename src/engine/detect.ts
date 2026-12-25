/**
 * Instagram JSON shape detection (Phase 3).
 *
 * This is one of only two Instagram-coupled files (the other is
 * `src/isolated/selectors.ts`). All shape probes live here, in the order from
 * docs/instagram-shapes.md: story -> ad -> reel -> carousel -> suggested -> post.
 * Locale-independent: only structural fields are used, never UI copy.
 */
import { extractHashtags, extractMentions } from './normalize';
import type { ItemRef } from './walk';

export type MediaKind = 'post' | 'reel' | 'carousel' | 'ad' | 'suggested' | 'story';

export interface MediaItem {
  id: string;
  code?: string;
  authorId?: string;
  author?: string;
  caption?: string;
  altText?: string;
  hashtags: string[];
  mentions: string[];
  audioTitle?: string;
  location?: string;
  kind: MediaKind;
  isFollowing?: boolean;
  /**
   * Nearest ancestor list element. `null` when the media object is not inside
   * a list (fail open: such an item cannot be detached and is kept).
   */
  ref: ItemRef | null;
}

export const MEDIA_MARKER_KEYS = [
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

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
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
  return asRecord(record[key]);
}

function userRecordOf(record: Record<string, unknown>): Record<string, unknown> | undefined {
  return recordAt(record, 'user') ?? recordAt(record, 'owner');
}

function hasMediaMarkers(record: Record<string, unknown>): boolean {
  return MEDIA_MARKER_KEYS.some((key) => record[key] !== undefined && record[key] !== null);
}

export function detectKind(record: Record<string, unknown>): MediaKind | null {
  if (!hasMediaMarkers(record)) return null;

  // 1. Story (tray cards carry `reel_type`).
  if (typeof record.reel_type === 'string') return 'story';

  // 2. Ad / sponsored.
  if (record.is_ad === true || asString(record.ad_id) !== undefined) return 'ad';

  // 3. Reel / clip.
  const mediaType = record.media_type;
  if (
    record.product_type === 'clips' ||
    asRecord(record.clips_metadata) !== undefined ||
    (mediaType === 2 && record.video_versions !== undefined)
  ) {
    return 'reel';
  }

  // 4. Carousel.
  if (Array.isArray(record.carousel_media) || mediaType === 8) return 'carousel';

  // 5. Suggested (only when the author record is not marked as followed).
  const user = userRecordOf(record);
  const friendship = user ? recordAt(user, 'friendship_status') : undefined;
  if (
    record.is_suggested === true ||
    typeof record.follow_ranking_token === 'string' ||
    friendship?.following === false
  ) {
    return 'suggested';
  }

  // 6. Standard post.
  if ((asString(record.pk) !== undefined || asString(record.code) !== undefined) && user) {
    return 'post';
  }
  return null;
}

/** Builds a normalized MediaItem from a detected record. */
export function detectMediaItem(
  record: Record<string, unknown>,
  ref: ItemRef | null,
): MediaItem | null {
  const kind = detectKind(record);
  if (kind === null) return null;

  const user = userRecordOf(record);
  const captionRecord = recordAt(record, 'caption');
  const captionText =
    typeof captionRecord?.text === 'string' && captionRecord.text.trim().length > 0
      ? captionRecord.text.trim()
      : undefined;
  const altText =
    typeof record.accessibility_caption === 'string' &&
    record.accessibility_caption.trim().length > 0
      ? record.accessibility_caption.trim()
      : undefined;

  const clipsMetadata = recordAt(record, 'clips_metadata');
  const audioInfo = clipsMetadata ? recordAt(clipsMetadata, 'audio_info') : undefined;
  const location = recordAt(record, 'location');
  const friendship = user ? recordAt(user, 'friendship_status') : undefined;

  const item: MediaItem = {
    id:
      asString(record.pk) ??
      asString(record.code) ??
      asString(record.ad_id) ??
      asString(record.id) ??
      '',
    hashtags: extractHashtags(captionText ?? ''),
    mentions: extractMentions(captionText ?? ''),
    kind,
    ref,
  };

  const code = asString(record.code);
  if (code !== undefined) item.code = code;

  const author = asString(user?.username);
  if (author !== undefined) item.author = author;

  const authorId = asString(user?.pk) ?? asString(user?.id);
  if (authorId !== undefined) item.authorId = authorId;

  if (captionText !== undefined) item.caption = captionText;
  if (altText !== undefined) item.altText = altText;

  const audioTitle = asString(audioInfo?.title) ?? asString(audioInfo?.original_audio_title);
  if (audioTitle !== undefined) item.audioTitle = audioTitle;

  const locationName = asString(location?.name) ?? asString(location?.title);
  if (locationName !== undefined) item.location = locationName;

  if (typeof friendship?.following === 'boolean') item.isFollowing = friendship.following;

  return item;
}

/** Canary helper: true when a payload looks like a feed but yielded 0 items. */
export function looksLikeFeedPayload(root: unknown): boolean {
  if (Array.isArray(root)) return root.length > 0;
  const record = asRecord(root);
  if (!record) return false;
  if (
    record.data !== undefined ||
    record.feed_items !== undefined ||
    record.items !== undefined ||
    record.edges !== undefined
  ) {
    return true;
  }
  return Object.keys(record).some((key) => key.startsWith('xdt_api__'));
}
