/**
 * MAIN-world fetch / XMLHttpRequest interceptor skeleton (Phase 2).
 *
 * Hard boundaries (docs/PLAN.md §4.2):
 * - NEVER reference chrome.* / browser.* here (unavailable in MAIN world).
 * - NEVER hook <video> playback prototypes or media controls.
 * - Fail open everywhere: any error returns the original response untouched.
 * - Read the cloned response body exactly once via `res.clone().text()`.
 *
 * Phase 2 behaviour: passive observation only. It logs parsed item summaries
 * through the CustomEvent bridge and returns the original response with zero
 * added latency. Phase 3 will turn on JSON rewriting (`createRewrittenResponse`
 * is already prepared and tested).
 */
import { probeJson, type ProbeResult } from '../engine/probe';
import type { ProbeSource } from '../shared/channel';

const GRAPHQL_QUERY_PATH = /^\/graphql\/query\/?$/;
const API_V1_PREFIX = '/api/v1/';
const STRIPPED_RESPONSE_HEADERS = [
  'content-encoding',
  'content-length',
  'transfer-encoding',
] as const;

export interface ResponseObservation {
  source: ProbeSource;
  endpoint: string;
  status: number | null;
  result: ProbeResult;
  latencyMs: number;
}

export type ReportEmitter = (observation: ResponseObservation) => void;

export interface WindowLike {
  fetch?: typeof fetch;
  XMLHttpRequest?: typeof XMLHttpRequest;
  location: { origin: string; href?: string };
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Cheap URL allowlist: only same-origin `/graphql/query` and `/api/v1/...`
 * responses are inspected. Static assets and telemetry pass through untouched.
 */
export function isInterceptableUrl(url: string, pageOrigin: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url, pageOrigin);
  } catch {
    return false;
  }
  if (parsed.origin !== pageOrigin) return false;
  return GRAPHQL_QUERY_PATH.test(parsed.pathname) || parsed.pathname.startsWith(API_V1_PREFIX);
}

export function endpointOf(url: string, pageOrigin: string): string {
  try {
    const parsed = new URL(url, pageOrigin);
    return parsed.pathname;
  } catch {
    return url;
  }
}

export function requestUrlFromInput(input: RequestInfo | URL | undefined): string | null {
  if (input === undefined) return null;
  if (typeof input === 'string') return input;
  if (typeof input === 'object' && input !== null) {
    if ('href' in input && typeof (input as URL).href === 'string') {
      return (input as URL).href;
    }
    if ('url' in input && typeof (input as Request).url === 'string') {
      return (input as Request).url;
    }
  }
  return null;
}

/**
 * GraphQL returns HTTP 200 with an `errors` array on rate limits / failures.
 * Treat `json.errors && !json.data` as an upstream error and fail open.
 */
export function isGraphqlErrorPayload(json: unknown): boolean {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return false;
  const record = json as Record<string, unknown>;
  const errors = record.errors;
  if (errors === undefined || errors === null) return false;
  if (Array.isArray(errors) && errors.length === 0) return false;
  return record.data === undefined || record.data === null;
}

/**
 * Rebuilds a Response with a rewritten JSON body. Strips transport headers
 * (`content-encoding`, `content-length`, `transfer-encoding`) so Chromium
 * decodes the new plain-text body cleanly.
 */
export function createRewrittenResponse(original: Response, json: unknown): Response {
  const headers = new Headers(original.headers);
  for (const name of STRIPPED_RESPONSE_HEADERS) {
    headers.delete(name);
  }
  headers.set('content-type', 'application/json');
  return new Response(JSON.stringify(json), {
    status: original.status,
    statusText: original.statusText,
    headers,
  });
}

/** Probes a parsed JSON payload. Returns null for GraphQL error payloads. */
export function inspectParsedJson(
  json: unknown,
  endpoint: string,
  status: number | null,
  source: ProbeSource,
): ResponseObservation | null {
  if (isGraphqlErrorPayload(json)) return null;
  const started = nowMs();
  const result = probeJson(json);
  const latencyMs = nowMs() - started;
  return { source, endpoint, status, result, latencyMs };
}

/**
 * Reads the cloned body exactly once (`res.clone().text()`), probes it, and
 * never throws. The original `response` is always returned unchanged.
 */
export async function inspectFetchResponse(
  response: Response,
  endpoint: string,
  source: ProbeSource,
): Promise<ResponseObservation | null> {
  if (!response || typeof response.clone !== 'function' || response.ok !== true) return null;
  const raw = await response.clone().text();
  if (!raw) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  return inspectParsedJson(json, endpoint, response.status, source);
}

function installFetchInterceptor(win: WindowLike, emit: ReportEmitter): () => void {
  const originalFetch = win.fetch;
  if (typeof originalFetch !== 'function') return () => undefined;

  const patched: typeof fetch = function (
    this: unknown,
    ...args: Parameters<typeof fetch>
  ): ReturnType<typeof fetch> {
    const responsePromise = originalFetch.apply(this, args);
    try {
      const url = requestUrlFromInput(args[0]);
      if (url === null || !isInterceptableUrl(url, win.location.origin)) {
        return responsePromise;
      }
      const endpoint = endpointOf(url, win.location.origin);
      // Observe asynchronously so the page receives the original response
      // immediately (zero added latency, full fail-open).
      void responsePromise
        .then((response) =>
          inspectFetchResponse(response, endpoint, 'fetch')
            .then((observation) => {
              if (observation) emit(observation);
            })
            .catch(() => undefined),
        )
        .catch(() => undefined);
    } catch {
      // Fail open: any interceptor-side error leaves the original fetch intact.
    }
    return responsePromise;
  };

  win.fetch = patched;
  return () => {
    if (win.fetch === patched) win.fetch = originalFetch;
  };
}

function installXhrInterceptor(win: WindowLike, emit: ReportEmitter): () => void {
  const XHR = win.XMLHttpRequest;
  if (!XHR || !XHR.prototype) return () => undefined;

  const proto = XHR.prototype;
  const originalOpen = proto.open;
  const originalSend = proto.send;
  const requestUrls = new WeakMap<XMLHttpRequest, string>();

  proto.open = function (
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ): void {
    try {
      requestUrls.set(this, typeof url === 'string' ? url : url.href);
    } catch {
      // ignore
    }
    (originalOpen as unknown as (...a: unknown[]) => void).apply(this, [method, url, ...rest]);
  } as typeof proto.open;

  proto.send = function (this: XMLHttpRequest, ...args: unknown[]): void {
    try {
      const url = requestUrls.get(this);
      if (url !== undefined && isInterceptableUrl(url, win.location.origin)) {
        const endpoint = endpointOf(url, win.location.origin);
        this.addEventListener('loadend', () => {
          try {
            inspectXhrPayload(this, endpoint, emit);
          } catch {
            // Fail open: never break XHR consumers.
          }
        });
      }
    } catch {
      // ignore
    }
    (originalSend as unknown as (...a: unknown[]) => void).apply(this, args);
  } as typeof proto.send;

  return () => {
    proto.open = originalOpen;
    proto.send = originalSend;
  };
}

function inspectXhrPayload(
  xhr: XMLHttpRequest,
  endpoint: string,
  emit: ReportEmitter,
): void {
  if (xhr.status < 200 || xhr.status >= 300) return;

  const responseType = xhr.responseType;
  let json: unknown;
  if (responseType === '' || responseType === 'text') {
    const raw = xhr.responseText;
    if (typeof raw !== 'string' || raw.length === 0) return;
    try {
      json = JSON.parse(raw);
    } catch {
      return;
    }
  } else if (responseType === 'json') {
    const parsed: unknown = xhr.response;
    if (parsed === null || typeof parsed !== 'object') return;
    json = parsed;
  } else {
    // blob / arraybuffer / document responses are not feed JSON — skip.
    return;
  }

  const observation = inspectParsedJson(json, endpoint, xhr.status, 'xhr');
  if (observation) emit(observation);
}

const installedWindows = new WeakSet<object>();

/** Installs fetch + XHR patches on `win`. Idempotent; returns a cleanup fn. */
export function installInterceptor(win: WindowLike, emit: ReportEmitter): () => void {
  if (installedWindows.has(win)) return () => undefined;
  installedWindows.add(win);
  const stopFetch = installFetchInterceptor(win, emit);
  const stopXhr = installXhrInterceptor(win, emit);
  return () => {
    installedWindows.delete(win);
    stopFetch();
    stopXhr();
  };
}
