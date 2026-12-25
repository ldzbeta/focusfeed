import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { probeJson } from '../../src/engine/probe';

const fixture: unknown = JSON.parse(
  readFileSync(new URL('../../fixtures/sample-feed.json', import.meta.url), 'utf8'),
);

describe('probeJson', () => {
  it('extracts items in shape-probe order from the sample feed fixture', () => {
    const result = probeJson(fixture);
    expect(result.items.map((item) => item.kind)).toEqual(['post', 'reel', 'ad', 'post']);
    expect(result.stats.itemsSeen).toBe(4);
    expect(result.stats.unknownShapes).toBe(0);
    expect(result.items[0]).toMatchObject({
      pk: '1000000001',
      code: 'SYNTH_POST_1',
      author: 'dev_notes_demo',
      authorId: '20001',
      hasCaption: true,
    });
    expect(result.items[2]).toMatchObject({
      pk: '1000000003',
      author: 'sponsored_brand_demo',
      kind: 'ad',
    });
  });

  it('collects passive username -> pk pairs', () => {
    const result = probeJson(fixture);
    expect(result.idPairs).toEqual([
      { username: 'dev_notes_demo', pk: '20001' },
      { username: 'trending_reels_demo', pk: '20002' },
      { username: 'sponsored_brand_demo', pk: '20003' },
      { username: 'craft_wood_demo', pk: '20004' },
    ]);
  });

  it('marks empty feed-shaped payloads as unknown shapes without throwing', () => {
    const empty = probeJson({ data: { xdt_api__v1__feed__timeline__connection: { edges: [] } } });
    expect(empty.items).toEqual([]);
    expect(empty.stats.unknownShapes).toBe(1);
    expect(empty.stats.itemsSeen).toBe(0);

    expect(probeJson(null).items).toEqual([]);
    expect(probeJson('not json').stats.unknownShapes).toBe(0);
    expect(probeJson(42).stats.unknownShapes).toBe(0);
  });

  it('never mutates the input payload', () => {
    const before = JSON.stringify(fixture);
    probeJson(fixture);
    expect(JSON.stringify(fixture)).toBe(before);
  });

  it('terminates cleanly on cyclic objects', () => {
    const cyclic: Record<string, unknown> = { data: {} };
    (cyclic.data as Record<string, unknown>).self = cyclic;
    const result = probeJson(cyclic);
    expect(result.stats.nodesVisited).toBeLessThan(10);
    expect(result.items).toEqual([]);
  });

  it('detects suggested posts via is_suggested and following=false', () => {
    const result = probeJson({
      feed_items: [
        {
          pk: '1',
          code: 'A',
          product_type: 'feed',
          media_type: 1,
          user: { pk: '9', username: 'suggested_demo', friendship_status: { following: false } },
        },
        {
          pk: '2',
          code: 'B',
          product_type: 'feed',
          media_type: 1,
          is_suggested: true,
          user: { pk: '10', username: 'explicit_suggested' },
        },
        {
          pk: '3',
          code: 'C',
          product_type: 'feed',
          media_type: 1,
          user: { pk: '11', username: 'friend_demo', friendship_status: { following: true } },
        },
      ],
    });
    expect(result.items.map((item) => item.kind)).toEqual(['suggested', 'suggested', 'post']);
  });
});
