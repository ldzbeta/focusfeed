# FocusFeed — Master Architecture & Implementation Plan

> **Goal:** A local-first browser extension that brings FilterTube-level control to Instagram Web — block creators, filter keywords/hashtags, hide Reels/Explore/suggested/sponsored content, whitelist-only feeds, profiles, and optional on-device semantic filtering — with minimal latency and zero account-risking automation.

This document upgrades the original draft ([`original-plan.md`](original-plan.md)) using findings from 2024–2026 peer-reviewed/arXiv papers, production MV3 extension engineering write-ups, and current browser AI runtime constraints. See [`RESEARCH.md`](RESEARCH.md) for sources, [`PITFALLS_AND_GAPS.md`](PITFALLS_AND_GAPS.md) for real-world failure modes found in existing tools, and [`TESTING_AND_EVAL.md`](TESTING_AND_EVAL.md) for the full verification and improvement roadmap.

---

## 1. Architectural Pillars

### 1.1 What we adopt from FilterTube (MIT)
| Pillar | FilterTube pattern | FocusFeed equivalent |
|---|---|---|
| **Filter data, not pixels** | Patch `fetch` / `XMLHttpRequest` in the page's JS context and rewrite JSON before rendering | Patch `fetch` / `XHR` in `MAIN` world on `/graphql/query` and `/api/v1/...` |
| **Initial page data** | Override `ytInitialData` with `Object.defineProperty` | Scan & rewrite embedded `<script type="application/json">` bootstrap scripts (verified in Phase 0) |
| **DOM fallback** | `MutationObserver` soft-hides leftovers | Debounced `MutationObserver` using stable anchors (`href`, `aria-label`, `role`, `<article>`, `<time>`) |
| **Multi-context split** | `MAIN` ↔ `ISOLATED` via `postMessage`, background SW for storage | **4-context MV3 split**: `MAIN` ↔ `ISOLATED` ↔ `Service Worker` ↔ `Offscreen Document` (for ML) |
| **Stable IDs** | Resolve handles to immutable UC channel IDs | Resolve usernames passively to numeric Instagram user IDs (`pk`) |
| **Profiles & whitelist** | Versioned profile schema (`ftProfilesV4`) + whitelist mode | Versioned schema (`schemaVersion: 1`) + profiles (Study / Weekend / Focus) + whitelist |
| **Native UI integration** | Inject block controls directly into 3-dot menus & hover actions | Shadow DOM quick-block button on post headers with undo toast + optional menu integration |

### 1.2 Key architectural upgrades from research
1. **Four-context MV3 invariant (from SpotRecall, 2026):**
   - `MAIN` world holds only a **read-only compiled rules snapshot** and patches `fetch`/XHR.
   - `ISOLATED` world is a thin bridge + debounced DOM fallback + Shadow DOM UI host (via WXT `createShadowRootUi`).
   - `Service Worker` is the **single durable storage writer** (prevents concurrent read-modify-write lost updates across multiple open Instagram tabs) and message router. It **never** hosts ML inference or treats in-memory state as truth (Chrome suspends SWs after ~30 s idle).
   - `Offscreen Document` (managed behind one shared `ensureOffscreen()` promise) hosts rebuildable, expensive compute: Transformers.js / ONNX Runtime Web, WebGPU/WASM inference, and optional Gemini Nano sessions.
2. **CSP-safe fully local ONNX assets:**
   - Do **not** weaken CSP or allow CDN `.mjs` imports. Bundle ONNX Runtime's WASM and JSEP files directly under `extension://.../ort/`, set `env.backends.onnx.wasm.wasmPaths = chrome.runtime.getURL('ort/')`, and set `numThreads = 1` (offscreen extension pages are not cross-origin isolated, so `SharedArrayBuffer` threaded WASM is unavailable).
3. **Cross-browser injection with WXT:**
   - Use [WXT](https://wxt.dev/) (single TypeScript codebase targeting Chrome MV3 and Firefox MV2/MV3).
   - Prefer WXT's `injectScript()` helper (backed by `web_accessible_resources`) when cross-browser parity matters: on MV3 it runs synchronously at `run_at`; note that on MV2 Firefox it is async (fetches text and injects inline `<script>`), so verify timing during Phase 2 and keep CSS/DOM fallback active for early paint.
   - On Chromium, test both manifest `world: "MAIN"` and runtime `chrome.scripting.registerContentScripts` fallback.
4. **Dual-speed first-render strategy:**
   - Register the `ISOLATED` world `postMessage` listener **at `document_start`** before the first `MAIN`-world response arrives (otherwise early messages vanish).
   - Scan `<script type="application/json">` tags pre-filtered by lightweight substring markers (`image_versions2`, `video_versions`, `display_url`, `carousel_media`) plus a `MutationObserver` for late streaming scripts.
5. **Beyond strict blocking — evidence-backed digital wellbeing (HCI research):**
   - Research on digital wellbeing apps shows users adhere to **only ~2%** of rigid timer-based interventions (Monge Roffarello & De Russis, 2019), whereas lightweight **design friction** and **self-awareness cues** (e.g., *One Sec*, *WellScreen* 2025, *SelfStop* 2026) sustainably interrupt mindless scrolling without coercive lockouts.
   - Research on custom feeds (*Social Media Feed Elicitation*, 2026; *Value Alignment*, 2025) shows users struggle to articulate edge cases up front in raw prompts/rules, and strongly prefer feeds built through guided **elicitation** and explicit value weights over one-shot manual rules.

---

## 2. Instagram vs YouTube: Engineering Constraints

1. **No single global like `ytInitialData`:** Data arrives via `/graphql/query` (Relay-style `edges`/`node`), `/api/v1/...` REST-like endpoints, and embedded `<script type="application/json">` tags on full reload.
2. **Unannounced schema churn:** Confirmed by Stanford HCI's *FeedMonitor* (2024/2026) on X and Instagram MV3 repos. All Instagram-specific assumptions live in exactly **two files**: `src/engine/detect.ts` (JSON shapes) and `src/isolated/selectors.ts` (DOM anchors).
3. **Obfuscated CSS classes:** Never select by generated class names. Use semantic/structural anchors (`a[href^="/reel/"]`, `a[href="/explore/"]`, `aria-label`, `role`, `<article>`, `<time>`).
4. **Mixed content model:** Posts, carousels, Reels/clips, Stories, suggested posts, ads/sponsored, and comments each have distinct shapes. Process specific extractors before generic ones (e.g., Reels/Stories before generic posts so stories never leak as unknown-author posts).
5. **Cursor pagination hazard:** Emptying 100% of items from a page response can stall infinite scroll or trigger tight refetch loops. Handle explicitly in tests and consider keeping a minimal sentinel or safely triggering the next cursor.
6. **Passive-only safety boundary:** Never issue extra API calls to Instagram, never auto-click, never scrape in the background. Local filtering of responses the user's own browser already requested keeps traffic indistinguishable from normal browsing.

---

## 3. System Architecture

```text
┌────────────────────────────── instagram.com tab ──────────────────────────────┐
│                                                                               │
│  MAIN WORLD (document_start, sync patch)                                      │
│  ┌─────────────────────────────────────────────────────────────────────────┐  │
│  │ interceptor.ts   patch window.fetch + XMLHttpRequest.prototype          │  │
│  │ bootstrap.ts     scan <script type="application/json"> initial payloads │  │
│  │ engine.ts        pure walk → shape detect → normalize → Tier 0 rules    │  │
│  │                  → cache lookup / timeout-bounded AI score check        │  │
│  └──────────────────┬──────────────────────────────────▲───────────────────┘  │
│                     │ CustomEvent (JSON string,        │ compiled rules +     │
│                     │ randomized per-page event name)  │ score cache deltas   │
│                     │ (idMap, stats, unknown shapes,   │                      │
│                     │  undecided items for AI)         │                      │
│  ISOLATED WORLD ▼                                      │                      │
│  ┌─────────────────────────────────────────────────────┴───────────────────┐  │
│  │ bridge.ts        listens at document_start + pageshow (bfcache sync)    │  │
│  │ dom-fallback.ts  debounced MutationObserver (stable anchors only)       │  │
│  │ ui-inject.ts     Shadow DOM quick-block, undo toast, "Why hidden?"      │  │
│  │ hide.css         instant zero-latency CSS hide for fixed chrome/links   │  │
│  └──────────────────────────────────┬──────────────────────────────────────┘  │
└─────────────────────────────────────┼─────────────────────────────────────────┘
                                      │ chrome.runtime messaging
                  ┌───────────────────▼────────────────────┐      ┌─────────────────────┐
                  │ Background Service Worker              │◄────►│ Popup / Options UI  │
                  │ - single storage writer + migrations   │      │ - profile switcher  │
                  │ - username → pk cache                  │      │ - big toggles       │
                  │ - rule compiler (regex + topic list)   │      │ - Hidden-by-AI tray │
                  │ - job router (stale-job seq IDs)       │      │ - local debug panel │
                  └───────────────────┬────────────────────┘      └─────────────────────┘
                                      │ ensureOffscreen()
                  ┌───────────────────▼────────────────────┐
                  │ Offscreen Document (on-demand ML host) │
                  │ - Transformers.js + local ONNX Runtime │
                  │   (WebGPU → WASM numThreads=1)         │
                  │ - optional Chrome Prompt API session   │
                  │ - IndexedDB: embeddings, score cache,  │
                  │   user feedback vectors, logistic head │
                  └────────────────────────────────────────┘
```

### Defence-in-depth execution order
1. **CSS layer (`document_start`):** Zero-latency hiding of fixed UI (Reels/Explore nav links, profile Reels tab).
2. **JSON layer (`MAIN` world):** Strips or marks unwanted items before React renders — no flash, no layout jump.
3. **DOM fallback (`ISOLATED` world):** Debounced `MutationObserver` catches leftovers and renders blur/pending states for async AI decisions.
4. **Local canary telemetry:** Logs response shape statistics (`itemsSeen`, `itemsHidden`, `unknownShapes`) strictly locally so schema drift is detected immediately.

---

## 4. Core Technical Design

### 4.1 Minimal MV3 Permissions
```json
{
  "manifest_version": 3,
  "name": "FocusFeed",
  "permissions": ["storage", "offscreen"],
  "host_permissions": ["https://www.instagram.com/*"]
}
```
> Only request `offscreen` once Phase 8 (local ML) ships; keep MVP permissions strictly to `storage` + single host permission.

### 4.2 Interceptor Pattern (`MAIN` world)
- Maintain a **cheap URL allowlist** (`/graphql/query`, `/api/v1/`) so static assets and telemetry pass through untouched.
- Read the cloned body **exactly once** via `const raw = await res.clone().text()` and then `JSON.parse(raw)` — never call `res.json()` followed by `res.text()`, because `ReadableStream` is single-use and errors would silently lose diagnostic payloads.
- Inspect GraphQL payloads for `json.errors && !json.data` (GraphQL returns HTTP `200` on rate limits and partial errors) and **fail open immediately** when present.
- Return a new `Response` preserving status and safe headers, stripping `content-encoding` / `content-length` so Chromium decodes cleanly.
- Wrap `XMLHttpRequest.prototype.open` and `send`, overriding `responseText` and `response` getters when `responseType` is `""`, `"text"`, or `"json"`.
- **Hard boundary:** `src/main-world/` must never reference `chrome.*` / `browser.*` APIs (not available in `world: "MAIN"`).
- **Never hook `<video>` playback prototypes** so native media controls and normal video pause/resume remain untouched.
- **Fail open everywhere:** any parse/processing exception returns the original response untouched.

### 4.3 Schema-Resilient Engine (`src/engine/`)
Pure TypeScript functions (`JSON in → { json, decisions, discoveredIds, stats } out`) with zero browser globals so ~80% of logic runs in Vitest in milliseconds:
1. **`walk.ts`**: Recursive traversal with cycle guard (`WeakSet`) and depth limit. Tracks parent array/index refs for safe splicing (and preserves Relay `edges` structure).
2. **`detect.ts`**: Single file containing shape probes for media items, Reels/clips, ads/sponsored flags, suggested shelves, and Stories. Returns normalized `MediaItem`:
   ```ts
   export type MediaKind = "post" | "reel" | "carousel" | "ad" | "suggested" | "story";

   export interface MediaItem {
     id: string;
     code?: string;
     authorId?: string;
     author?: string;
     caption?: string;
     altText?: string;
     hashtags: string[];
     mentions: string[];
     audioTitle?: string;
     location?: string;
     kind: MediaKind;
     isFollowing?: boolean;
     ref: { parent: unknown[]; index: number };
   }
   ```
3. **`normalize.ts`**: Cheap text preprocessing before matching: Unicode NFKC normalization, lowercase, **hashtag splitting** (`#GymMotivation` → `gym motivation`), repeated-letter collapsing, emoji mapping/stripping, transliteration helpers (e.g., for Hinglish/mixed-script captions).
4. **`rules.ts`**: Deterministic rule evaluation with strict precedence:
   **Whitelist > User explicit block/mute > Hard hide toggles (Reels/Ads/Suggested) > Keyword/hashtag/regex rules > AI score**.
5. **`idmap`**: Passively learns `username → pk` pairs from every intercepted response with zero network overhead.

### 4.4 Versioned Storage Schema
```ts
export type ModePreset = "messages_only" | "following_stories" | "focus_feed" | "smart_filter";

export interface Profile {
  id: string;
  name: string;
  extendsProfileId?: string;        // inherit base rules cleanly (avoid duplicating rules)
  modePreset: ModePreset;
  hide: {
    reels: boolean;
    dmReels: boolean;               // mask shared Reel previews inside DMs without breaking chat
    explore: boolean;
    suggested: boolean;
    sponsored: boolean;
    stories: boolean;
  };
  followingOnly: boolean;
  friction: {
    reelsPauseSeconds: number;       // 0 = off; 3–10s mindful delay ("One Sec"-style)
    dailyReflectPrompt: boolean;     // WellScreen-style estimate-vs-actual check-in
  };
  blockedUsers: { id?: string; username: string }[];
  keywords: {
    text: string;
    mode: "contains" | "word" | "regex";
    scope: ("caption" | "hashtag" | "alt" | "comment")[];
  }[];
  whitelist: { enabled: boolean; users: { id?: string; username: string }[] };
  ai: {
    enabled: boolean;
    mode: "avoid" | "interests" | "hybrid";
    strictness: "gentle" | "balanced" | "strict";
    includeAltText: boolean;
    modelId: string;
    topics: {
      id: string;
      name: string;
      enabled: boolean;
      polarity: "avoid" | "keep";
      examples: string[];
      negativeExamples: string[];
    }[];
  };
}

export interface StoreV1 {
  schemaVersion: 1;
  activeProfileId: string;
  profiles: Profile[];
  idMap: Record<string, string>; // username (lowercased) -> numeric pk
  killSwitch: boolean;
}
```

---

## 5. The Smart Layer: On-Device AI Pipeline

### 5.1 Options Ladder (cheapest & most reliable first)
| Tier | Method | Role | Latency / Footprint | Privacy | Runtime |
|---|---|---|---|---|---|
| **0** | Smart lexical rules | Hashtag split, word-boundary, regex, Unicode/emoji normalization, synonyms | µs / 0 MB | Local | All browsers |
| **1** | Quantized multilingual embeddings | Cosine similarity against topic centroids + kNN + negative examples | tens of ms batched / ~118 MB q8 (`multilingual-e5-small` or `paraphrase-multilingual-MiniLM-L12-v2`) or ~300 MB (`EmbeddingGemma` 300M) | Local | WebGPU or WASM (`numThreads=1`) |
| **1+** | On-device linear head | Logistic regression / ridge head trained on user's embedding vectors + Keep/Hide feedback | <1 ms / KB | Local | Offscreen doc |
| **2** | Small zero-shot / safety classifier | Optional rage-bait / promo / clickbait classifier | Medium | Local | Offscreen doc |
| **3** | Chrome Prompt API (Gemini Nano) | Uncertain-band tie-breaking + **guided rule elicitation** (compiles natural language → inspectable deterministic rule) | ~0.5–2 s / built-in (needs 22 GB free disk, 16 GB RAM+4 cores or >4 GB VRAM) | Local | Desktop Chrome only (`LanguageModel.availability()`) |
| **4** | Opt-in cloud LLM (BYO API key) | Same role as Tier 3 for users without Gemini Nano | Network + per-call cost | Caption + alt text only leave device | All browsers |
| **5** | Visual thumbnail classifier | Opt-in for text-poor image/Reel posts (only near viewport via `IntersectionObserver`, selective second-pass on borderline scores as in *Sieve*) | Highest | Local | WebGPU recommended |

> **Critical model note:** `intfloat/multilingual-e5-small` requires prefixing inputs with `query: ` or `passage: ` for optimal cosine separation. Always apply the model's exact prompt/prefix convention and evaluate on real captions before locking a default.

### 5.2 Latency-Budgeted Async Pipeline
```text
Feed response arrives (MAIN world)
  ├─ Tier 0 rules + whitelist + author ID ──► instant decision (keep / hide)
  ├─ Remaining items → IndexedDB/in-memory score cache lookup (keyed by post id + caption hash)
  │    ├─ Hit  ──► apply cached decision immediately
  │    └─ Miss ──► batch to Offscreen Document with budget (target 150–300 ms)
  │                  ├─ Scored within budget ──► apply decision & cache
  │                  └─ Timeout ──► KEEP item as "pending"
  │                                 (DOM layer optionally blurs; hides cleanly when score arrives)
  └─ Return JSON to Instagram (always fail-open)
```
Key rules:
- Use **sequence IDs** on every scoring request so stale results after SPA navigation are dropped.
- Deduplicate reposts and carousel siblings by normalized caption hash before embedding.
- Pre-score the next batch on idle (`requestIdleCallback` / offscreen queue) so scrolling stays smooth.
- Never block page load on model download; fall back transparently to Tier 0 rules and show progress in the popup.

### 5.3 Feedback Loop & Explainability (Biggest Quality Lever)
1. **One-tap signals:** Every post shows optional "Less like this" / "More like this" actions; embeddings are stored locally as negative/positive examples and feed the on-device logistic regression head.
2. **"Hidden by AI" tray:** Recent hidden items with plain-language reason (`Matched: Politics (82%)`) and one-tap **Restore** (logged as a false positive).
3. **Guided rule elicitation (from *Social Media Feed Elicitation*, 2026):** Instead of a blank prompt box, ask 2–3 targeted follow-up questions with concrete edge-case examples ("Should news about cricket *matches* be hidden, or only *betting/fantasy* promos?"). Compile into an inspectable, editable rule requiring explicit user approval.

---

## 6. Privacy & Trust Boundaries
- **Default:** 100% local. Zero telemetry, zero remote code, zero analytics SDKs.
- **Data minimization:** Persist IDs, scores, and embeddings — **not raw captions** — unless the user explicitly enables the temporary "Hidden by AI" tray (with auto-expiry / max-N ring buffer).
- **Cloud opt-in:** Never transmit usernames, profile links, cookies, or account metadata — only truncated caption + alt text.
- **One-click wipe:** "Clear AI data" button deletes cached models, score cache, embeddings, and learned feedback vectors.
- **Licenses:** Verify licenses of bundled models/runtimes (e.g., `multilingual-e5-small` is MIT; ONNX Runtime is MIT).

---

## 7. Risks & Mitigations

| Risk | Likelihood | Mitigation |
|---|---|---|
| Instagram changes JSON schema | High | Isolate probes in `detect.ts`, keep sanitized fixtures, Vitest suite, local canary counters |
| Instagram changes DOM structure | High | Stable anchors only (`href`, `aria-*`, `role`, `<article>`, `<time>`) in `selectors.ts` |
| Emptied pagination stalls infinite scroll | Medium | Explicit E2E test; keep sentinel item or safely trigger next page cursor |
| Offscreen doc killed / race on `createDocument()` | Medium | Single shared `ensureOffscreen()` promise + idempotent rebuild on disconnect |
| WebGPU/CSP failure importing CDN `.mjs` | High (if unbundled) | Bundle ONNX WASM/JSEP locally in `ort/`, set `wasmPaths`, `numThreads = 1` |
| Breaking Instagram UI | Medium | Fail-open everywhere, strict URL allowlist, header stripping on reconstructed `Response`, popup kill-switch |
| Account flag risk | Low (passive) | Zero extra API calls, zero auto-clicks, zero scraping |
| False positives eroding trust | High (with AI) | Bias thresholds toward recall-safe/precision-high (keep when unsure), "Hidden by AI" restore tray |
| Store review rejection | Medium | Minimal permissions, local-only privacy policy, no remote code, independent name |
| Trademark issues | Low | Independent name (`FocusFeed`) + explicit non-affiliation notice |

---

## 8. Phased Roadmap

| Phase | Duration | Deliverable | Exit Criteria |
|---|---|---|---|
| **0. Recon** | 3–5 days | Network/bootstrap capture on a test account; fill [`instagram-shapes.md`](instagram-shapes.md) + sanitized `fixtures/` | Home feed, pagination, Reels, Explore, Stories, ads documented |
| **1. CSS/DOM MVP** | 1 week | WXT scaffold, `hide.css`, `selectors.ts`, popup toggles, versioned storage | Reels/Explore/profile tab hidden with zero flash |
| **2. Interception Skeleton** | 1–2 weeks | `MAIN`-world `fetch`/XHR wrapper + `<script type="application/json">` scan + `bridge.ts` | Logs parsed items without breaking Instagram; Playwright E2E passes |
| **3. Pure Engine** | 2 weeks | `walk.ts`, `detect.ts`, `normalize.ts`, `rules.ts`, Vitest fixture suite | Hides Reels-in-feed, suggested, ads, block-by-`pk`; handles emptied page |
| **4. User Controls & UX** | 2 weeks | Passive `username → pk` map, keywords, whitelist, profiles, quick-block + undo toast, import/export, debug panel | All v1.0 core rules working cleanly |
| **5. Digital Wellbeing UX** | 1 week | Optional Reels mindful delay ("One Sec"-style friction), estimate-vs-actual check-in | Tested alongside hard-hide mode |
| **6. Hardening & Release** | 1–2 weeks | Playwright CI, perf pass, privacy policy, Chrome & Firefox builds | Store-ready packages |
| **7. Smart Rules (Tier 0+)** | 1 week | Hashtag splitting, emoji/Unicode norm, synonyms, transliteration | Measurable boost on Vitest caption eval set |
| **8. Embeddings (Tier 1)** | 2 weeks | Offscreen doc + local ONNX Runtime (`multilingual-e5-small` q8), topic cards, strictness slider, score cache, Hidden-by-AI tray | p95 delay inside budget on mid-range laptop; calibrated thresholds |
| **9. Feedback Learning (Tier 1+)** | 1–2 weeks | More/Less like this, negative examples, on-device logistic regression head | Improved PR-AUC on held-out user eval set |
| **10. Optional LLM Tier (3/4)** | 1–2 weeks | Gemini Nano (`LanguageModel.availability()`) + guided rule elicitation + opt-in BYO-key cloud | Works gracefully when unavailable; JSON schema validated |
| **11. Vision (Tier 5, opt-in)** | Backlog | Viewport-gated thumbnail classifier (only if user demand justifies compute cost) | Opt-in benchmarked on WebGPU |
