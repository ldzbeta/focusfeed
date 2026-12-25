import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  createRewrittenResponse,
  endpointOf,
  installInterceptor,
  inspectFetchResponse,
  isGraphqlErrorPayload,
  isInterceptableUrl,
  requestUrlFromInput,
  type ResponseObservation,
  type WindowLike,
} from '../../src/main-world/interceptor';
import { inspectBootstrapText } from '../../src/main-world/bootstrap';

const fixtureText = readFileSync(
  new URL('../../fixtures/sample-feed.json', import.meta.url),
  'utf8',
);
const ORIGIN = 'https://www.instagram.com';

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
    expect(await inspectFetchResponse(malformed, '/graphql/query', 'fetch')).toBeNull();

    const upstreamError = makeJsonResponse(fixtureText, 500);
    expect(await inspectFetchResponse(upstreamError, '/graphql/query', 'fetch')).toBeNull();

    const graphqlError = makeJsonResponse(JSON.stringify({ errors: [{ message: 'limited' }] }));
    expect(await inspectFetchResponse(graphqlError, '/graphql/query', 'fetch')).toBeNull();

    const notJson = new Response('ok', { status: 200 });
    expect(await inspectFetchResponse(notJson, '/graphql/query', 'fetch')).toBeNull();
  });

  it('strips transport headers and keeps status when rebuilding a rewritten response', () => {
    const original = makeJsonResponse(fixtureText, 201);
    const rewritten = createRewrittenResponse(original, { ok: true });
    expect(rewritten.status).toBe(201);
    expect(rewritten.headers.get('content-encoding')).toBeNull();
    expect(rewritten.headers.get('content-length')).toBeNull();
    expect(rewritten.headers.get('content-type')).toBe('application/json');
  });
});

describe('fetch interceptor patch', () => {
  function makeWindow(fetchImpl: typeof fetch): WindowLike {
    return {
      fetch: fetchImpl,
      location: { origin: ORIGIN, href: `${ORIGIN}/` },
    };
  }

  it('emits an observation for allowlisted JSON responses and returns the same Response', async () => {
    const original = makeJsonResponse(fixtureText);
    const fakeFetch: typeof fetch = () => Promise.resolve(original);
    const win = makeWindow(fakeFetch);
    const observations: ResponseObservation[] = [];

    const stop = installInterceptor(win, (obs) => observations.push(obs));
    const returned = await (win.fetch as typeof fetch)('/graphql/query/', { method: 'POST' });

    expect(returned).toBe(original);
    expect(await returned.text()).toBe(fixtureText); // clone read did not consume the page's body

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(observations).toHaveLength(1);
    expect(observations[0]).toMatchObject({
      source: 'fetch',
      endpoint: '/graphql/query/',
      status: 200,
    });
    expect(observations[0]!.result.items).toHaveLength(4);
    expect(observations[0]!.result.idPairs).toHaveLength(4);
    stop();
    expect(win.fetch).toBe(fakeFetch);
  });

  it('ignores non-allowlisted URLs and keeps fetch failures identical', async () => {
    const fakeFetch: typeof fetch = () => Promise.resolve(makeJsonResponse(fixtureText));
    const win = makeWindow(fakeFetch);
    const observations: ResponseObservation[] = [];
    const stop = installInterceptor(win, (obs) => observations.push(obs));

    await (win.fetch as typeof fetch)('/static/bundle.js');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(observations).toHaveLength(0);

    const failingError = new Error('network down');
    win.fetch = (() => Promise.reject(failingError)) as typeof fetch;
    await expect((win.fetch as typeof fetch)('/graphql/query/')).rejects.toBe(failingError);
    stop();
  });
});

describe('XHR interceptor patch', () => {
  it('emits an observation on loadend for allowlisted XHR requests', () => {
    class FakeXHR extends EventTarget {
      status = 200;
      responseType = '';
      responseText = fixtureText;
      response: unknown = null;
      openedUrl: string | null = null;
      open(_method: string, url: string): void {
        this.openedUrl = url;
      }
      send(_body?: unknown): void {
        // no-op in the fake
      }
    }

    const observations: ResponseObservation[] = [];
    const win: WindowLike = {
      location: { origin: ORIGIN, href: `${ORIGIN}/` },
      XMLHttpRequest: FakeXHR as unknown as typeof XMLHttpRequest,
    };
    const stop = installInterceptor(win, (obs) => observations.push(obs));

    const XHR = win.XMLHttpRequest as unknown as new () => XMLHttpRequest & EventTarget;
    const xhr = new XHR();
    xhr.open('POST', '/api/v1/feed/timeline/');
    xhr.send();
    xhr.dispatchEvent(new Event('loadend'));

    expect(observations).toHaveLength(1);
    expect(observations[0]).toMatchObject({
      source: 'xhr',
      endpoint: '/api/v1/feed/timeline/',
      status: 200,
    });
    expect(observations[0]!.result.items).toHaveLength(4);
    stop();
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
    expect(observation!.result.items).toHaveLength(1);

    // Feed fixture has no bootstrap markers -> skipped cheaply before JSON.parse.
    expect(inspectBootstrapText(fixtureText)).toBeNull();
    expect(inspectBootstrapText('{"data":{"time":123}}')).toBeNull();
    expect(inspectBootstrapText('{bad json with image_versions2')).toBeNull();
    expect(inspectBootstrapText('')).toBeNull();
  });
});
