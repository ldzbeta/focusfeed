/**
 * Single source of truth for Instagram Web DOM selectors.
 *
 * Strict invariants:
 * - NO obfuscated/generated CSS class names.
 * - NO English-only visible text matching (must stay locale-independent).
 * - NO hooks into <video> playback prototypes or media controls.
 */
export const SELECTORS = {
  /** Fixed navigation links to Reels and Explore. */
  navReelsLinks: 'a[href="/reels/"], a[href^="/reels/"]',
  navExploreLinks: 'a[href="/explore/"], a[href^="/explore/"]',
  /** Profile tablist Reels tab. */
  profileReelsTab: '[role="tablist"] a[href$="/reels/"]',
  /** Feed post card container. */
  article: 'article',
  /** Reel media link inside feed cards or DM threads. */
  reelLink: 'a[href^="/reel/"], a[href*="/reel/"]',
  /** Story tray region on the home feed (stable data-pagelet anchor). */
  storiesTray: '[data-pagelet="story_tray"]',
  /** Home / logo links (hidden in Messages-only mode). */
  homeLinks: 'a[href="/"]',
  /** Main feed container (used in Messages-only mode). */
  main: 'main',
} as const;

export const ATTR = {
  disabled: 'data-ff-disabled',
  mode: 'data-ff-mode',
  hideReels: 'data-ff-hide-reels',
  hideDmReels: 'data-ff-hide-dm-reels',
  hideExplore: 'data-ff-hide-explore',
  hideSuggested: 'data-ff-hide-suggested',
  hideSponsored: 'data-ff-hide-sponsored',
  hideStories: 'data-ff-hide-stories',
  hidden: 'data-ff-hidden',
  reason: 'data-ff-reason',
  dmReelMasked: 'data-ff-dm-reel-masked',
} as const;

export function isDirectMessagesPath(pathname: string): boolean {
  return pathname === '/direct' || pathname.startsWith('/direct/');
}

export function isReelsPath(pathname: string): boolean {
  return pathname === '/reels' || pathname.startsWith('/reels/') || pathname.startsWith('/reel/');
}

export function isExplorePath(pathname: string): boolean {
  return pathname === '/explore' || pathname.startsWith('/explore/');
}
