import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  createRewrittenResponse,
  endpointOf,
  installInterceptor,
  isGraphqlErrorPayload,
  isInterceptableUrl,
  requestUrlFromInput,
  rewriteFetchResponse,
  type ResponseObservation,
  type WindowLike,
} from '../../src/main-world/interceptor';
import { inspectBootstrapText } from '../../src/main-world/bootstrap';
import type { EngineRules } from '../../src/engine/rules';

const fixtureText = readFileSync(
  new URL('../../fixtures/sample-feed.json', import.meta.url),
  'utf8',
);
const ORIGIN = 'https://www.instagram.com';

interface FixtureShape {
  data: {
    xdt_api__v1__feed__timeline__connection: {
      edges: { node: { media: Record<string, unknown> } }[];
      page_info: { has_next_page: boolean; end_cursor: string };
    };
  };
}

function edgePks(json: unknown): unknown[] {
  const connection = (json as FixtureShape).data.xdt_api__v1__feed__timeline__connection;
  return connection.edges.map((edge) => edge.node.media.pk);
}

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

function makeJsonResponse(text: string, status = 200): Response {
  return new Response(text, {
    status,
    headers: {
      'content-type': 'application/json',
      'content-encoding': 'gzip',
      'content-length': String(text.length),
    },
  });
}

describe('interceptor URL allowlist', () => {
  it('accepts same-origin graphql/query and /api/v1/ paths only', () => {
    expect(isInterceptableUrl('/graphql/query/?doc_id=123', ORIGIN)).toBe(true);
    expect(isInterceptableUrl(`${ORIGIN}/graphql/query`, ORIGIN)).toBe(true);
    expect(isInterceptableUrl('/api/v1/feed/timeline/', ORIGIN)).toBe(true);
    expect(isInterceptableUrl('/api/v1/media/123/comments/', ORIGIN)).toBe(true);
    expect(isInterceptableUrl('/static/bundle.js', ORIGIN)).toBe(false);
    expect(isInterceptableUrl('/graphql/other', ORIGIN)).toBe(false);
    expect(isInterceptableUrl('https://evil.example/graphql/query', ORIGIN)).toBe(false);
    expect(isInterceptableUrl('not a url ://', ORIGIN)).toBe(false);
  });

  it('extracts simple path endpoints and request urls', () => {
    expect(endpointOf('/api/v1/feed/timeline/?x=1', ORIGIN)).toBe('/api/v1/feed/timeline/');
    expect(requestUrlFromInput('/graphql/query')).toBe('/graphql/query');
    expect(requestUrlFromInput(new URL('https://www.instagram.com/api/v1/x'))).toBe(
      'https://www.instagram.com/api/v1/x',
    );
    expect(requestUrlFromInput(new Request('https://www.instagram.com/graphql/query'))).toBe(
      'https://www.instagram.com/graphql/query',
    );
    expect(requestUrlFromInput(undefined)).toBeNull();
  });
});

describe('fail-open helpers', () => {
  it('detects GraphQL HTTP 200 errors without data', () => {
    expect(isGraphqlErrorPayload({ errors: [{ message: 'rate limited' }] })).toBe(true);
    expect(isGraphqlErrorPayload({ errors: [{ message: 'x' }], data: null })).toBe(true);
    expect(isGraphqlErrorPayload({ errors: [], data: { a: 1 } })).toBe(false);
    expect(isGraphqlErrorPayload({ data: { a: 1 } })).toBe(false);
    expect(isGraphqlErrorPayload(null)).toBe(false);
    expect(isGraphqlErrorPayload([])).toBe(false);
  });

  it('returns the original response untouched for malformed, empty, error, or graphql-error payloads', async () => {
    const malformed = makeJsonResponse('{not json');
    const malformedOutcome = await rewriteFetchResponse(
      malformed,
      '/graphql/query',
      'fetch',
      makeRules(),
    );
    expect(malformedOutcome.response).toBe(malformed);
    expect(malformedOutcome.observation).toBeNull();

    const upstreamError = makeJsonResponse(fixtureText, 500);
    const errorOutcome = await rewriteFetchResponse(
      upstreamError,
      '/graphql/query',
      'fetch',
      makeRules(),
    );
    expect(errorOutcome.response).toBe(upstreamError);
    expect(errorOutcome.observation).toBeNull();

    const graphqlError = makeJsonResponse(JSON.stringify({ errors: [{ message: 'limited' }] }));
    const graphqlOutcome = await rewriteFetchResponse(
      graphqlError,
      '/graphql/query',
      'fetch',
      makeRules(),
    );
    expect(graphqlOutcome.response).toBe(graphqlError);
    expect(graphqlOutcome.observation).toBeNull();

    const notJson = new Response('ok', { status: 200 });
    const notJsonOutcome = await rewriteFetchResponse(notJson, '/graphql/query', 'fetch', makeRules());
    expect(notJsonOutcome.response).toBe(notJson);
  });

  it('strips transport headers and keeps status when rebuilding a rewritten response', () => {
    const original = makeJsonResponse(fixtureText, 201);
    const rewritten = createRewrittenResponse(original, { ok: true });
    expect(rewritten.status).toBe(201);
    expect(rewritten.headers.get('content-encoding')).toBeNull();
    expect(rewritten.headers.get('content-length')).toBeNull();
    expect(rewritten.headers.get('content-type')).toBe('application/json');
  });

  it('rewrites the response when rules hide items and keeps the original when nothing matches', async () => {
    const original = makeJsonResponse(fixtureText);
    const hidden = await rewriteFetchResponse(original, '/graphql/query', 'fetch', makeRules());
    expect(hidden.response).not.toBe(original);
    expect(hidden.observation).not.toBeNull();
    expect(hidden.observation).toMatchObject({
      source: 'fetch',
      endpoint: '/graphql/query',
      status: 200,
      rewritten: true,
    });
    expect(hidden.observation!.stats).toMatchObject({
      itemsSeen: 4,
      itemsHidden: 2,
      itemsKept: 2,
      pagesEmptied: 0,
    });
    expect(edgePks(await hidden.response.json())).toEqual(['1000000001', '1000000004']);
    // The original body was only read through clone().
    expect(await original.text()).toBe(fixtureText);

    const passThrough = makeJsonResponse(fixtureText);
    const kept = await rewriteFetchResponse(passThrough, '/graphql/query', 'fetch', openRules());
    expect(kept.response).toBe(passThrough);
    expect(kept.observation).toMatchObject({ rewritten: false });
    expect(kept.observation!.stats.itemsHidden).toBe(0);
  });

  it('applies idMap blocks and keyword rules from the snapshot', async () => {
    const byIdMap = await rewriteFetchResponse(
      makeJsonResponse(fixtureText),
      '/graphql/query',
      'fetch',
      openRules({
        blockedUsers: [{ username: 'old_wood_handle' }],
        idMap: { old_wood_handle: '20004' },
      }),
    );
    expect(edgePks(await byIdMap.response.json())).not.toContain('1000000004');
    expect(byIdMap.observation!.items[3]).toMatchObject({
      action: 'hide',
      reason: 'blocked-user',
    });

    const byKeyword = await rewriteFetchResponse(
      makeJsonResponse(fixtureText),
      '/graphql/query',
      'fetch',
      openRules({ keywords: [{ text: 'web dev', mode: 'contains', scope: ['hashtag'] }] }),
    );
    expect(edgePks(await byKeyword.response.json())).not.toContain('1000000001');
    expect(byKeyword.observation!.items[0]).toMatchObject({
      action: 'hide',
      reason: 'keyword',
      keyword: 'web dev',
    });
  });
});

describe('fetch interceptor patch', () => {
  function makeWindow(fetchImpl: typeof fetch): WindowLike {
    return {
      fetch: fetchImpl,
      location: { origin: ORIGIN, href: `${ORIGIN}/` },
    };
  }

  it('rewrites allowlisted JSON responses and emits decisions', async () => {
    const original = makeJsonResponse(fixtureText);
    const fakeFetch: typeof fetch = () => Promise.resolve(original);
    const win = makeWindow(fakeFetch);
    const observations: ResponseObservation[] = [];

    const stop = installInterceptor(win, (obs) => observations.push(obs), {
      getRules: () => makeRules(),
    });
    const returned = await (win.fetch as typeof fetch)('/graphql/query/', { method: 'POST' });

    expect(returned).not.toBe(original);
    const body = (await returned.json()) as FixtureShape;
    expect(edgePks(body)).toEqual(['1000000001', '1000000004']);
    expect(body.data.xdt_api__v1__feed__timeline__connection.page_info).toEqual({
      has_next_page: true,
      end_cursor: 'SYNTH_CURSOR_PAGE_2',
    });
    // The page's original response object still holds the full upstream body.
    expect(await original.text()).toBe(fixtureText);

    expect(observations).toHaveLength(1);
    expect(observations[0]).toMatchObject({
      source: 'fetch',
      endpoint: '/graphql/query/',
      status: 200,
      rewritten: true,
    });
    expect(observations[0]!.items).toHaveLength(4);
    expect(observations[0]!.idPairs).toHaveLength(4);
    stop();
    expect(win.fetch).toBe(fakeFetch);
  });

  it('passes the original response through when no rules snapshot is synced yet', async () => {
    const original = makeJsonResponse(fixtureText);
    const fakeFetch: typeof fetch = () => Promise.resolve(original);
    const win = makeWindow(fakeFetch);
    const observations: ResponseObservation[] = [];

    const stop = installInterceptor(win, (obs) => observations.push(obs), {
      getRules: () => null,
    });
    const returned = await (win.fetch as typeof fetch)('/graphql/query/');
    expect(returned).toBe(original);
    expect(observations).toHaveLength(1);
    expect(observations[0]).toMatchObject({ rewritten: false });
    stop();
  });

  it('ignores non-allowlisted URLs and keeps fetch failures identical', async () => {
    const original = makeJsonResponse(fixtureText);
    const fakeFetch: typeof fetch = () => Promise.resolve(original);
    const win = makeWindow(fakeFetch);
    const observations: ResponseObservation[] = [];
    const stop = installInterceptor(win, (obs) => observations.push(obs), {
      getRules: () => makeRules(),
    });

    const returned = await (win.fetch as typeof fetch)('/static/bundle.js');
    expect(returned).toBe(original);
    expect(observations).toHaveLength(0);

    const failingError = new Error('network down');
    win.fetch = (() => Promise.reject(failingError)) as typeof fetch;
    await expect((win.fetch as typeof fetch)('/graphql/query/')).rejects.toBe(failingError);
    stop();
  });

  it('fails open when the rules provider throws', async () => {
    const original = makeJsonResponse(fixtureText);
    const win = makeWindow(() => Promise.resolve(original));
    const observations: ResponseObservation[] = [];
    const stop = installInterceptor(win, (obs) => observations.push(obs), {
      getRules: () => {
        throw new Error('boom');
      },
    });
    const returned = await (win.fetch as typeof fetch)('/graphql/query/');
    expect(returned).toBe(original);
    expect(observations[0]).toMatchObject({ rewritten: false });
    stop();
  });
});

describe('XHR interceptor patch', () => {
  class FakeXHR extends EventTarget {
    status = 200;
    responseType: XMLHttpRequestResponseType = '';
    readyState = 4;
    private bodyText: string;
    openedUrl: string | null = null;

    constructor(bodyText: string = fixtureText) {
      super();
      this.bodyText = bodyText;
    }

    get responseText(): string {
      return this.bodyText;
    }

    get response(): unknown {
      if (this.responseType === 'json') return JSON.parse(this.bodyText);
      return this.bodyText;
    }

    open(_method: string, url: string): void {
      this.openedUrl = url;
    }

    send(_body?: unknown): void {
      // no-op in the fake
    }
  }

  function makeXhrWindow(): WindowLike {
    return {
      location: { origin: ORIGIN, href: `${ORIGIN}/` },
      XMLHttpRequest: FakeXHR as unknown as typeof XMLHttpRequest,
    };
  }

  it('rewrites responseText and response for allowlisted XHR requests', () => {
    const observations: ResponseObservation[] = [];
    const win = makeXhrWindow();
    const stop = installInterceptor(win, (obs) => observations.push(obs), {
      getRules: () => makeRules(),
    });

    const XHR = win.XMLHttpRequest as unknown as typeof FakeXHR;
    const xhr = new XHR();
    xhr.open('POST', '/api/v1/feed/timeline/');
    xhr.send();
    // The page reads the body, then loadend fires; the observation is emitted once.
    const filtered = JSON.parse(xhr.responseText) as FixtureShape;
    expect(edgePks(filtered)).toEqual(['1000000001', '1000000004']);
    xhr.dispatchEvent(new Event('loadend'));

    expect(observations).toHaveLength(1);
    expect(observations[0]).toMatchObject({
      source: 'xhr',
      endpoint: '/api/v1/feed/timeline/',
      status: 200,
      rewritten: true,
    });
    expect(observations[0]!.stats.itemsHidden).toBe(2);

    // responseType "json" returns the filtered object.
    xhr.responseType = 'json';
    xhr.open('POST', '/api/v1/feed/timeline/');
    xhr.send();
    expect(edgePks(xhr.response)).toEqual(['1000000001', '1000000004']);
    stop();
  });

  it('keeps malformed XHR bodies untouched and emits no report', () => {
    const observations: ResponseObservation[] = [];
    const win = makeXhrWindow();
    const stop = installInterceptor(win, (obs) => observations.push(obs), {
      getRules: () => makeRules(),
    });
    const XHR = win.XMLHttpRequest as unknown as typeof FakeXHR;

    const xhr = new XHR('{not json');
    xhr.open('GET', '/api/v1/feed/timeline/');
    xhr.send();
    expect(xhr.responseText).toBe('{not json');
    xhr.dispatchEvent(new Event('loadend'));
    expect(observations).toHaveLength(0);

    // No snapshot yet: pass through unchanged.
    const original = new XHR();
    stop();
    const stop2 = installInterceptor(
      win,
      (obs) => observations.push(obs),
      { getRules: () => null },
    );
    original.open('GET', '/api/v1/feed/timeline/');
    original.send();
    expect(original.responseText).toBe(fixtureText);
    expect(observations[0]).toMatchObject({ rewritten: false });
    stop2();
  });
});

describe('bootstrap script scanner', () => {
  it('probes bootstrap JSON scripts with markers and skips others', () => {
    const bootstrapText = JSON.stringify({
      data: {
        feed_items: [
          {
            pk: '1',
            code: 'BOOT_1',
            product_type: 'feed',
            media_type: 1,
            image_versions2: { candidates: [] },
            user: { pk: '2', username: 'bootstrap_demo', friendship_status: { following: true } },
          },
        ],
      },
    });
    const observation = inspectBootstrapText(bootstrapText);
    expect(observation).not.toBeNull();
    expect(observation!.source).toBe('bootstrap');
    expect(observation!.status).toBeNull();
    expect(observation!.rewritten).toBe(false);
    expect(observation!.items).toHaveLength(1);
    expect(observation!.stats.itemsSeen).toBe(1);

    // Feed fixture has no bootstrap markers -> skipped cheaply before JSON.parse.
    expect(inspectBootstrapText(fixtureText)).toBeNull();
    expect(inspectBootstrapText('{"data":{"time":123}}')).toBeNull();
    expect(inspectBootstrapText('{bad json with image_versions2')).toBeNull();
    expect(inspectBootstrapText('')).toBeNull();
  });
});
