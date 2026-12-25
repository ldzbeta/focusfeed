import { describe, expect, it } from 'vitest';
import type { MediaItem } from '../../src/engine/detect';
import { evaluateItem, type EngineRules } from '../../src/engine/rules';

function makeItem(overrides: Partial<MediaItem> = {}): MediaItem {
  return {
    id: '1001',
    code: 'CODE_1',
    author: 'demo_user',
    authorId: '20001',
    caption: 'Hello world',
    hashtags: [],
    mentions: [],
    kind: 'post',
    isFollowing: true,
    ref: { parent: [], index: 0 },
    ...overrides,
  };
}

function makeRules(overrides: Partial<EngineRules> = {}): EngineRules {
  return {
    killSwitch: false,
    hide: {
      reels: false,
      dmReels: false,
      explore: false,
      suggested: false,
      sponsored: false,
      stories: false,
    },
    followingOnly: false,
    blockedUsers: [],
    whitelist: { enabled: false, users: [] },
    ...overrides,
  };
}

describe('evaluateItem precedence', () => {
  it('whitelist overrides block, hard hide, keywords, and AI', () => {
    const item = makeItem({ kind: 'reel', caption: 'flash sale now' });
    const decision = evaluateItem(
      item,
      makeRules({
        hide: {
          reels: true,
          dmReels: false,
          explore: false,
          suggested: false,
          sponsored: false,
          stories: false,
        },
        blockedUsers: [{ id: '20001', username: 'demo_user' }],
        whitelist: { enabled: true, users: [{ username: 'DEMO_USER' }] },
        keywords: [{ text: 'sale', mode: 'contains', scope: ['caption'] }],
        ai: { threshold: 0.5 },
      }),
      { aiScore: 0.99 },
    );
    expect(decision).toMatchObject({ action: 'keep', reason: 'whitelist' });
  });

  it('blocked user overrides hard hide toggles', () => {
    const decision = evaluateItem(
      makeItem({ kind: 'ad' }),
      makeRules({
        hide: {
          reels: false,
          dmReels: false,
          explore: false,
          suggested: false,
          sponsored: true,
          stories: false,
        },
        blockedUsers: [{ username: 'demo_user' }],
      }),
    );
    expect(decision).toMatchObject({ action: 'hide', reason: 'blocked-user' });
  });

  it('blocks by numeric pk even when the handle changed', () => {
    const decision = evaluateItem(
      makeItem({ author: 'new_handle_demo', authorId: '20001' }),
      makeRules({ blockedUsers: [{ id: '20001', username: 'old_handle_demo' }] }),
    );
    expect(decision).toMatchObject({ action: 'hide', reason: 'blocked-user' });
  });

  it('blocks through idMap when only the old username is listed', () => {
    const decision = evaluateItem(
      makeItem({ author: 'renamed_demo', authorId: '20001' }),
      makeRules({
        blockedUsers: [{ username: 'old_demo' }],
        idMap: { old_demo: '20001' },
      }),
    );
    expect(decision).toMatchObject({ action: 'hide', reason: 'blocked-user' });
  });

  it('maps hard hide toggles to their reasons', () => {
    const allHidden = makeRules({
      hide: {
        reels: true,
        dmReels: false,
        explore: false,
        suggested: true,
        sponsored: true,
        stories: true,
      },
    });
    expect(evaluateItem(makeItem({ kind: 'ad' }), allHidden)).toMatchObject({
      action: 'hide',
      reason: 'sponsored',
    });
    expect(evaluateItem(makeItem({ kind: 'reel' }), allHidden)).toMatchObject({
      action: 'hide',
      reason: 'reel',
    });
    expect(evaluateItem(makeItem({ kind: 'suggested' }), allHidden)).toMatchObject({
      action: 'hide',
      reason: 'suggested',
    });
    expect(evaluateItem(makeItem({ kind: 'story' }), allHidden)).toMatchObject({
      action: 'hide',
      reason: 'story',
    });
    expect(evaluateItem(makeItem({ kind: 'carousel' }), allHidden)).toMatchObject({
      action: 'keep',
      reason: 'none',
    });
  });

  it('followingOnly hides only items explicitly marked as not followed', () => {
    const rules = makeRules({ followingOnly: true });
    expect(evaluateItem(makeItem({ kind: 'suggested', isFollowing: false }), rules)).toMatchObject(
      { action: 'hide', reason: 'following-only' },
    );
    expect(evaluateItem(makeItem({ isFollowing: true }), rules)).toMatchObject({
      action: 'keep',
      reason: 'none',
    });
    const unknown = makeItem();
    delete unknown.isFollowing;
    expect(evaluateItem(unknown, rules)).toMatchObject({ action: 'keep', reason: 'none' });
  });

  it('kill switch keeps everything', () => {
    const decision = evaluateItem(
      makeItem({ kind: 'ad' }),
      makeRules({ killSwitch: true, blockedUsers: [{ id: '20001', username: 'demo_user' }] }),
    );
    expect(decision).toMatchObject({ action: 'keep', reason: 'kill-switch' });
  });
});

describe('keyword rules', () => {
  it('matches normalized captions with contains mode', () => {
    const decision = evaluateItem(
      makeItem({ caption: 'Massive GIVEAWAY — tag 3 friends' }),
      makeRules({ keywords: [{ text: 'giveaway', mode: 'contains', scope: ['caption'] }] }),
    );
    expect(decision).toMatchObject({
      action: 'hide',
      reason: 'keyword',
      keyword: 'giveaway',
    });
  });

  it('word mode uses boundaries and does not match inside longer words', () => {
    const rules = makeRules({
      keywords: [{ text: 'sale', mode: 'word', scope: ['caption'] }],
    });
    expect(evaluateItem(makeItem({ caption: 'Flash sale today' }), rules).action).toBe('hide');
    expect(evaluateItem(makeItem({ caption: 'Wholesale prices' }), rules).action).toBe('keep');

    const containsRules = makeRules({
      keywords: [{ text: 'sale', mode: 'contains', scope: ['caption'] }],
    });
    expect(evaluateItem(makeItem({ caption: 'Wholesale prices' }), containsRules).action).toBe(
      'hide',
    );
  });

  it('matches split hashtags in the hashtag scope', () => {
    const rules = makeRules({
      keywords: [{ text: 'web dev', mode: 'contains', scope: ['hashtag'] }],
    });
    const item = makeItem({
      caption: 'Clean architecture tips',
      hashtags: ['web dev', 'type script'],
    });
    expect(evaluateItem(item, rules)).toMatchObject({ action: 'hide', reason: 'keyword' });
    // Caption-scope rules do not look at hashtags.
    const captionOnly = makeRules({
      keywords: [{ text: 'web dev', mode: 'contains', scope: ['caption'] }],
    });
    expect(evaluateItem(item, captionOnly).action).toBe('keep');
  });

  it('supports regex rules and ignores invalid regexes', () => {
    const rules = makeRules({
      keywords: [{ text: '\\b\\d+% off\\b', mode: 'regex', scope: ['caption'] }],
    });
    expect(evaluateItem(makeItem({ caption: '50% off flash sale today only!' }), rules)).toMatchObject(
      { action: 'hide', reason: 'keyword' },
    );
    expect(evaluateItem(makeItem({ caption: 'Handmade wooden box' }), rules).action).toBe('keep');

    const broken = makeRules({
      keywords: [{ text: '([', mode: 'regex', scope: ['caption'] }],
    });
    expect(evaluateItem(makeItem({ caption: 'anything ([ here' }), broken).action).toBe('keep');
  });

  it('matches alt text only when alt scope is selected', () => {
    const item = makeItem({
      caption: 'Hand-restoring a bat',
      altText: 'Wooden cricket bat clamped on a workbench',
    });
    const altRule = makeRules({
      keywords: [{ text: 'workbench', mode: 'contains', scope: ['alt'] }],
    });
    expect(evaluateItem(item, altRule).action).toBe('hide');

    const captionRule = makeRules({
      keywords: [{ text: 'workbench', mode: 'contains', scope: ['caption'] }],
    });
    expect(evaluateItem(item, captionRule).action).toBe('keep');
  });

  it('ignores empty rule text and unsupported modes', () => {
    const rules = makeRules({
      keywords: [
        { text: '   ', mode: 'contains', scope: ['caption'] },
        { text: 'hello', mode: 'nope' as never, scope: ['caption'] },
      ],
    });
    expect(evaluateItem(makeItem({ caption: 'Hello world' }), rules).action).toBe('keep');
  });

  it('runs before the AI score gate', () => {
    const rules = makeRules({
      keywords: [{ text: 'giveaway', mode: 'contains', scope: ['caption'] }],
      ai: { threshold: 0.7 },
    });
    expect(
      evaluateItem(makeItem({ caption: 'Giveaway time' }), rules, { aiScore: 0.99 }),
    ).toMatchObject({ action: 'hide', reason: 'keyword' });
  });
});

describe('AI score gate', () => {
  it('hides only when a threshold is configured and the score reaches it', () => {
    const rules = makeRules({ ai: { threshold: 0.7 } });
    expect(evaluateItem(makeItem(), rules, { aiScore: 0.9 })).toMatchObject({
      action: 'hide',
      reason: 'ai',
    });
    expect(evaluateItem(makeItem(), rules, { aiScore: 0.2 })).toMatchObject({
      action: 'keep',
      reason: 'none',
    });
    // No AI config -> scores are ignored (fail open).
    expect(evaluateItem(makeItem(), makeRules(), { aiScore: 0.99 }).action).toBe('keep');
  });
});
