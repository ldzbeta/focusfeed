/**
 * MAIN-world fetch / XMLHttpRequest interceptor (Phase 3: live JSON rewriting).
 *
 * Hard boundaries (docs/PLAN.md §4.2):
 * - NEVER reference chrome.* / browser.* here (unavailable in MAIN world).
 * - NEVER hook <video> playback prototypes or media controls.
 * - Fail open everywhere: any error returns the original response untouched.
 * - Read the cloned response body exactly once via `res.clone().text()`.
 *
 * The latest compiled rules snapshot is read at response time. With no
 * snapshot yet (or with the kill switch on) responses pass through unchanged.
 */
import { filterJson, isGraphqlErrorPayload, type FilterResult } from '../engine/engine';
import type { EngineRules } from '../engine/rules';
import type { IdPair } from '../engine/probe';
import type { ProbeSource, ReportItem } from '../shared/channel';

const GRAPHQL_QUERY_PATH = /^\/graphql\/query\/?$/;
const API_V1_PREFIX = '/api/v1/';
const STRIPPED_RESPONSE_HEADERS = [
  'content-encoding',
  'content-length',
  'transfer-encoding',
] as const;

export { isGraphqlErrorPayload };

const PASS_THROUGH_RULES: EngineRules = {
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
};

export interface ResponseObservation {
  source: ProbeSource;
  endpoint: string;
  status: number | null;
  items: ReportItem[];
  idPairs: IdPair[];
  stats: FilterResult['stats'];
  latencyMs: number;
  rewritten: boolean;
}

export type ReportEmitter = (observation: ResponseObservation) => void;
export type RulesProvider = () => EngineRules | null;

export interface InterceptorOptions {
  /** Latest compiled rules snapshot, read at response time. Null = fail open. */
  getRules?: RulesProvider;
}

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

function safeRules(getRules: RulesProvider | undefined): EngineRules | null {
  if (typeof getRules !== 'function') return null;
  try {
    const rules = getRules();
    return rules !== null && typeof rules === 'object' ? rules : null;
  } catch {
    return null;
  }
}

function safeEmit(emit: ReportEmitter, observation: ResponseObservation): void {
  try {
    emit(observation);
  } catch {
    // Fail open: reporting must never affect the page.
  }
}

export interface FilteredPayload {
  json: unknown;
  rewritten: boolean;
  observation: ResponseObservation;
}

/**
 * Runs the pure engine on a parsed payload. Returns null for GraphQL error
 * payloads so the caller fails open without reporting.
 */
export function filterParsedPayload(
  json: unknown,
  rules: EngineRules | null,
  endpoint: string,
  status: number | null,
  source: ProbeSource,
): FilteredPayload | null {
  if (isGraphqlErrorPayload(json)) return null;
  const started = nowMs();
  const result = filterJson(json, rules ?? PASS_THROUGH_RULES);
  const latencyMs = nowMs() - started;
  const rewritten = result.json !== json;
  return {
    json: result.json,
    rewritten,
    observation: {
      source,
      endpoint,
      status,
      items: result.decisions,
      idPairs: result.discoveredIds,
      stats: result.stats,
      latencyMs,
      rewritten,
    },
  };
}

export interface FetchFilterOutcome {
  response: Response;
  observation: ResponseObservation | null;
}

/**
 * Reads the cloned body exactly once (`res.clone().text()`), filters it, and
 * returns either the original Response (no hides / any error) or a rebuilt
 * Response with the filtered JSON. Never throws.
 */
export async function rewriteFetchResponse(
  response: Response,
  endpoint: string,
  source: ProbeSource,
  rules: EngineRules | null,
): Promise<FetchFilterOutcome> {
  if (!response || typeof response.clone !== 'function' || response.ok !== true) {
    return { response, observation: null };
  }
  let raw: string;
  try {
    raw = await response.clone().text();
  } catch {
    return { response, observation: null };
  }
  if (!raw) return { response, observation: null };

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { response, observation: null };
  }

  let filtered: FilteredPayload | null;
  try {
    filtered = filterParsedPayload(json, rules, endpoint, response.status, source);
  } catch {
    return { response, observation: null };
  }
  if (filtered === null) return { response, observation: null };
  if (!filtered.rewritten) return { response, observation: filtered.observation };

  try {
    return {
      response: createRewrittenResponse(response, filtered.json),
      observation: filtered.observation,
    };
  } catch {
    // Fail open: rebuild failed, hand the page the original response.
    return { response, observation: null };
  }
}

function installFetchInterceptor(
  win: WindowLike,
  emit: ReportEmitter,
  getRules: RulesProvider | undefined,
): () => void {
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
      const rules = safeRules(getRules);
      // Filter before resolving so the page renders the rewritten JSON.
      // Any failure resolves with the original Response (fail open).
      return responsePromise.then((response) =>
        rewriteFetchResponse(response, endpoint, 'fetch', rules).then(
          (outcome) => {
            if (outcome.observation) safeEmit(emit, outcome.observation);
            return outcome.response;
          },
          () => response,
        ),
      ) as ReturnType<typeof fetch>;
    } catch {
      // Fail open: any interceptor-side error leaves the original fetch intact.
      return responsePromise;
    }
  };

  win.fetch = patched;
  return () => {
    if (win.fetch === patched) win.fetch = originalFetch;
  };
}

interface XhrState {
  endpoint: string;
  rules: EngineRules | null;
  computed: boolean;
  rewrittenText: string | null;
  json: unknown;
  hasJson: boolean;
  observation: ResponseObservation | null;
  emitted: boolean;
}

function installXhrInterceptor(
  win: WindowLike,
  emit: ReportEmitter,
  getRules: RulesProvider | undefined,
): () => void {
  const XHR = win.XMLHttpRequest;
  if (!XHR || !XHR.prototype) return () => undefined;

  const proto = XHR.prototype;
  const originalOpen = proto.open;
  const originalSend = proto.send;

  const responseTextDescriptor = Object.getOwnPropertyDescriptor(proto, 'responseText');
  const responseDescriptor = Object.getOwnPropertyDescriptor(proto, 'response');
  const originalResponseTextGet = responseTextDescriptor?.get;
  const originalResponseGet = responseDescriptor?.get;

  const requestUrls = new WeakMap<XMLHttpRequest, string>();
  const states = new WeakMap<XMLHttpRequest, XhrState>();

  function finalize(xhr: XMLHttpRequest, state: XhrState): void {
    if (state.computed) return;
    state.computed = true;
    try {
      if (xhr.status < 200 || xhr.status >= 300) return;
      const responseType = xhr.responseType;

      let json: unknown;
      let inputText: string | null = null;

      if (responseType === '' || responseType === 'text') {
        if (!originalResponseTextGet) return;
        const raw = originalResponseTextGet.call(xhr) as unknown;
        if (typeof raw !== 'string' || raw.length === 0) return;
        inputText = raw;
        try {
          json = JSON.parse(raw);
        } catch {
          return;
        }
      } else if (responseType === 'json') {
        if (!originalResponseGet) return;
        const parsed = originalResponseGet.call(xhr) as unknown;
        if (parsed === null || typeof parsed !== 'object') return;
        json = parsed;
      } else {
        // blob / arraybuffer / document responses are not feed JSON — skip.
        return;
      }

      const filtered = filterParsedPayload(json, state.rules, state.endpoint, xhr.status, 'xhr');
      if (filtered === null) return;
      state.observation = filtered.observation;
      if (filtered.rewritten) {
        if (inputText !== null) state.rewrittenText = JSON.stringify(filtered.json);
        state.json = filtered.json;
        state.hasJson = true;
      }
    } catch {
      // Fail open: leave the original XHR getters working.
    }
  }

  const observeAndEmit = (xhr: XMLHttpRequest, state: XhrState): void => {
    if (!state.computed) finalize(xhr, state);
    if (state.observation && !state.emitted) {
      state.emitted = true;
      safeEmit(emit, state.observation);
    }
  };

  let patchedText = false;
  let patchedResponse = false;

  if (responseTextDescriptor && originalResponseTextGet && responseTextDescriptor.configurable) {
    Object.defineProperty(proto, 'responseText', {
      ...responseTextDescriptor,
      get(this: XMLHttpRequest): string {
        try {
          const state = states.get(this);
          if (state) {
            if (!state.computed && this.readyState === 4) observeAndEmit(this, state);
            if (state.rewrittenText !== null) return state.rewrittenText;
          }
        } catch {
          // Fail open: fall through to the original getter.
        }
        return originalResponseTextGet.call(this) as string;
      },
    });
    patchedText = true;
  }

  if (responseDescriptor && originalResponseGet && responseDescriptor.configurable) {
    Object.defineProperty(proto, 'response', {
      ...responseDescriptor,
      get(this: XMLHttpRequest): unknown {
        try {
          const state = states.get(this);
          if (state) {
            if (!state.computed && this.readyState === 4) observeAndEmit(this, state);
            const responseType = this.responseType;
            if (responseType === 'json' && state.hasJson) return state.json;
            if ((responseType === '' || responseType === 'text') && state.rewrittenText !== null) {
              return state.rewrittenText;
            }
          }
        } catch {
          // Fail open: fall through to the original getter.
        }
        return originalResponseGet.call(this);
      },
    });
    patchedResponse = true;
  }

  proto.open = function (
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ): void {
    try {
      requestUrls.set(this, typeof url === 'string' ? url : url.href);
      states.delete(this);
    } catch {
      // ignore
    }
    (originalOpen as unknown as (...a: unknown[]) => void).apply(this, [method, url, ...rest]);
  } as typeof proto.open;

  proto.send = function (this: XMLHttpRequest, ...args: unknown[]): void {
    try {
      const url = requestUrls.get(this);
      if (url !== undefined && isInterceptableUrl(url, win.location.origin)) {
        const state: XhrState = {
          endpoint: endpointOf(url, win.location.origin),
          rules: safeRules(getRules),
          computed: false,
          rewrittenText: null,
          json: undefined,
          hasJson: false,
          observation: null,
          emitted: false,
        };
        states.set(this, state);
        this.addEventListener('loadend', () => {
          try {
            observeAndEmit(this, state);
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
    if (patchedText && responseTextDescriptor) {
      try {
        Object.defineProperty(proto, 'responseText', responseTextDescriptor);
      } catch {
        // ignore
      }
    }
    if (patchedResponse && responseDescriptor) {
      try {
        Object.defineProperty(proto, 'response', responseDescriptor);
      } catch {
        // ignore
      }
    }
  };
}

const installedWindows = new WeakSet<object>();

/** Installs fetch + XHR patches on `win`. Idempotent; returns a cleanup fn. */
export function installInterceptor(
  win: WindowLike,
  emit: ReportEmitter,
  options: InterceptorOptions = {},
): () => void {
  if (installedWindows.has(win)) return () => undefined;
  installedWindows.add(win);
  const stopFetch = installFetchInterceptor(win, emit, options.getRules);
  const stopXhr = installXhrInterceptor(win, emit, options.getRules);
  return () => {
    installedWindows.delete(win);
    stopFetch();
    stopXhr();
  };
}
