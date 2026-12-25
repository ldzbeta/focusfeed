import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createRulesSnapshot } from '../../src/isolated/bridge';
import { filterJson } from '../../src/engine/engine';
import { createDefaultStore, type StoreV1 } from '../../src/shared/schema';
import type { StateSnapshot } from '../../src/shared/messages';

const fixture = JSON.parse(
  readFileSync(new URL('../../fixtures/sample-feed.json', import.meta.url), 'utf8'),
) as {
  data: {
    xdt_api__v1__feed__timeline__connection: {
      edges: { node: { media: { pk: string } } }[];
    };
  };
};

function fixturePks(json: unknown): string[] {
  return (json as typeof fixture).data.xdt_api__v1__feed__timeline__connection.edges.map(
    (edge) => edge.node.media.pk,
  );
}

describe('createRulesSnapshot', () => {
  it('carries keywords and the passive idMap so MAIN can rewrite responses', () => {
    const store: StoreV1 = createDefaultStore();
    store.idMap = { old_wood_handle: '20004' };
    const profile = store.profiles[0]!;
    profile.hide = {
      reels: false,
      dmReels: false,
      explore: false,
      suggested: false,
      sponsored: false,
      stories: false,
    };
    profile.followingOnly = false;
    profile.blockedUsers = [{ username: 'old_wood_handle' }];
    profile.keywords = [{ text: 'web dev', mode: 'contains', scope: ['hashtag'] }];

    const state: StateSnapshot = { store, effectiveProfile: profile };
    const snapshot = createRulesSnapshot(state);

    expect(snapshot.keywords).toEqual([
      { text: 'web dev', mode: 'contains', scope: ['hashtag'] },
    ]);
    expect(snapshot.idMap).toEqual({ old_wood_handle: '20004' });
    // Mutating the snapshot must not touch the stored state.
    snapshot.idMap.old_wood_handle = 'changed';
    snapshot.keywords[0]!.scope.push('caption');
    expect(store.idMap.old_wood_handle).toBe('20004');
    expect(profile.keywords[0]!.scope).toEqual(['hashtag']);

    // Reload the snapshot values into the engine that MAIN uses.
    const cleanSnapshot = createRulesSnapshot(state);
    const before = JSON.stringify(fixture);
    const result = filterJson(fixture, cleanSnapshot);
    // 1000000001 hidden by keyword, 1000000004 hidden by idMap block.
    expect(fixturePks(result.json)).toEqual(['1000000002', '1000000003']);
    expect(result.decisions[0]).toMatchObject({ action: 'hide', reason: 'keyword' });
    expect(result.decisions[3]).toMatchObject({ action: 'hide', reason: 'blocked-user' });
    expect(JSON.stringify(fixture)).toBe(before);
  });
});
