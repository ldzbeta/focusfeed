# Real-World Pitfalls, Gaps in Existing Tools & Our Solutions

This document captures verified bugs, complaints, and architectural failure modes reported by builders and users of **FilterTube**, **News Feed Eradicator**, **Control Panel for Twitter**, **Instagram Reels blockers**, and **MV3 `fetch`/ML extensions** — paired with concrete changes adopted in **FocusFeed**.

---

## 1. Platform & Feed-Filtering Failure Modes

| # | Real-world failure / complaint | Evidence / Source | Root cause | How FocusFeed solves it |
|---|---|---|---|---|
| **1** | **Per-account A/B rollout breaks extensions for one user but not another** | Reddit `r/Instagram` (Apr 2026): *"works perfectly on my other account"* on the exact same browser | Meta deploys UI/GraphQL shape experiments per account, not globally | Shape-based detection in `detect.ts` (multiple fallback probes per kind) + a **one-click sanitized shape snapshot exporter** in the debug panel so affected users can file minimal reproducers without leaking PII |
| **2** | **Non-English locale breakage** | News Feed Eradicator v3.0.2 release notes (explicitly had to fix non-English Twitter/X users) | Relying on English text like `"Suggested for you"` or English `aria-label` strings | **Locale-independent JSON-first filtering** (`is_ad`, `product_type`, `friendship_status.following`) + DOM selectors anchored on URL/structure (`a[href^="/reel/"]`, `role`, `<article>`, `<time>`), never English copy |
| **3** | **Secondary "leak" surfaces (Reels in DMs, end-screens, suggested *above* followed posts)** | FilterTube Firefox review (blocked video shown **4× in a row** on end-screen); Reddit `r/browserextensions` (Dec 2026 — Reels in DMs); Cashify (Nov 2026 — suggested posts tested *before* followed posts) | Extensions only filter the main feed or hide sidebar links while leaving inline cards, DM embeds, and deep links untouched | Track **every surface explicitly** in [`instagram-shapes.md`](instagram-shapes.md): Home feed, inline Suggested, Explore, Profile Reels tab, Stories, and **optional Reel-preview masking inside DMs** (keeping normal chat intact) |
| **4** | **All-or-nothing blocking causes uninstall/reinstall cycles** | Reddit `r/SideProject`, `r/productivity`, `r/digitalminimalism`: users delete IG, miss friend DMs/Stories, then reinstall | Existing tools either block all of IG or only hide the Reels icon | Ship dedicated **Mode Presets**: *Messages Only*, *Following & Stories Only*, *Focus Feed*, and *Full Feed + Smart Filter* |
| **5** | **Algorithmic backfire ("whack-a-mole" spiral)** | FilterTube Firefox review: blocking "spiders" led to an influx of related "other bugs" videos | Hiding items client-side doesn't retrain the server's recommender, and adjacent topics slip past narrow keyword rules | (a) Be honest in UX: client filtering never retrains Meta's server. (b) Offer **Following-Only / Whitelist** to eliminate algorithmic suggestions entirely. (c) Tier 1 **semantic embeddings** catch adjacent concepts (*spiders* ↔ *tarantulas*/*bugs*) without endless keyword lists |
| **6** | **Broken native player / media controls** | FilterTube Firefox review (pausing once broke subsequent normal videos when Shorts were disabled); Reddit `r/Instagram` (Apr 2026 — media control interference) | Over-aggressive DOM/JS hooks accidentally catch regular `<video>` players or mutate player event handlers | Scope DOM mutations strictly to feed card containers and **never hook `<video>` / playback prototypes**. Test normal video pause/resume in Playwright E2E |
| **7** | **Third-party client / wrapper account flags** | Reddit `r/productivity` (Jun 2025): Beeper/bridge apps flagged as bot activity | Unofficial clients make extra authenticated API calls and alter TLS/request signatures | Strict **passive-only invariant**: zero extra API calls, zero background scraping, zero modified auth headers — traffic stays indistinguishable from normal browsing |
| **8** | **Mobile web & touch regressions** | News Feed Eradicator [#495](https://github.com/jordwest/news-feed-eradicator/issues/495) (Jan 2026): hold-to-snooze ignores touch events, desktop selectors miss mobile, tiny options UI | Desktop-only testing | Build Popup/Options responsive from day one, use **Pointer Events** (not mouse-only events), and document desktop vs mobile-web selector differences |

---

## 2. MV3 Extension & Interception Pitfalls

| # | Real-world pitfall | Evidence / Source | How FocusFeed solves it |
|---|---|---|---|
| **9** | **`fetch` `Response` body double-consumption** | Technical report (*Google Search to X*): calling `response.json()` then `response.text()` on unexpected shapes returns `""` because `ReadableStream` is single-use | Read the cloned body **exactly once** via `const raw = await res.clone().text()`, then `JSON.parse(raw)` so raw text stays intact for local diagnostics on failure |
| **10** | **GraphQL HTTP 200 with embedded `errors`** | Jam.dev GraphQL debugging docs | Treat `json.errors && !json.data` as an upstream error and **fail open immediately** (return original response untouched) |
| **11** | **`window.postMessage` pollution & spoofing** | MDN [`window.postMessage`](https://developer.mozilla.org/en-US/docs/Web/API/Window/postMessage) + StackOverflow MV3 discussions | Replace broadcast `window.postMessage("*")` with **`CustomEvent` on a randomized per-page event name** (passing JSON strings so **Firefox `ISOLATED` → `MAIN`** never hits `cloneInto` security violations) |
| **12** | **Calling `chrome.*` APIs in `world: "MAIN"`** | [CRXJS #695](https://github.com/crxjs/chrome-extension-tools/issues/695) (`chrome.runtime is undefined`) | Hard architectural rule + ESLint/TypeScript boundary: `src/main-world/` may **never** import `chrome.*` or `browser.*` |
| **13** | **Early `postMessage`/`CustomEvent` race & `bfcache` staleness** | `instagram-media-saver` invariants; browser `bfcache` notes | Register `ISOLATED` listener at `document_start` **before** injecting `MAIN` script. Handle `pageshow` (`event.persisted`) to re-sync rules snapshot after Back/Forward cache restore |
| **14** | **Lost storage updates across tabs & SW suspension** | `instagram-media-saver` + *SpotRecall* (Sep 2026) | Single-writer Background Service Worker; **never** keep authoritative state in SW memory; guard offscreen creation with one shared `ensureOffscreen()` promise |
| **15** | **Hidden DOM / secret capture risk** | LionScripts AI-extension audit (Oct 2026) | Extract **only allowlisted media fields** (`pk`, `code`, `author`, `caption.text`, `accessibility_caption`, `product_type`, `hashtags`) — never dump full page DOM or hidden inputs into AI or storage |

---

## 3. On-Device AI & UX Pitfalls

| # | Real-world pitfall | Evidence / Source | How FocusFeed solves it |
|---|---|---|---|
| **16** | **60+ second CPU-only AI latency cliff** | *DocuMentor AI* (Dec 2025): Gemini Nano runs fast on GPU but took **60+ s** on CPU-only devices | Strict per-batch latency budget (**150–300 ms** for embeddings; skip/cap LLM on CPU-only), **silent graceful fallback** to Tier 0 rules (never blocking error popups), and expose backend status (`WebGPU` / `WASM` / `Unavailable`) in Options |
| **17** | **Hidden CDN `.mjs` imports blocked by MV3 CSP** | *SpotRecall* (Sep 2026) | Bundle ONNX Runtime WASM/JSEP locally in `ort/`, set `wasmPaths = chrome.runtime.getURL('ort/')`, set `numThreads = 1`, and enforce a **zero-CDN CI check** in Playwright |
| **18** | **Profile duplication friction (no rule inheritance)** | FilterTube Firefox review: Kid profiles had to manually re-enter parent rules | Add optional **`extendsProfileId`** in our storage schema so *Study* or *Kids* profiles automatically inherit base rules and only specify stricter overrides |
| **19** | **Inconsistent/buggy P2P sync eroding trust** | FilterTube Firefox review: sync worked inconsistently across secondary devices | Keep **JSON import/export** rock-solid and versioned (`schemaVersion`) first. Do **not** ship P2P sync until core filtering is stable and sync has automated multi-context tests |
| **20** | **Maintenance burn chasing monthly platform UI updates** | FilterTube dev response & Control Panel for Twitter issue backlog | Keep **only two** Instagram-coupled files (`src/engine/detect.ts` and `src/isolated/selectors.ts`), maintain a regression fixture suite (`fixtures/regressions/`), and document breakage quickly via the local canary debug panel |

---

## 4. What Most Existing Extensions Still Lack (Our Differentiation)

1. **Modes beyond binary hide:** *Messages Only*, *Following & Stories Only*, *Mindful Delay* (3–10 s), and *Smart Topic Filter* in one tool.
2. **True data-layer filtering + explainability:** No flash of blocked content, plus a one-tap *"Why was this hidden?"* + **Restore** tray.
3. **DM Reel-leak protection:** Option to blur/collapse shared Reel previews inside DMs without breaking messaging.
4. **Profile inheritance (`extendsProfileId`):** Create one base rule list and layer *Study* / *Weekend* / *Focus* overrides cleanly.
5. **Multilingual/code-mixed readiness:** Evaluated on English + Hinglish / regional captions (not English-only keyword hacks).
6. **Sanitized diagnostic snapshots:** Built-in bug-report helper that strips tokens, usernames, `pk` IDs, and captions automatically so per-account A/B breakages can be fixed fast.
