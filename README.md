# FocusFeed

A local-first browser extension plan and architecture for giving Instagram Web granular, user-controlled feed filtering — inspired by [FilterTube](https://github.com/varshneydevansh/FilterTube) and grounded in recent systems, ML, and HCI research.

> **Non-affiliation notice:** FocusFeed is an independent open-source project. It is not affiliated with, endorsed by, or sponsored by Instagram or Meta Platforms, Inc.

## What this repo contains

| File | Purpose |
|---|---|
| [`docs/PLAN.md`](docs/PLAN.md) | Master architecture, technical design, AI pipeline, UX controls, privacy boundaries, risks, and phased roadmap |
| [`docs/RESEARCH.md`](docs/RESEARCH.md) | Literature review & engineering synthesis (2024–2026 papers, open-source references, browser ML runtimes, HCI findings) |
| [`docs/PITFALLS_AND_GAPS.md`](docs/PITFALLS_AND_GAPS.md) | Real-world failure modes from existing extensions, what they lack, and our concrete fixes |
| [`docs/TESTING_AND_EVAL.md`](docs/TESTING_AND_EVAL.md) | Testing pyramid, AI evaluation & calibration harness, Playwright MV3 strategy, performance budgets, and improvement levers |
| [`docs/instagram-shapes.md`](docs/instagram-shapes.md) | Living Phase 0 reverse-engineering template for Instagram Web network/bootstrap JSON shapes |
| [`docs/original-plan.md`](docs/original-plan.md) | Original draft plan preserved for traceability |
| [`fixtures/`](fixtures/README.md) | Sanitization policy and synthetic feed fixtures for pure-engine unit tests |

## Core principles

1. **Filter data, not pixels.** Intercept `fetch` and `XMLHttpRequest` in the page's `MAIN` world (plus embedded `<script type="application/json">` bootstrap data) and rewrite JSON responses before React renders them. Keep CSS/DOM hiding as a lightweight fallback layer.
2. **Fail open, zero extra API calls.** Never make unrequested calls to Instagram endpoints, never automate clicks, and always return the original response on any error.
3. **Stable numeric IDs over mutable usernames.** Build a cached `username → pk` map passively from intercepted responses.
4. **Local-first by default.** Rules run in microseconds; optional semantic filtering runs inside a Chrome MV3 offscreen document using quantized ONNX models via Transformers.js (WebGPU with single-threaded WASM fallback). Cloud LLMs are strictly opt-in (BYO key).
5. **Measure before optimizing.** Use pure-function fixture tests, offline precision/recall calibration biased against false positives, and Playwright MV3 E2E tests with mocked network fixtures.

## Status

Currently in **Phase 3 (Pure Engine)** – engine wired into the interceptor.
- **Phase 1 (CSS/DOM MVP) done:** WXT scaffold, versioned storage + migrations, profiles with inheritance, mode presets, popup controls, zero-latency CSS hiding, debounced DOM fallback.
- **Phase 2 (Interception Skeleton) done:** MAIN-world `fetch`/XHR interceptor skeleton (allowlisted endpoints only, single clone read, fail-open, never delays the page), embedded `<script type="application/json">` bootstrap scanner, pure JSON probe (`src/engine/probe.ts`), randomized `CustomEvent` bridge between MAIN and ISOLATED worlds, and local debug logging of parsed items.
- **Phase 3 (Pure JSON Engine) done:** pure `src/engine/` modules: `walk.ts` (iterative walk with cycle/depth limits, copy-on-write splicing that preserves Relay `edges` and pagination metadata), `detect.ts` (shape probes for story, ad, reel, carousel, suggested, post), `normalize.ts` (NFKC, hashtag splitting, emoji stripping, repeated-letter collapsing, mentions), `rules.ts` (precedence: whitelist > block > hard hides > following-only > keywords > AI), and `engine.ts` (`filterJson` / `filterJsonText`). Vitest tests cover fixtures/sample-feed.json, emptied pages, block-by-`pk`, and fail-open behavior.
- **Phase 3 wiring done:** the MAIN-world fetch/XHR interceptor now filters responses with the live rules snapshot (`hide` flags, `followingOnly`, `blockedUsers`, `whitelist`, `keywords`, `idMap`, `killSwitch`). It rewrites fetch `Response` bodies and XHR `responseText` / `response` (`""`, `"text"`, `"json"`) before the page reads them, and fails open on malformed JSON, GraphQL errors, upstream errors, or missing snapshots. A Playwright test (`pnpm test:e2e`, after installing Playwright and Chromium separately) loads the built extension in Chromium against mocked Instagram routes and checks fetch, XHR, keyword/idMap rules, and the kill switch. Phase 4 popup/UI controls for keywords and block lists are not built yet.

## Planned layout

```text
focusfeed/
├─ docs/                 PLAN.md, RESEARCH.md, TESTING_AND_EVAL.md, instagram-shapes.md
├─ fixtures/             Sanitized/synthetic JSON samples for unit & eval tests
├─ src/
│  ├─ main-world/        fetch/XHR interceptor, embedded JSON bootstrap scanner
│  ├─ engine/            Pure JSON walker, shape detector, normalizer, rule evaluator
│  ├─ isolated/          postMessage bridge, MutationObserver fallback, Shadow DOM UI
│  ├─ background/        Stateless-tolerant MV3 service worker (single storage writer, router)
│  ├─ offscreen/         Dedicated model runtime (Transformers.js + ONNX Runtime Web)
│  ├─ ui/                Popup & Options UI (profiles, lists, Hidden-by-AI tray, debug panel)
│  └─ shared/            Typed messages, versioned schema, migrations
└─ tests/
   ├─ unit/              Vitest tests for pure engine & text normalization
   ├─ eval/              Offline AI benchmark, PR-curve calibration, ablation harness
   └─ e2e/               Playwright MV3 extension tests with route.fulfill / HAR replay
```

## License

MIT License — see [`LICENSE`](LICENSE).
