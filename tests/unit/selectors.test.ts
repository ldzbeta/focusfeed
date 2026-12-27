import { describe, expect, it } from 'vitest';
import {
  isDirectMessagesPath,
  isExplorePath,
  isReelsPath,
  SELECTORS,
} from '../../src/isolated/selectors';

describe('selectors & route helpers', () => {
  it('classifies Instagram paths accurately', () => {
    expect(isDirectMessagesPath('/direct/inbox/')).toBe(true);
    expect(isDirectMessagesPath('/direct/t/12345/')).toBe(true);
    expect(isDirectMessagesPath('/')).toBe(false);

    expect(isReelsPath('/reels/')).toBe(true);
    expect(isReelsPath('/reel/ABC123/')).toBe(true);
    expect(isReelsPath('/p/ABC123/')).toBe(false);

    expect(isExplorePath('/explore/')).toBe(true);
    expect(isExplorePath('/explore/tags/dev/')).toBe(true);
    expect(isExplorePath('/developer/')).toBe(false);
  });

  it('never uses obfuscated class selectors or English text matchers', () => {
    for (const selector of Object.values(SELECTORS)) {
      expect(selector).not.toMatch(/\._[a-z0-9]{4,}/i);
      expect(selector).not.toMatch(/suggested|sponsored/i);
      expect(selector).not.toMatch(/aria-label\s*=/i);
    }
  });

  it('uses stable structural anchors for the Stories tray and Home links', () => {
    expect(SELECTORS.storiesTray).toContain('data-pagelet="story_tray"');
    expect(SELECTORS.homeLinks).toBe('a[href="/"]');
  });
});
