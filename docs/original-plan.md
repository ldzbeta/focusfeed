# Building a "FilterTube for Instagram": Plan, Architecture and Research

> Goal: a browser extension that gives Instagram the kind of control FilterTube gives YouTube: block creators, filter by keyword, hide Reels/Explore/suggested/sponsored content, whitelist-only feeds, and profiles, all processed locally.

---

## 1. What FilterTube actually does (research summary)

FilterTube is open source (MIT) and its design is the best template available. The key ideas:

| Idea | How FilterTube does it | Why it matters for you |
|---|---|---|
| **Filter data, not pixels** | It patches `fetch` and `XMLHttpRequest` in the page's own JS context and edits YouTube's JSON responses before the UI renders them. | No flash of blocked content, no layout jumps. This is the main difference from CSS-hiding extensions. |
| **Initial page data too** | It also overrides globals such as `ytInitialData` with `Object.defineProperty` setters so the first render is filtered. | Instagram also ships preloaded data inside the HTML, so you need an equivalent for the first screen. |
| **DOM fallback** | A `MutationObserver` layer soft-hides anything that slipped past JSON filtering. | Needed as a safety net because you will never catch 100% of response shapes. |
| **Three execution worlds** | MAIN world (interception) ↔ ISOLATED world (DOM, UI injection) via `window.postMessage`, plus the background worker for storage and identity resolution. | This is the standard MV3 pattern. Copy it. |
| **Stable IDs over names** | It resolves handles and custom URLs into stable channel IDs (UC IDs) and filters on those. | For Instagram, use the numeric user id (`pk`), not the username, which users can change. |
| **Cross-browser injection** | Chrome supports `world: "MAIN"`. FilterTube uses a dual-injection strategy for browsers that historically lacked it (Firefox/Opera). | Plan for both from day one, or ship Chrome first and add Firefox later. |
| **Profiles + whitelist** | Multiple profiles stored under a versioned schema (`ftProfilesV4`), whitelist mode hides everything except approved channels. | Version your storage schema from the start. |
| **Native-UI integration** | Adds "block" actions into YouTube's own 3-dot menus and a quick-block hover button. | The best UX trick: let users block from where they see the content. |

Key takeaway: FilterTube is not a CSS hider. It is a **JSON rewriting proxy running inside the page**, with CSS/DOM as a backup.

---

## 2. Instagram vs YouTube: what is different (insights)

1. **No clean public data blob like `ytInitialData`.** Instagram's web app is a React/Relay-style app. Feed data arrives through GraphQL calls (commonly `/graphql/query`) and `/api/v1/...` REST-like endpoints, plus data embedded in the initial HTML. Several open-source projects confirm the approach of patching `fetch`/XHR and watching `/graphql` or `/api/` URLs on instagram.com.
2. **Schemas change without notice.** Even projects that intercept X/Twitter GraphQL warn that endpoint names and response schemas change unannounced. Assume the same for Instagram. Design for breakage.
3. **Obfuscated DOM.** Class names are generated and change often, so DOM selectors must rely on stable anchors (`href` patterns like `/reel/`, `/p/`, `aria-label`, `role`, `<article>`, `<time>`), never class names.
4. **Different content model.** You filter posts, Reels, carousels, Stories, suggested posts, ads, and comments, each with different JSON shapes.
5. **No "channel page" ground truth.** Usernames are mutable. Use the numeric id plus a cached `username → id` map.
6. **Virtualized infinite scroll.** Items are mounted and unmounted as you scroll. Your DOM fallback must be idempotent and cheap.
7. **Pagination is cursor-based.** If you remove every item from a page of results, the UI can stall or fire another request. Test this explicitly.
8. **Terms and account risk.** Passive, local filtering of what your own browser already received is the low-risk path. Avoid anything that issues extra API calls, automates actions, or sends data to a server. That is what gets accounts flagged and also what breaks privacy promises.

---

## 3. Product scope

### MVP (v0.1): "Instagram Focus"
- Hide Reels (sidebar link, profile tab, Reels in feed), Explore, "Suggested for you", sponsored posts
- "Following only" feed
- Popup with toggles, settings saved locally

### v1.0: the FilterTube-level features
- **Block creators** (by username, resolved to user id)
- **Keyword/hashtag filters** on captions (and optionally comments)
- **Whitelist mode** (show only approved accounts)
- **Quick-block button** injected on each post (and in the post's "..." menu if feasible)
- **Profiles** (e.g. Study, Weekend, Kids)
- **Filter-all mode** (hide posts that mention or tag a blocked account)
- Import/export settings as JSON

### Later
- Daily time budget and friction screens
- Comment filtering and Stories hiding
- Stats dashboard ("blocked 214 items today")
- Firefox Android build

Out of scope: the native Instagram mobile app (cannot be hooked this way). Only mobile web in browsers that support extensions.

---

## 4. Architecture

```
┌──────────────────────────────── instagram.com tab ────────────────────────────────┐
│                                                                                   │
│  MAIN WORLD  (document_start, world: "MAIN")                                      │
│  ┌──────────────────────────────────────────────────────────────────────────┐     │
│  │ interceptor.ts   patch fetch + XHR (clone response, never break stream)  │     │
│  │ bootstrap.ts     filter embedded initial data before first render        │     │
│  │ engine.ts        walk JSON → detect "media items" by shape → apply rules │     │
│  │ → returns edited JSON to Instagram's own code                            │     │
│  └──────────────┬───────────────────────────────────────────▲───────────────┘     │
│                 │ window.postMessage (id/username map,      │ rules snapshot      │
│                 │ stats, unknown-shape reports)             │                     │
│  ISOLATED WORLD ▼  (content script)                         │                     │
│  ┌──────────────────────────────────────────────────────────┴───────────────┐     │
│  │ bridge.ts        relays rules MAIN←storage, events MAIN→background       │     │
│  │ dom-fallback.ts  MutationObserver, hides leftovers (reels links, etc.)   │     │
│  │ ui-inject.ts     quick-block button, toasts                              │     │
│  │ css-layer.css    instant hide rules for fixed UI (sidebar Reels/Explore) │     │
│  └──────────────────────────────────┬───────────────────────────────────────┘     │
└─────────────────────────────────────┼─────────────────────────────────────────────┘
                                      │ chrome.runtime messaging
                         ┌────────────▼────────────┐        ┌───────────────────────┐
                         │ Background service      │◄──────►│ Popup / Options UI    │
                         │ worker                  │        │ (profiles, lists,     │
                         │ - storage + migrations  │        │  toggles, stats)      │
                         │ - username→id cache     │        └───────────────────────┘
                         │ - rule compilation      │
                         └─────────────────────────┘
```

### Layers of defence (apply in this order)
1. **CSS layer** (injected at `document_start`): zero-latency hiding for fixed UI such as the Reels/Explore sidebar links. Uses `a[href="/reels/"]`-style selectors.
2. **JSON layer** (MAIN world): removes blocked/unwanted items from API responses and initial data. This is the premium feature.
3. **DOM fallback** (ISOLATED world): `MutationObserver` that soft-hides anything missed, found by stable anchors.
4. **Canary/telemetry (local only)**: when a response looks like a feed but no items are recognised, log it locally so you notice breakage early.

### Tech stack recommendation
- **TypeScript** everywhere (the schema-walking code benefits hugely from types)
- **WXT** or **Vite + CRXJS** for MV3 builds, HMR and multi-browser output. WXT handles Chrome/Firefox manifests from one codebase.
- **Preact or Svelte** for popup/options (small bundle, fast to build, and a good place to apply your UI/UX skills)
- **chrome.storage.local** for rules (plus `sync` only for small settings if you want cross-device)
- **Vitest** for the engine (pure functions on JSON fixtures), **Playwright** with the extension loaded for end-to-end

### Suggested repo layout
```
insta-filter/
├─ src/
│  ├─ main-world/        interceptor.ts, bootstrap.ts
│  ├─ engine/            walk.ts, detect.ts, rules.ts, types.ts
│  ├─ isolated/          bridge.ts, dom-fallback.ts, ui-inject.ts
│  ├─ background/        index.ts, storage.ts, migrations.ts, idmap.ts
│  ├─ ui/                popup/, options/
│  └─ shared/            messages.ts, schema.ts
├─ fixtures/             sanitized JSON samples (feed, reels, explore, profile)
├─ tests/                unit/ and e2e/
└─ docs/                 instagram-shapes.md  ← your living reverse-engineering notes
```

---

## 5. Core technical design

### 5.1 Manifest (Chrome MV3, sketch)
```json
{
  "manifest_version": 3,
  "name": "Insta Filter",
  "permissions": ["storage"],
  "host_permissions": ["https://www.instagram.com/*"],
  "background": { "service_worker": "background.js" },
  "content_scripts": [
    { "matches": ["https://www.instagram.com/*"], "js": ["interceptor.js"],
      "run_at": "document_start", "world": "MAIN" },
    { "matches": ["https://www.instagram.com/*"], "js": ["bridge.js"],
      "css": ["hide.css"], "run_at": "document_start" }
  ]
}
```
Request only `storage` and the single host. A tiny permission list is a trust feature and speeds up store review. Note one reported quirk: `world: "MAIN"` declared in the manifest has had reliability issues in some Chrome versions, and registering via `chrome.scripting.registerContentScripts` from the service worker is the fallback. Test both.

### 5.2 Interceptor (MAIN world), the essential pattern
```ts
const origFetch = window.fetch;
window.fetch = async function (...args) {
  const res = await origFetch.apply(this, args);
  const url = typeof args[0] === "string" ? args[0] : (args[0] as Request).url;
  if (!isFeedLike(url)) return res;            // cheap URL allowlist: /graphql, /api/v1/...
  try {
    const json = await res.clone().json();     // always clone
    const filtered = engine.process(json, rulesSnapshot);
    return new Response(JSON.stringify(filtered), {
      status: res.status, statusText: res.statusText, headers: res.headers,
    });
  } catch { return res; }                      // fail open: never break Instagram
};
// Same idea for XMLHttpRequest: wrap send(), override responseText/response getters.
```
Rules: **fail open** (any error returns the original response), only touch allow-listed URLs, and never block the main thread with heavy work.

### 5.3 Schema-resilient engine (the most important insight)
Do not hard-code paths like `data.xdt_api__v1__feed.edges[3].node`. They will break. Instead:

1. **Recursively walk** the parsed JSON.
2. **Detect "media items" by shape**: an object that has a post identifier (`code`/`pk`/`id`), a `user`/`owner` object with `username` and an id, and optionally `caption.text`, `product_type` (e.g. feed vs Reels/clips), `carousel_media`, `is_ad`/sponsored markers. Keep these probes in one file (`detect.ts`) so a schema change is a one-file fix.
3. **Normalise** each match into your own type:
```ts
type Item = { id: string; code?: string; authorId?: string; author?: string;
              caption?: string; hashtags: string[]; kind: "post"|"reel"|"carousel"|"ad"|"suggested";
              ref: { parent: any[]; index: number } };   // where to splice it out
```
4. **Evaluate rules** on the normalised item, then **splice** it from its parent array (or from the Relay-style `edges` list).
5. Record `username → id` pairs seen in responses, so a block-by-username rule can resolve to a stable id with zero extra network calls.

### 5.4 Rule model and storage
```ts
type Profile = {
  id: string; name: string; active: boolean;
  hide: { reels: boolean; explore: boolean; suggested: boolean; sponsored: boolean; stories: boolean };
  followingOnly: boolean;
  blockedUsers: { id?: string; username: string }[];
  keywords: { text: string; mode: "contains"|"word"|"regex"; scope: ("caption"|"hashtag"|"comment")[] }[];
  whitelist: { enabled: boolean; users: { id?: string; username: string }[] };
};
type Store = { schemaVersion: number; activeProfileId: string; profiles: Profile[]; idMap: Record<string,string> };
```
Keep `schemaVersion` and a `migrations.ts` from day one. Compile keyword lists to one precompiled regex in the background and push the compiled snapshot to the MAIN world.

### 5.5 Cross-world messaging
- Background → ISOLATED: `chrome.runtime` messages carrying the latest rules.
- ISOLATED ↔ MAIN: `window.postMessage({ source: "insta-filter", type, payload })`, and always check `event.source === window` and the `source` tag.
- Make the MAIN world hold only a read-only rules snapshot. All state lives in storage.

### 5.6 First-render problem
Intercepting `fetch` handles scrolling and pagination, but the first screen may come from data embedded in the HTML. Two options to evaluate during recon:
- Hook the globals/script-tag data path Instagram uses before its bundles run (as FilterTube does for `ytInitialData`), or
- Rely on the CSS/DOM layer for the first batch only, then let JSON filtering own everything after.

Decide this with real DevTools observation (see Phase 0).

### 5.7 UI/UX notes (where you can stand out)
- Quick-block button on each post header, with an undo toast ("Blocked @name · Undo")
- Popup is 3 things only: profile switcher, 5 big toggles, "blocked today" counter
- Options page for lists with search, bulk import, export
- A "Why was this hidden?" tooltip on soft-hidden items builds trust
- Dark mode following the system, accessible contrast, keyboard-navigable lists

---

## 6. Risks and mitigations

| Risk | Likelihood | Mitigation |
|---|---|---|
| Instagram changes JSON shape | High | Shape-based detection, one `detect.ts`, fixtures + tests, local canary logging |
| Instagram changes DOM | High | Stable anchors only (`href`, `aria-*`, `role`, `<article>`), no class selectors |
| Emptied pages stall infinite scroll | Medium | Test it early; if needed, keep a placeholder item or trigger the next-page load safely |
| Breaking Instagram functionality | Medium | Fail-open everywhere, URL allowlist, kill-switch toggle in popup |
| Account flags from automation | Low if passive | Never make extra API calls, never auto-click, never scrape |
| Store rejection | Medium | Minimal permissions, clear privacy policy ("100% local"), no remote code (remote data-only config is the safe boundary) |
| Performance jank | Medium | Cheap URL gate, precompiled regex, `requestIdleCallback` for DOM fallback |
| Trademark | Low | Do not use Instagram branding. Name it independently and add a non-affiliation note |
| Firefox differences | Medium | Build from one codebase with WXT, test MAIN-world injection on current Firefox, keep a script-tag fallback |

---

## 7. Roadmap (realistic for a solo student)

**Phase 0: Recon (3 to 5 days)**
- Open DevTools → Network on instagram.com, filter `graphql` and `api/v1`. Record which endpoints deliver: home feed, pagination, Reels, Explore, profile grid.
- Save sanitized samples to `fixtures/` (remove tokens, personal data).
- Inspect how first-load data arrives (HTML-embedded JSON vs network).
- Write findings to `docs/instagram-shapes.md`. This document is your most valuable asset.

**Phase 1: CSS/DOM MVP (1 week)**
- Hide Reels/Explore links and profile Reels tab, popup toggles, storage. Ship privately.

**Phase 2: Interception skeleton (1 to 2 weeks)**
- MAIN-world `fetch`/XHR wrapper that only logs. Prove you can read and return a modified response without breaking the page.

**Phase 3: Engine (2 weeks)**
- `detect.ts` + `walk.ts` + rule evaluation, unit-tested against fixtures. Features: hide Reels in feed, suggested, sponsored, block by id.

**Phase 4: User-facing filtering (2 weeks)**
- Username→id map, block by username, keyword filters, whitelist mode, quick-block button, profiles.

**Phase 5: Hardening and release (1 to 2 weeks)**
- Playwright e2e, performance pass, import/export, privacy policy, store listing, Firefox build.

**Phase 6: Maintenance loop**
- Weekly smoke test on a real account. Keep the shape notes and fixtures updated. Open-source it so users can report broken shapes quickly.

---

## 8. Efficiency tips

- **Reuse FilterTube's architecture docs** (linked below) as a blueprint. Its code is MIT licensed, so you can study and adapt patterns with attribution.
- **Do recon before coding.** A day with the Network tab saves a week of wrong assumptions.
- **Keep the engine pure** (JSON in, JSON out). Then 80% of your testing needs no browser.
- **One file for every Instagram-specific assumption** (`detect.ts` and `selectors.ts`). Breakage then costs minutes.
- **Ship the CSS MVP first.** It gives you users and feedback while the hard part is being built.
- **Add a hidden debug panel** (toggle) showing "items seen / hidden / unknown shape" per response. It makes diagnosing breakage trivial.
- **Use a test account**, not your main one, during development.
- **Track one metric: false negatives** (content that should have been hidden but was not). That is what users complain about.

---

## 10. The "smart" layer: AI filtering for Instagram

### 10.1 Reality check on FilterTube's "LLM"
As of the FilterTube docs and site I could find, **FilterTube does not ship an LLM or semantic model today.** Its live filtering is explicit rules: keywords, channels, Shorts, comments, whitelist, profiles. Local semantic/ML matching is listed as a research track and is disabled in releases. Their stated conditions for it are that it stays local, explainable, user-controlled, and free of profiling. The roadmap mentions semantic matching, rule suggestions, and later thumbnail checks.

So an AI layer would let you go **beyond** FilterTube, not just copy it. Others have explored the idea:
- A YouTube extension (NeuroFilterAI) runs a semantic model fully on-device, scores each video 0 to 100 against the user's interests, and offers an adjustable strictness.
- `postFilter` takes the opposite route: it sends post text to any OpenAI-compatible API using the user's own key, and its docs warn about rate limits and cost with heavy use.

Your design can combine both ideas: **local by default, cloud only as an explicit opt-in.**

### 10.2 What signals Instagram gives you (and the catch)
| Signal | Where it comes from | Quality |
|---|---|---|
| Caption text | JSON item | Often short, emoji-heavy, sometimes empty |
| Hashtags and mentions | Parsed from the caption | Good, cheap, high precision |
| Alt text / accessibility caption | JSON item, when present (verify in Phase 0) | Useful for image posts, quality varies |
| Location, audio/music name (Reels) | JSON item | Weak but sometimes informative |
| Author identity and follow status | JSON item | Strong, and rules already handle it |
| Comments | Separate response | Noisy, optional |
| Thumbnail / frame | Image URL | Strongest for visual content, but heavy to analyse |

**Honest limitation:** Instagram is visual, so caption-only AI will miss text-poor posts. Plan for that: combine author-level rules, alt text, and (later) optional thumbnail checks.

### 10.3 Options ladder (cheapest and most reliable first)

| Tier | Method | What it does | Latency / cost | Privacy | Browser support | Effort |
|---|---|---|---|---|---|---|
| 0 | **Smart rules** | Word-boundary, regex, hashtag splitting, emoji and Unicode normalisation, transliteration, synonyms lists | Microseconds | Local | All | Low |
| 1 | **Embeddings + topic similarity** | Each topic ("cricket", "politics", "gym") gets example phrases. Posts are embedded and compared by cosine similarity. | Small model, tens of MB, cached results | Local | Chrome/Edge/Firefox via WebGPU or WASM fallback | Medium |
| 2 | **Zero-shot / small classifier** | Labels such as rage-bait, clickbait, NSFW text, promo | Small to medium model | Local | Same | Medium |
| 3 | **Local LLM** (Chrome Prompt API / Gemini Nano) | Handles ambiguous cases, natural-language rules, explanations | Slower, needs capable hardware | Local | Desktop Chrome only | Medium |
| 4 | **Opt-in cloud LLM** (user's own API key) | Highest accuracy on ambiguous text | Network latency, per-call cost | Text leaves the device | All | Low to medium |
| 5 | **Vision** (thumbnail classifier) | Detects visual categories the caption does not reveal | Heaviest | Local | WebGPU recommended | High |

**Recommended path:** build Tier 0 → Tier 1 (with feedback, see 10.6) → offer Tier 3/4 as optional extras. Tiers 2 and 5 only if user demand justifies them.

### 10.4 Facts about running models in the extension (research notes)
- **Transformers.js** (Hugging Face) runs models in the browser through ONNX Runtime Web, using WebGPU when available and falling back to WebAssembly. It suits embeddings, classification and small generative tasks, not heavy multi-step reasoning. Models range from a few MB to 500MB+, quantised variants (q8/q4) shrink them, and the first load downloads and caches the model.
- **WebGPU support** is broad on desktop: Chrome/Edge 113+, Safari 26+, Firefox 147+ (default on Windows/macOS per a March 2026 write-up), but mobile is limited (flagship Android GPUs only). Always ship a WASM fallback.
- **Service workers and WebGPU:** one write-up on running Transformers.js in a Chrome extension found WebGPU unavailable in the MV3 service worker, and used an **offscreen document** to host inference. Verify on current Chrome, but design around an offscreen document (or a dedicated worker) rather than the service worker.
- **Chrome Prompt API (Gemini Nano):** the model downloads separately on first use, you check `LanguageModel.availability()` first, and it works only on desktop Chrome with documented hardware requirements (Chrome's docs list items such as large free disk space, more than 4 GB of VRAM or enough CPU/RAM, and an unmetered connection). Android, iOS and non-Chromebook-Plus ChromeOS are not supported. Developer forums also show many people hitting availability problems, so treat it as an optional enhancement, never a dependency.
- Local inference reduces data exposure but does not by itself guarantee end-to-end privacy. Be explicit about what is stored.

### 10.5 Where the AI sits in the pipeline

The JSON-rewrite step must return fast. Model inference is async and slower, so use a **latency budget**:

```
Instagram response arrives (MAIN world)
   │
   ├─ Tier 0 rules + author/whitelist rules ─────────► decide instantly (hide / keep)
   │
   ├─ Undecided items → cache lookup (post id → score)
   │        hit  ─► apply decision
   │        miss ─► send batch to scorer with a time budget (e.g. 150–300 ms target)
   │                 ├─ scored in time ─► apply decision, cache it
   │                 └─ timeout ─► KEEP the item but mark it "pending"
   │                               (DOM layer blurs it; hides it when the score arrives)
   └─ Return JSON to Instagram (always fail-open)
```

```
MAIN world ⇄ ISOLATED bridge ⇄ Background SW ⇄ Offscreen doc (model runtime)
                                                   ├─ embeddings / classifier (Transformers.js)
                                                   ├─ optional Gemini Nano session
                                                   └─ IndexedDB: score cache, model cache
```

Key rules:
1. **Rules override AI; whitelist overrides everything.** AI only decides items the rules did not.
2. **Cache by post id** (and by caption hash) in IndexedDB. Instagram re-sends the same items often.
3. **Pre-score on idle:** when a feed response arrives, score the whole page in the background so the next scroll is ready.
4. **Batch everything.** One embedding call for N captions, not N calls.
5. **Never block the page** on a model download. Use rules until the model is ready, and show progress in the popup.

### 10.6 Options and UX to give users (the "FilterTube-style" controls for AI)

**Modes**
- **Avoid mode:** hide posts matching topics I choose ("politics", "cricket scores", "giveaways").
- **Interests mode:** show only what matches my interests, hide the rest (strict, a good focus mode).
- **Hybrid:** avoid list plus interest boost.

**Controls**
- **Strictness slider** (Gentle / Balanced / Strict) mapped to similarity thresholds, so users never see raw numbers.
- **Topic cards:** a topic has a name, 3 to 10 example phrases, and an on/off switch. Offer starter topics and let users add their own.
- **Per-profile AI settings** (Study profile strict, Weekend profile gentle).
- **Text-only vs include-alt-text** toggle, and an "AI active" indicator.

**Feedback loop (the single biggest quality lever)**
- On every post: **"Less like this" / "More like this"** buttons. The post's embedding is added as a negative or positive example for the nearest topic.
- A **"Hidden by AI" tray**: recent hidden posts with the reason ("Matched: Politics, 82%") and a one-tap **Restore**. Restores teach the system as false positives.
- Show **why** on demand, never as clutter. Explainability is also FilterTube's stated bar for ML.

**Natural-language rules (nice-to-have)**
- User types "hide posts that are just giveaways or tag-a-friend promos". A local or opt-in LLM compiles that into a structured rule (topic phrases plus thresholds plus keywords). **Show the compiled rule and ask for approval** before saving. The LLM helps author rules, but the stored rule stays inspectable and deterministic.

### 10.7 Best methods to improve result quality

1. **Normalise text first.** Split hashtags (`#GymMotivation` → "gym motivation"), strip or map emoji, lowercase, collapse repeated letters, handle mixed-script and transliterated text. This often beats model tuning.
2. **Use a multilingual embedding model** if your users write in more than one language (for example English plus Hinglish or a regional language). Test it on real captions before committing.
3. **Hybrid scoring:** `score = w1·lexical + w2·embedding similarity + w3·author signal`. Keep weights editable per profile.
4. **Centroids plus examples:** represent a topic by the average of its example embeddings and keep the individual examples for nearest-neighbour checks. Include **negative examples** ("cricket" vs "cricket bat sale" if needed).
5. **Train a tiny head on-device:** embeddings + a small logistic-regression layer trained from the user's keep/hide feedback. It is cheap enough to run in the browser and personalises without sending data anywhere.
6. **Calibrate thresholds with data.** Collect a few hundred labelled captions (your own feed, stored locally, plus synthetic ones), and measure precision and recall per topic. Pick thresholds for each strictness level from the curves, not by guesswork.
7. **Ask the LLM for structured output** (see 10.8), keep temperature low, and fall back to rules on parse errors.
8. **Use an LLM only on the uncertain band:** items scoring between "clearly keep" and "clearly hide". That cuts LLM calls by a large factor.
9. **Track false positives and false negatives separately.** False positives (hid something wanted) destroy trust fastest, so bias toward showing when unsure and let the tray recover mistakes.
10. **Regression suite:** keep labelled caption fixtures in the repo, and run them in Vitest on every change to rules, models or thresholds.
11. **Time-aware and context-aware tweaks:** stronger filtering during study hours (per profile), softer on weekends.
12. **Deduplicate:** reposts and carousel siblings share captions, so score once.

### 10.8 Prompt design for the LLM tier (Gemini Nano or opt-in cloud)

Keep prompts tiny, batch several posts, and require JSON:

```
System: You classify Instagram posts for a user-controlled filter.
Return only JSON: {"items":[{"id":string,"topics":string[],"hide":boolean,"confidence":0-1,"reason":string(<=12 words)}]}
User topics to AVOID: ["politics","giveaways","celebrity gossip"]
User topics to KEEP: ["web development","design"]
Posts: [{"id":"a1","caption":"...","alt":"..."}, ...]
Rules: Prefer keeping when unsure. Do not infer facts not in the text.
```
- Validate the JSON schema, retry once, then fall back to rules.
- Send only caption (and alt text), never usernames or account data, in any cloud mode.
- Cap batch size and caption length, and respect rate limits.

### 10.9 Performance and resource budgets (targets to set and measure, not guarantees)
- First-run model download behind a clear opt-in with size shown, resumable, cached for reuse.
- Prefer quantised models (q8 or q4), WebGPU with WASM fallback, and run inference on idle or in small batches to protect battery and scroll smoothness.
- Define targets such as "p95 added delay per feed response under a few hundred ms" and a hard timeout, then measure on a mid-range laptop, not only your dev machine.
- Share one model instance across tabs through the offscreen document, not one per tab.
- Provide a "clear AI data" button (score cache, learned examples, model files).

### 10.10 Privacy and trust requirements
- Default: **everything local.** Cloud use is opt-in, per feature, with a plain statement of exactly what is sent.
- Store scores and ids, **not captions**, wherever possible.
- No analytics or profiling, and a visible "AI is active" state.
- Document it in the privacy policy. Note that store reviewers look closely at extensions that touch social content and use ML.
- Be careful with the Prompt API's usage policy acknowledgment and with any model licence (check each model's licence before bundling or redistributing).

### 10.11 Roadmap additions
- **Phase 7: Smart rules (Tier 0+)** (1 week): normalisation, hashtag splitting, synonyms, word-boundary and regex modes.
- **Phase 8: Embeddings (Tier 1)** (2 weeks): offscreen model host, topic cards, strictness slider, score cache, "Hidden by AI" tray.
- **Phase 9: Feedback learning** (1 to 2 weeks): more/less like this, negative examples, on-device logistic head, threshold calibration harness.
- **Phase 10: Optional LLM tier** (1 to 2 weeks): Gemini Nano with availability checks, natural-language rule authoring with approval step, optional BYO-key cloud.
- **Phase 11: Vision (only if justified)**: thumbnail classification with a small model, opt-in.

### 10.12 Decision summary
- Do **not** start with an LLM. Start with rules, then embeddings. They are faster, smaller, more explainable and work in Firefox too.
- Use an LLM where it is strongest: understanding the user's intent when they write a rule, and judging the uncertain middle band.
- The feedback loop (restore / less like this) matters more than the model you pick.

---

## 9. Sources and further reading

- FilterTube architecture overview (DeepWiki): https://deepwiki.com/varshneydevansh/FilterTube/1.2-extension-architecture-overview
- FilterTube Main World interception (seed.js, filter_logic.js): https://deepwiki.com/varshneydevansh/FilterTube/2.1-main-world:-data-interception-(seed.js-and-filter_logic.js)
- FilterTube cross-browser notes: https://deepwiki.com/varshneydevansh/FilterTube/7.2-cross-browser-compatibility-(chrome-firefox-opera)
- FilterTube overview: https://deepwiki.com/varshneydevansh/FilterTube
- FilterTube on Firefox Add-ons: https://addons.mozilla.org/addon/filtertube/
- Network interception pattern for Instagram (page script + content script + background): https://dev.to/hamdi_laadhari/chrome-extension-network-interception-the-modern-way-to-scrape-instagram-and-beyond-49bl
- FeedMonitor (Stanford HCI), feed rewriting on X via injected script and warning about schema churn: https://github.com/StanfordHCI/FeedMonitor
- FortifyXRB, MAIN/ISOLATED split with overlay/blur/hide modes: https://github.com/LanceTremblay/FortifyXRB
- MV3 MAIN-world fetch override and `postMessage` bridge: https://dev.to/wilow445/how-to-intercept-server-sent-events-in-chrome-extensions-mv3-guide-23kb
- Why content scripts cannot hook page JS (isolated worlds): https://scrappey.com/qa/reverse-engineering/why-content-scripts-cant-hook-page-javascript
- MV3 `world` property and registration quirk: https://davidwalsh.name/inject-global-mv3
- Existing Instagram focus extensions to study/compare: Block It Out, Reels Off, No More Reels!, Untrap Insta, NoReel (all on addons.mozilla.org)

> Note: Instagram internals above (endpoint names, JSON field names) come from public write-ups and general knowledge and should be verified against live traffic in Phase 0 before you build on them.
