import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { filterJson, filterJsonText, type EngineRules } from '../../src/engine/engine';

interface FixtureEdge {
  node: { media: Record<string, unknown> };
}
interface FixtureShape {
  data: {
    xdt_api__v1__feed__timeline__connection: {
      edges: FixtureEdge[];
      page_info: { has_next_page: boolean; end_cursor: string };
    };
  };
}

const fixtureText = readFileSync(
  new URL('../../fixtures/sample-feed.json', import.meta.url),
  'utf8',
);
const fixture = JSON.parse(fixtureText) as FixtureShape;

function makeRules(overrides: Partial<EngineRules> = {}): EngineRules {
  return {
    killSwitch: false,
    hide: {
      reels: true,
      dmReels: true,
      explore: true,
      suggested: true,
      sponsored: true,
      stories: false,
    },
    followingOnly: false,
    blockedUsers: [],
    whitelist: { enabled: false, users: [] },
    ...overrides,
  };
}

function openRules(overrides: Partial<EngineRules> = {}): EngineRules {
  return makeRules({
    hide: {
      reels: false,
      dmReels: false,
      explore: false,
      suggested: false,
      sponsored: false,
      stories: false,
    },
    ...overrides,
  });
}

function connectionOf(json: unknown): FixtureShape['data']['xdt_api__v1__feed__timeline__connection'] {
  return (json as FixtureShape).data.xdt_api__v1__feed__timeline__connection;
}

function mediaOf(edge: FixtureEdge): Record<string, unknown> {
  return edge.node.media;
}

describe('filterJson on fixtures/sample-feed.json', () => {
  it('hides Reels-in-feed and ads and keeps the two normal posts in order', () => {
    const before = JSON.stringify(fixture);
    const result = filterJson(fixture, makeRules());

    expect(result.stats).toMatchObject({
      itemsSeen: 4,
      itemsHidden: 2,
      itemsKept: 2,
      unknownShapes: 0,
      pagesEmptied: 0,
    });
    expect(result.decisions.map((d) => [d.kind, d.action, d.reason])).toEqual([
      ['post', 'keep', 'none'],
      ['reel', 'hide', 'reel'],
      ['ad', 'hide', 'sponsored'],
      ['post', 'keep', 'none'],
    ]);

    const edges = connectionOf(result.json).edges;
    expect(edges).toHaveLength(2);
    expect(edges.map((edge) => mediaOf(edge).pk)).toEqual(['1000000001', '1000000004']);

    // Pagination metadata and sibling keys survive.
    expect(connectionOf(result.json).page_info).toEqual({
      has_next_page: true,
      end_cursor: 'SYNTH_CURSOR_PAGE_2',
    });
    expect(Object.keys((result.json as FixtureShape).data)).toEqual([
      'xdt_api__v1__feed__timeline__connection',
    ]);

    // Passive id map pairs are discovered.
    expect(result.discoveredIds).toEqual([
      { username: 'dev_notes_demo', pk: '20001' },
      { username: 'trending_reels_demo', pk: '20002' },
      { username: 'sponsored_brand_demo', pk: '20003' },
      { username: 'craft_wood_demo', pk: '20004' },
    ]);

    // The input payload is never mutated.
    expect(JSON.stringify(fixture)).toBe(before);
    expect(connectionOf(fixture).edges).toHaveLength(4);
  });

  it('parses raw response text and filters it', () => {
    const result = filterJsonText(fixtureText, makeRules());
    expect(result).not.toBeNull();
    expect(connectionOf(result!.json).edges.map((edge) => mediaOf(edge).pk)).toEqual([
      '1000000001',
      '1000000004',
    ]);
  });

  it('keeps the payload untouched when no rule matches', () => {
    const result = filterJson(fixture, openRules());
    expect(result.json).toBe(fixture);
    expect(result.stats.itemsHidden).toBe(0);
    expect(result.decisions.every((d) => d.action === 'keep')).toBe(true);
  });

  it('blocks by numeric pk', () => {
    const result = filterJson(
      fixture,
      openRules({ blockedUsers: [{ id: '20004', username: 'some_handle' }] }),
    );
    const edges = connectionOf(result.json).edges;
    expect(edges.map((edge) => mediaOf(edge).pk)).toEqual([
      '1000000001',
      '1000000002',
      '1000000003',
    ]);
    expect(result.decisions[3]).toMatchObject({ action: 'hide', reason: 'blocked-user' });
    expect(result.stats.itemsHidden).toBe(1);
  });

  it('blocks by username and by idMap after a handle rename', () => {
    const byName = filterJson(
      fixture,
      openRules({ blockedUsers: [{ username: 'CRAFT_WOOD_DEMO' }] }),
    );
    expect(connectionOf(byName.json).edges).toHaveLength(3);

    const byIdMap = filterJson(
      fixture,
      openRules({
        blockedUsers: [{ username: 'old_wood_handle' }],
        idMap: { old_wood_handle: '20004' },
      }),
    );
    expect(connectionOf(byIdMap.json).edges).toHaveLength(3);
    expect(connectionOf(byIdMap.json).edges.map((edge) => mediaOf(edge).pk)).not.toContain(
      '1000000004',
    );
  });

  it('lets a whitelist entry override blocks, hard hides, and keywords', () => {
    const result = filterJson(
      fixture,
      makeRules({
        blockedUsers: [{ username: 'dev_notes_demo' }, { username: 'trending_reels_demo' }],
        whitelist: {
          enabled: true,
          users: [{ username: 'dev_notes_demo' }, { username: 'trending_reels_demo' }],
        },
        followingOnly: true,
        keywords: [{ text: 'typescript', mode: 'contains', scope: ['caption', 'hashtag'] }],
      }),
    );

    const decisions = result.decisions;
    expect(decisions[0]).toMatchObject({ action: 'keep', reason: 'whitelist' });
    expect(decisions[1]).toMatchObject({ action: 'keep', reason: 'whitelist' });
    // Ads and unfollowed posts are still handled by normal rules.
    expect(decisions[2]).toMatchObject({ action: 'hide', reason: 'sponsored' });
    expect(decisions[3]).toMatchObject({ action: 'keep', reason: 'none' });
  });

  it('hides posts by hashtag, word, regex, and alt-text keyword rules', () => {
    const byHashtag = filterJson(
      fixture,
      openRules({
        keywords: [{ text: 'web dev', mode: 'contains', scope: ['hashtag'] }],
      }),
    );
    expect(connectionOf(byHashtag.json).edges.map((edge) => mediaOf(edge).pk)).toEqual([
      '1000000002',
      '1000000003',
      '1000000004',
    ]);
    expect(byHashtag.decisions[0]).toMatchObject({
      action: 'hide',
      reason: 'keyword',
      keyword: 'web dev',
    });

    const byRegex = filterJson(
      fixture,
      openRules({
        keywords: [{ text: '\\b\\d+% off\\b', mode: 'regex', scope: ['caption'] }],
      }),
    );
    expect(connectionOf(byRegex.json).edges.map((edge) => mediaOf(edge).pk)).not.toContain(
      '1000000003',
    );

    const byAlt = filterJson(
      fixture,
      openRules({
        keywords: [{ text: 'workbench', mode: 'word', scope: ['alt'] }],
      }),
    );
    expect(connectionOf(byAlt.json).edges.map((edge) => mediaOf(edge).pk)).not.toContain(
      '1000000004',
    );

    const captionOnly = filterJson(
      fixture,
      openRules({
        keywords: [{ text: 'workbench', mode: 'word', scope: ['caption'] }],
      }),
    );
    expect(connectionOf(captionOnly.json).edges).toHaveLength(4);
  });

  it('empties a page safely when every item is hidden and keeps pagination metadata', () => {
    const result = filterJson(
      fixture,
      openRules({
        blockedUsers: [
          { username: 'dev_notes_demo' },
          { username: 'trending_reels_demo' },
          { username: 'sponsored_brand_demo' },
          { username: 'craft_wood_demo' },
        ],
      }),
    );

    const connection = connectionOf(result.json);
    expect(connection.edges).toEqual([]);
    expect(connection.page_info).toEqual({
      has_next_page: true,
      end_cursor: 'SYNTH_CURSOR_PAGE_2',
    });
    expect(result.stats).toMatchObject({
      itemsSeen: 4,
      itemsHidden: 4,
      itemsKept: 0,
      pagesEmptied: 1,
    });
    expect(result.decisions.every((d) => d.action === 'hide')).toBe(true);
  });

  it('respects the kill switch and returns the original reference', () => {
    const result = filterJson(fixture, makeRules({ killSwitch: true }));
    expect(result.json).toBe(fixture);
    expect(result.decisions).toEqual([]);
    expect(result.stats.itemsSeen).toBe(0);
  });
});

describe('filterJson on other shapes', () => {
  it('detects and hides stories, suggested posts, and leaves carousels unless matched', () => {
    const payload = {
      items: [
        {
          pk: '11',
          code: 'STORY_1',
          reel_type: 'story',
          media_type: 1,
          user: { pk: '1', username: 'story_user' },
        },
        {
          pk: '12',
          code: 'CARR_1',
          media_type: 8,
          carousel_media: [{ pk: '12a', media_type: 1 }],
          user: { pk: '2', username: 'carr_user', friendship_status: { following: true } },
        },
        {
          pk: '13',
          code: 'SUGG_1',
          media_type: 1,
          is_suggested: true,
          user: { pk: '3', username: 'sugg_user' },
        },
      ],
    };

    const result = filterJson(payload, makeRules({ hide: { ...makeRules().hide, stories: true } }));
    expect(result.decisions.map((d) => [d.kind, d.reason])).toEqual([
      ['story', 'story'],
      ['carousel', 'none'],
      ['suggested', 'suggested'],
    ]);
    // Carousel slides are not counted as separate items.
    expect(result.stats.itemsSeen).toBe(3);
    expect(result.json).toEqual({ items: [(payload.items[1])] });
    // Input unchanged.
    expect(payload.items).toHaveLength(3);
  });

  it('applies followingOnly and fails open when follow state is unknown', () => {
    const payload = {
      feed_items: [
        {
          pk: '21',
          code: 'A',
          media_type: 1,
          user: { pk: '1', username: 'u1', friendship_status: { following: false } },
        },
        {
          pk: '22',
          code: 'B',
          media_type: 1,
          user: { pk: '2', username: 'u2', friendship_status: { following: true } },
        },
        {
          pk: '23',
          code: 'C',
          media_type: 1,
          user: { pk: '3', username: 'u3' },
        },
      ],
    };

    const result = filterJson(payload, openRules({ followingOnly: true }));
    // First item is classified as suggested (following=false) and hidden by
    // followingOnly; unknown follow state is kept.
    expect(result.decisions.map((d) => [d.kind, d.action, d.reason])).toEqual([
      ['suggested', 'hide', 'following-only'],
      ['post', 'keep', 'none'],
      ['post', 'keep', 'none'],
    ]);
    expect((result.json as typeof payload).feed_items.map((item) => item.pk)).toEqual([
      '22',
      '23',
    ]);
  });

  it('applies AI scores only when configured and passed by item id', () => {
    const result = filterJson(
      fixture,
      openRules({ ai: { threshold: 0.7 } }),
      { aiScores: { '1000000001': 0.9, '1000000004': 0.1 } },
    );
    expect(result.decisions[0]).toMatchObject({ action: 'hide', reason: 'ai' });
    expect(result.decisions[3]).toMatchObject({ action: 'keep', reason: 'none' });
  });

  it('keeps an item that cannot be detached from a list (fail open)', () => {
    const payload = {
      media: {
        pk: '31',
        code: 'ROOT_MEDIA',
        media_type: 1,
        user: { pk: '5', username: 'solo_user' },
      },
    };
    const result = filterJson(payload, openRules({ blockedUsers: [{ username: 'solo_user' }] }));
    expect(result.decisions[0]).toMatchObject({ action: 'keep', reason: 'none' });
    expect(result.stats.itemsHidden).toBe(0);
    expect(result.json).toBe(payload);
  });
});

describe('fail-open contract', () => {
  it('returns null or the original value for malformed input', () => {
    expect(filterJsonText('{not json', makeRules())).toBeNull();
    expect(filterJsonText('', makeRules())).toBeNull();
    expect(filterJsonText(null as unknown as string, makeRules())).toBeNull();

    const result = filterJson(null, makeRules());
    expect(result.json).toBeNull();
    expect(result.decisions).toEqual([]);
    expect(result.stats.itemsSeen).toBe(0);

    const stringResult = filterJson('plain', makeRules());
    expect(stringResult.json).toBe('plain');
  });

  it('fails open on GraphQL error payloads', () => {
    const payload = { errors: [{ message: 'rate limited' }] };
    const result = filterJson(payload, makeRules());
    expect(result.json).toBe(payload);
    expect(result.decisions).toEqual([]);

    // Errors with data are partial successes and still get filtered.
    const partial = { errors: [{ message: 'partial' }], data: { feed_items: [] } };
    expect(filterJson(partial, makeRules()).stats.unknownShapes).toBe(1);
  });

  it('flags feed-shaped payloads with no items as unknown shapes', () => {
    const result = filterJson({ data: { xdt_api__feed: { edges: [] } } }, makeRules());
    expect(result.stats.itemsSeen).toBe(0);
    expect(result.stats.unknownShapes).toBe(1);

    const plain = filterJson({ random: true }, makeRules());
    expect(plain.stats.unknownShapes).toBe(0);
  });

  it('terminates cleanly on cyclic and very deep objects', () => {
    const cyclic: Record<string, unknown> = { data: { edges: [] } };
    (cyclic.data as Record<string, unknown>).self = cyclic;
    const cyclicResult = filterJson(cyclic, makeRules());
    expect(cyclicResult.stats.nodesVisited).toBeLessThan(20);
    expect(cyclicResult.decisions).toEqual([]);

    let deep: Record<string, unknown> = {
      pk: '41',
      code: 'DEEP',
      media_type: 1,
      user: { pk: '6', username: 'deep_user' },
    };
    for (let i = 0; i < 200; i += 1) deep = { wrapper: deep };
    const deepResult = filterJson(deep, openRules({ blockedUsers: [{ username: 'deep_user' }] }));
    expect(deepResult.decisions).toEqual([]);
    expect(deepResult.json).toBe(deep);
  });

  it('respects node limits without throwing on huge arrays', () => {
    const huge = {
      items: Array.from({ length: 200 }, (_, i) => ({
        pk: String(1000 + i),
        code: `H_${i}`,
        media_type: 1,
        user: { pk: String(2000 + i), username: `user_${i}` },
      })),
    };
    const result = filterJson(huge, makeRules(), { maxNodes: 100 });
    expect(result.stats.nodesVisited).toBeLessThanOrEqual(100);
    expect(result.stats.itemsSeen).toBeGreaterThan(0);
    const inputBefore = huge.items.length;
    expect(inputBefore).toBe(200);
  });

  it('does not mutate the payload when items are hidden from nested Relay edges', () => {
    const before = JSON.stringify(fixture);
    filterJson(fixture, makeRules());
    expect(JSON.stringify(fixture)).toBe(before);
  });
});
