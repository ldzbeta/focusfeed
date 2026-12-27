<h1 align="center">
  <img src="docs/assets/icon-128.png" width="64" alt="FocusFeed icon" />
  <br />
  FocusFeed
</h1>

<p align="center">
  <strong>Local-first focus controls for Instagram Web.</strong><br />
  Hide Reels, Explore, Suggested, and Sponsored content before it renders — with zero tracking, zero telemetry, and zero extra API calls.
</p>

<p align="center">
  <a href="LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-4f46e5?style=flat-square" /></a>
  <img alt="Manifest V3" src="https://img.shields.io/badge/manifest-v3-0891b2?style=flat-square" />
  <img alt="Local first" src="https://img.shields.io/badge/privacy-100%25%20local-16a34a?style=flat-square" />
  <img alt="Chrome and Firefox" src="https://img.shields.io/badge/browsers-Chrome%20%7C%20Firefox-f59e0b?style=flat-square" />
</p>

> **Non-affiliation notice:** FocusFeed is an independent open-source project. It is not affiliated with, endorsed by, or sponsored by Instagram or Meta Platforms, Inc.

---

## Screenshots

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/popup-light.png" width="340" alt="FocusFeed popup in light mode" />
      <br />
      <sub><strong>Popup · light</strong> — profiles, presets, and distraction toggles</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/popup-dark.png" width="340" alt="FocusFeed popup in dark mode" />
      <br />
      <sub><strong>Popup · dark</strong> — fits the Chrome popup height without clipping</sub>
    </td>
  </tr>
</table>

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/options-light.png" width="100%" alt="FocusFeed settings overview" />
      <br />
      <sub><strong>Settings · overview</strong> — active profile summary and local-only stats</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/options-filters.png" width="100%" alt="FocusFeed keyword, blocked account, and whitelist controls" />
      <br />
      <sub><strong>Settings · filters</strong> — keywords, blocked accounts, and whitelist</sub>
    </td>
  </tr>
</table>

<details>
  <summary><strong>Dark mode settings screenshot</strong></summary>
  <br />
  <img src="docs/screenshots/options-dark.png" width="100%" alt="FocusFeed settings in dark mode" />
</details>

<sub>Screenshots captured in a real Chromium browser with demo data. The extension ships with clean defaults.</sub>

---

## Features

- **Icons and polished UI** — extension icons (16/32/48/128 px), inline SVG controls, light and dark themes, accessible focus states, and a popup sized to fit Chrome's popup window.
- **Filter data, not pixels** — intercepts `fetch` and `XMLHttpRequest` in the page's `MAIN` world, plus embedded bootstrap JSON, and rewrites responses before React renders. CSS/DOM hiding remains a lightweight fallback.
- **Fail open, zero extra API calls** — never makes unrequested Instagram requests, never automates clicks, and returns the original response on any error.
- **Stable numeric IDs over mutable usernames** — builds a cached `username → pk` map passively from intercepted responses so renamed accounts stay blocked.
- **Mode presets** — *Messages only*, *Following & Stories*, *Focus feed*, and *Custom / Smart*.
- **Profiles with inheritance** — create, rename, delete, and layer profiles via `extendsProfileId`; inherited keywords, blocks, and whitelist entries merge automatically.
- **Keyword rules** — `contains`, whole-word, and regex matching across captions, hashtags, and alt text.
- **Blocked accounts and whitelist mode** — whitelist always overrides blocks, hide flags, and keywords.
- **Import / export and local debug panel** — versioned JSON backup and sanitized local state inspection.
- **Local-first by default** — rules run in microseconds; optional semantic filtering is planned for a local offscreen document using quantized ONNX models. Cloud LLMs remain strictly opt-in.

---

## Install and build

Requires Node.js 20+ and pnpm (npm works too).

```bash
pnpm install
pnpm build            # Chrome MV3 → .output/chrome-mv3
pnpm build:firefox    # Firefox MV3 → .output/firefox-mv3
pnpm zip              # Store-ready packages
```

Load the unpacked extension:

1. Open `chrome://extensions` (or `brave://extensions`) and enable **Developer mode**.
2. Click **Load unpacked** and select `.output/chrome-mv3`.
3. Pin **FocusFeed** to the toolbar, open the popup for quick controls, and click **Settings** for profiles, keywords, block lists, backup, and debug details.
4. For Firefox, open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → select `.output/firefox-mv3/manifest.json`.

### Permissions

| Permission | Why |
|---|---|
| `storage` | Saves profiles, rules, learned IDs, and the local daily counter in `chrome.storage.local`. |
| `https://www.instagram.com/*` | Runs the content script and MAIN-world interceptor only on Instagram Web. |

No analytics, telemetry, remote code, or third-party network requests.

---

## Testing

```bash
pnpm test             # Vitest unit suite (engine, rules, schema, store ops, interceptor)
pnpm compile          # TypeScript strict check
pnpm test:e2e         # Playwright MV3 E2E (requires Playwright + Chromium installed separately)
```

The live E2E suite builds the extension, loads it in Chromium against mocked Instagram routes, and verifies fetch/XHR rewriting, keyword/idMap rules, fail-open behavior, and the kill switch.

---

## What this repo contains

| Path | Purpose |
|---|---|
| [`docs/PLAN.md`](docs/PLAN.md) | Master architecture, technical design, AI pipeline, UX controls, privacy boundaries, risks, and phased roadmap |
| [`docs/RESEARCH.md`](docs/RESEARCH.md) | Literature review & engineering synthesis (2024–2026 papers, open-source references, browser ML runtimes, HCI findings) |
| [`docs/PITFALLS_AND_GAPS.md`](docs/PITFALLS_AND_GAPS.md) | Real-world failure modes from existing extensions, what they lack, and our concrete fixes |
| [`docs/TESTING_AND_EVAL.md`](docs/TESTING_AND_EVAL.md) | Testing pyramid, AI evaluation & calibration harness, Playwright MV3 strategy, performance budgets, and improvement levers |
| [`docs/instagram-shapes.md`](docs/instagram-shapes.md) | Living Phase 0 reverse-engineering template for Instagram Web network/bootstrap JSON shapes |
| [`docs/original-plan.md`](docs/original-plan.md) | Original draft plan preserved for traceability |
| [`fixtures/`](fixtures/README.md) | Sanitization policy and synthetic feed fixtures for pure-engine unit tests |
| [`docs/screenshots/`](docs/screenshots) | Light/dark popup and settings screenshots used in this README |
| [`docs/assets/`](docs/assets) | Source SVG icon and generated PNG logo |

---

## Core principles

1. **Filter data, not pixels.** Intercept `fetch` and `XMLHttpRequest` in the page's `MAIN` world (plus embedded `<script type="application/json">` bootstrap data) and rewrite JSON responses before React renders them. Keep CSS/DOM hiding as a lightweight fallback layer.
2. **Fail open, zero extra API calls.** Never make unrequested calls to Instagram endpoints, never automate clicks, and always return the original response on any error.
3. **Stable numeric IDs over mutable usernames.** Build a cached `username → pk` map passively from intercepted responses.
4. **Local-first by default.** Rules run in microseconds; optional semantic filtering runs inside a Chrome MV3 offscreen document using quantized ONNX models via Transformers.js (WebGPU with single-threaded WASM fallback). Cloud LLMs are strictly opt-in (BYO key).
5. **Measure before optimizing.** Use pure-function fixture tests, offline precision/recall calibration biased against false positives, and Playwright MV3 E2E tests with mocked network fixtures.

---

## Status

- **Phase 1 (CSS/DOM MVP) done:** WXT scaffold, versioned storage + migrations, profiles with inheritance, mode presets, popup controls, zero-latency CSS hiding, debounced DOM fallback.
- **Phase 2 (Interception Skeleton) done:** MAIN-world `fetch`/XHR interceptor skeleton (allowlisted endpoints only, single clone read, fail-open, never delays the page), embedded `<script type="application/json">` bootstrap scanner, pure JSON probe (`src/engine/probe.ts`), randomized `CustomEvent` bridge between MAIN and ISOLATED worlds, and local debug logging of parsed items.
- **Phase 3 (Pure JSON Engine) done:** pure `src/engine/` modules: `walk.ts` (iterative walk with cycle/depth limits, copy-on-write splicing that preserves Relay `edges` and pagination metadata), `detect.ts` (shape probes for story, ad, reel, carousel, suggested, post), `normalize.ts` (NFKC, hashtag splitting, emoji stripping, repeated-letter collapsing, mentions), `rules.ts` (precedence: whitelist > block > hard hides > following-only > keywords > AI), and `engine.ts` (`filterJson` / `filterJsonText`). Vitest tests cover `fixtures/sample-feed.json`, emptied pages, block-by-`pk`, and fail-open behavior.
- **Phase 3 wiring done:** the MAIN-world fetch/XHR interceptor filters responses with the live rules snapshot (`hide` flags, `followingOnly`, `blockedUsers`, `whitelist`, `keywords`, `idMap`, `killSwitch`). It rewrites fetch `Response` bodies and XHR `responseText` / `response` (`""`, `"text"`, `"json"`) before the page reads them, and fails open on malformed JSON, GraphQL errors, upstream errors, or missing snapshots.
- **Phase 4 UI controls (core) done:** extension icons and manifest action icons, redrawn squircle icon, popup (fits Chrome's 600px popup cap, keyboard-accessible profile switcher, toggle-count progress ring, pause/resume, animated toggles, two-step reset), full Settings page (overview, profiles with inheritance and cycle protection, presets, following-only, hide flags, keyword rules, blocked accounts, whitelist, export/import, reset, local debug panel). Both surfaces use bundled Bricolage Grotesque + Instrument Sans, a spruce/pine/gold palette, curved surfaces, dark mode, reduced-motion support, and a responsive mobile layout.
- **Recent fixes:** Stories tray now hides via the stable `[data-pagelet="story_tray"]` anchor in CSS and DOM fallback; Messages-only mode hides Home/logo nav links (`a[href="/"]`); selector tests updated.
- **Remaining in Phase 4:** persist the passive `username → pk` map learned from intercepted responses, and add the in-page quick-block overlay + undo toast.
- **Next:** Hidden-by-AI tray and the on-device ML tiers from Phases 8–10.

---

## Project layout

```text
focusfeed/
├─ docs/                 PLAN.md, RESEARCH.md, TESTING_AND_EVAL.md, instagram-shapes.md,
│                        assets/icon.svg, screenshots/
├─ fixtures/             Sanitized/synthetic JSON samples for unit & eval tests
├─ src/
│  ├─ entrypoints/       background, content, popup, options pages
│  ├─ main-world/        fetch/XHR interceptor, embedded JSON bootstrap scanner
│  ├─ engine/            Pure JSON walker, shape detector, normalizer, rule evaluator
│  ├─ isolated/          postMessage bridge, MutationObserver fallback, CSS hide layer
│  ├─ background/        Stateless-tolerant MV3 service worker (single storage writer, router)
│  ├─ offscreen/         Dedicated model runtime (future Phase 8)
│  ├─ ui/                Shared inline icon set and hide-flag metadata
│  ├─ public/icon/       Extension icons (16/32/48/128 PNG + SVG source)
│  └─ shared/            Typed messages, versioned schema, migrations, store operations
└─ tests/
   ├─ unit/              Vitest tests for pure engine, store ops, schema & normalization
   ├─ eval/              Offline AI benchmark, PR-curve calibration, ablation harness
   └─ e2e/               Playwright MV3 extension tests with route.fulfill / HAR replay
```

---

## License

MIT License — see [`LICENSE`](LICENSE).
