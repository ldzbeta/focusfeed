/**
 * Cheap text preprocessing for Tier 0 rule matching (Phase 3).
 *
 * Pure functions only. Steps: Unicode NFKC folding, hashtag splitting
 * (`#GymMotivation` -> `gym motivation`), emoji stripping, lowercasing,
 * repeated-letter collapsing (`soooo` -> `soo`), and whitespace cleanup.
 * Mixed-script / Hinglish text is preserved (transliteration is Phase 7).
 */

const HASHTAG_PATTERN = /#([\p{L}\p{N}_]+)/gu;
const MENTION_PATTERN = /(?:^|[^\p{L}\p{N}_])@([\p{L}\p{N}._]+)/gu;
const EMOJI_PATTERN = /[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u200D]/gu;
const WHITESPACE_PATTERN = /\s+/g;

/** Removes emoji, variation selectors, and zero-width joiners. */
export function stripEmoji(input: string): string {
  return input.replace(EMOJI_PATTERN, ' ');
}

/**
 * Splits a hashtag body into words without lowercasing:
 * `#GymMotivation` -> `Gym Motivation`, `#cricket_bat` -> `cricket bat`.
 */
export function splitHashtag(raw: string): string {
  const body = raw.replace(/^#+/, '').replace(/_/g, ' ');
  return body
    .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2');
}

/** Collapses 3+ repeated letters to 2: `soooo` -> `soo`, `freee` -> `free`. */
export function collapseRepeatedLetters(input: string): string {
  return input.replace(/(\p{L})\1{2,}/gu, '$1$1');
}

/**
 * Normalizes text for keyword matching. Order matters: hashtags are split
 * before lowercasing so camelCase boundaries survive.
 */
export function normalizeText(input: string): string {
  if (typeof input !== 'string' || input.length === 0) return '';
  const expanded = input
    .normalize('NFKC')
    .replace(HASHTAG_PATTERN, (_match, tag: string) => ` ${splitHashtag(tag)} `);
  return collapseRepeatedLetters(stripEmoji(expanded).toLowerCase())
    .replace(WHITESPACE_PATTERN, ' ')
    .trim();
}

/** Extracts hashtags as normalized, space-split text (unique, in order). */
export function extractHashtags(input: string): string[] {
  if (typeof input !== 'string' || input.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of input.matchAll(HASHTAG_PATTERN)) {
    const tag = normalizeText(splitHashtag(match[1] ?? ''));
    if (tag.length > 0 && !seen.has(tag)) {
      seen.add(tag);
      out.push(tag);
    }
  }
  return out;
}

/** Extracts lowercased @mentions without the leading `@` (unique, in order). */
export function extractMentions(input: string): string[] {
  if (typeof input !== 'string' || input.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const match of input.normalize('NFKC').matchAll(MENTION_PATTERN)) {
    const name = (match[1] ?? '').replace(/\.+$/, '').toLowerCase();
    if (name.length > 0 && !seen.has(name)) {
      seen.add(name);
      out.push(name);
    }
  }
  return out;
}
