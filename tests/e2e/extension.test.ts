/**
 * Live-browser MV3 E2E: loads the built Chrome extension in Chromium, serves a
 * mock Instagram page with Playwright routing, and verifies that MAIN-world
 * fetch/XHR responses are rewritten by the active rules snapshot.
 *
 * Prerequisites (Playwright is not a project dependency):
 *   pnpm add -D playwright && pnpm exec playwright install chromium
 * Run with: pnpm test:e2e  (builds the extension first)
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDefaultStore, type StoreV1 } from '../../src/shared/schema';

interface Evaluator {
  evaluate<T>(fn: (arg: any) => T | Promise<T>, arg?: any): Promise<T>;
}

interface Page extends Evaluator {
  goto(url: string, options?: { waitUntil?: string }): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
}

interface Worker extends Evaluator {}

interface Route {
  request(): { url(): string };
  fulfill(options: { status: number; contentType?: string; body?: string }): Promise<void>;
}

interface BrowserContext {
  route(pattern: string, handler: (route: Route) => Promise<void> | void): Promise<void>;
  serviceWorkers(): Worker[];
  waitForEvent(event: 'serviceworker'): Promise<Worker>;
  pages(): Page[];
  newPage(): Promise<Page>;
  close(): Promise<void>;
}

interface ChromiumLauncher {
  launchPersistentContext(
    userDataDir: string,
    options: Record<string, unknown>,
  ): Promise<BrowserContext>;
}

const EXTENSION_PATH = resolve(__dirname, '../../.output/chrome-mv3');
const ORIGIN = 'https://www.instagram.com';
const EXPECTED_FULL = ['1000000001', '1000000002', '1000000003', '1000000004'];
const EXPECTED_FOCUS = ['1000000001', '1000000004'];

const fixtureText = readFileSync(
  resolve(__dirname, '../../fixtures/sample-feed.json'),
  'utf8',
);

const PAGE_HTML =
  '<!doctype html><html><head><title>Instagram mock</title></head><body><h1>mock</h1></body></html>';

let context: BrowserContext;
let page: Page;
let worker: Worker;
let userDataDir: string;

async function fetchPks(target: Page): Promise<{ status: number; pks: string[]; pageInfo: unknown }> {
  return target.evaluate(async () => {
    const res = await fetch('/graphql/query/?doc_id=e2e', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'doc_id=e2e',
    });
    const json = await res.json();
    const connection = json.data.xdt_api__v1__feed__timeline__connection;
    return {
      status: res.status,
      pks: connection.edges.map((edge: { node: { media: { pk: string } } }) => edge.node.media.pk),
      pageInfo: connection.page_info,
    };
  });
}

async function waitForPks(target: Page, expected: string[]): Promise<string[]> {
  let last: string[] = [];
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const result = await fetchPks(target);
    last = result.pks;
    if (JSON.stringify(last) === JSON.stringify(expected)) return last;
    await target.waitForTimeout(150);
  }
  return last;
}

async function reloadMockPage(): Promise<void> {
  await page.goto(`${ORIGIN}/`, { waitUntil: 'load' });
}

async function setStore(store: StoreV1): Promise<void> {
  await worker.evaluate(async (value) => {
    await (
      globalThis as unknown as {
        chrome: {
          storage: { local: { set: (items: Record<string, unknown>) => Promise<void> } };
        };
      }
    ).chrome.storage.local.set({ focusfeedStore: value });
  }, store);
}

describe('FocusFeed live browser E2E', () => {
  beforeAll(async () => {
    expect(existsSync(join(EXTENSION_PATH, 'manifest.json'))).toBe(true);

    // Playwright is installed separately (see file header), so load it
    // dynamically to keep it out of the project's static dependencies.
    const playwrightModuleName = 'playwright';
    const playwright = (await import(/* @vite-ignore */ playwrightModuleName)) as {
      chromium: ChromiumLauncher;
    };

    userDataDir = mkdtempSync(join(tmpdir(), 'focusfeed-e2e-'));
    context = await playwright.chromium.launchPersistentContext(userDataDir, {
      channel: 'chromium',
      headless: true,
      args: [
        '--no-sandbox',
        `--disable-extensions-except=${EXTENSION_PATH}`,
        `--load-extension=${EXTENSION_PATH}`,
      ],
    });

    await context.route(`${ORIGIN}/**`, async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === '/' || path === '/test') {
        await route.fulfill({ status: 200, contentType: 'text/html', body: PAGE_HTML });
        return;
      }
      if (path === '/graphql/query/' || path === '/graphql/query') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: fixtureText });
        return;
      }
      if (path === '/api/v1/feed/timeline/') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: fixtureText });
        return;
      }
      if (path === '/api/v1/feed/broken/') {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{bad json' });
        return;
      }
      if (path === '/api/v1/feed/graphql-error/') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ errors: [{ message: 'rate limited' }] }),
        });
        return;
      }
      await route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' });
    });

    worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    page = context.pages()[0] ?? (await context.newPage());
  });

  afterAll(async () => {
    await context?.close();
    if (userDataDir) rmSync(userDataDir, { recursive: true, force: true });
  });

  it('rewrites fetch and XHR JSON with the default Focus rules, and fails open on bad payloads', async () => {
    await reloadMockPage();

    // Default store = Focus preset: hide Reels and ads, keep the two posts.
    // Poll until the ISOLATED -> MAIN rules snapshot has arrived.
    const pks = await waitForPks(page, EXPECTED_FOCUS);
    expect(pks).toEqual(EXPECTED_FOCUS);

    const meta = await fetchPks(page);
    expect(meta.pageInfo).toEqual({
      has_next_page: true,
      end_cursor: 'SYNTH_CURSOR_PAGE_2',
    });

    // XHR with responseText.
    const xhrTextPks = await page.evaluate(async () => {
      const text = await new Promise<string>((resolvePromise, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('GET', '/api/v1/feed/timeline/');
        xhr.onload = () => resolvePromise(xhr.responseText);
        xhr.onerror = () => reject(new Error('xhr error'));
        xhr.send();
      });
      const json = JSON.parse(text);
      return json.data.xdt_api__v1__feed__timeline__connection.edges.map(
        (edge: { node: { media: { pk: string } } }) => edge.node.media.pk,
      );
    });
    expect(xhrTextPks).toEqual(EXPECTED_FOCUS);

    // XHR with responseType "json".
    const xhrJsonPks = await page.evaluate(async () => {
      const json = await new Promise<{
        data: {
          xdt_api__v1__feed__timeline__connection: {
            edges: { node: { media: { pk: string } } }[];
          };
        };
      }>((resolvePromise, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('GET', '/api/v1/feed/timeline/');
        xhr.responseType = 'json';
        xhr.onload = () => resolvePromise(xhr.response);
        xhr.onerror = () => reject(new Error('xhr error'));
        xhr.send();
      });
      return json.data.xdt_api__v1__feed__timeline__connection.edges.map(
        (edge) => edge.node.media.pk,
      );
    });
    expect(xhrJsonPks).toEqual(EXPECTED_FOCUS);

    // Fail open: malformed JSON and GraphQL HTTP 200 errors reach the page unchanged.
    const failOpen = await page.evaluate(async () => {
      const broken = await fetch('/api/v1/feed/broken/');
      const brokenText = await broken.text();
      const graphqlError = await fetch('/api/v1/feed/graphql-error/');
      const graphqlErrorJson = await graphqlError.json();
      return { brokenStatus: broken.status, brokenText, graphqlErrorJson };
    });
    expect(failOpen.brokenStatus).toBe(200);
    expect(failOpen.brokenText).toBe('{bad json');
    expect(failOpen.graphqlErrorJson).toEqual({ errors: [{ message: 'rate limited' }] });
  });

  it('applies keyword rules and idMap blocks from the active snapshot', async () => {
    const store = createDefaultStore();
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
    store.idMap = { old_wood_handle: '20004' };

    await setStore(store);
    await reloadMockPage();

    // 1000000001 hidden by hashtag keyword, 1000000004 hidden by idMap block.
    const expected = ['1000000002', '1000000003'];
    const pks = await waitForPks(page, expected);
    expect(pks).toEqual(expected);
  });

  it('passes every item through when the kill switch is on', async () => {
    const store = createDefaultStore();
    store.killSwitch = true;
    await setStore(store);
    await reloadMockPage();

    await page.waitForTimeout(500);
    const result = await fetchPks(page);
    expect(result.pks).toEqual(EXPECTED_FULL);
  });
});
