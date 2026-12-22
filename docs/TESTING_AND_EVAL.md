# Testing, Evaluation & Continuous Improvement Strategy

> **Core rule:** Because Instagram's schemas change without notice and false positives destroy user trust faster than false negatives, **every filtering rule, parser change, model, and threshold must be validated offline against reproducible fixtures before shipping.**

---

## 1. The Five-Layer Testing Pyramid

```text
          ┌─────────────────────────────────┐
          │ 5. Live Canary & Smoke Checks   │  Weekly real-account check + local debug panel
          ├─────────────────────────────────┤
          │ 4. Playwright MV3 E2E (Mocked)  │  Loaded extension + route.fulfill / HAR replay
          ├─────────────────────────────────┤
          │ 3. Offline AI Eval & Calibration│  PR curves, ablations, Hinglish/edge slices
          ├─────────────────────────────────┤
          │ 2. Performance & Resource Bench │  p50/p95 delay, RAM, WASM vs WebGPU
          ├─────────────────────────────────┤
          │ 1. Pure Engine Unit Tests       │  Vitest on sanitized JSON fixtures (fast, deterministic)
          └─────────────────────────────────┘
```

---

## 2. Layer 1: Pure Engine Unit Tests (Vitest)

Keep `src/engine/` completely free of browser APIs (`window`, `chrome`, `document`). Run in CI on every commit:

| Test category | What to assert |
|---|---|
| **Shape detection (`detect.ts`)** | Correctly detects `post`, `reel`, `carousel`, `ad`, `suggested`, `story` across Relay `edges`/`node` and `/api/v1/` shapes |
| **Extractor ordering** | Stories/Reels never misclassified as generic posts with `author: "unknown"` |
| **Text normalization** | `#GymMotivation` → `gym motivation`, Unicode/NFKC folding, emoji stripping, repeated letters (`soooo` → `soo`), Hinglish/mixed-script preservation |
| **Rule precedence** | `Whitelist` overrides `blockedUsers`, `hide` toggles, `keywords`, and `AI` scores in every combination |
| **Stable ID resolution** | Renaming a user's handle still blocks them when their numeric `pk` is in `idMap` |
| **Structure preservation** | Splicing items preserves pagination metadata (`page_info.has_next_page`, `end_cursor`) and never corrupts sibling keys |
| **Cycle & depth safety** | Deeply nested or circular objects terminate cleanly without stack overflow |
| **Unknown-shape fuzzing** | Mutating/renaming keys yields zero throws and increments `unknownShapes` canary counter |
| **Fail-open contract** | Malformed JSON / unexpected `null` / huge arrays / GraphQL HTTP `200` with `errors` (no `data`) return the original input unchanged |
| **Single-read body safety** | Verify interceptor reads `res.clone().text()` **exactly once** so raw text remains available on parse failure without `ReadableStream` exhaustion |
| **Locale independence** | Non-English caption/label fixtures still detect `is_ad`, `product_type`, `suggested`, and `following` identically |

---

## 3. Layer 2: Offline AI Evaluation & Threshold Calibration

Never guess cosine similarity thresholds (e.g., `0.42` vs `0.65`). Build a local, privacy-safe evaluation harness in `tests/eval/`.

### 3.1 Dataset design (local-only for real captions, synthetic for repo)
Create a stratified labeled set of **300–500 captions** across slices:
- **Positive/Target slices:** Politics, cricket/sports scores, giveaways/promos, hustle/clickbait, celebrity gossip, affiliate spam.
- **Hard negative slices (trap cases!):**
  - Lexical collisions: *"cricket bat repair"* vs *"IPL match score"*, *"free open-source tool"* vs *"free giveaway tag 3 friends"*.
  - Short/emoji-only captions (explicitly measure abstention rate — text-poor posts should bias to **KEEP**).
  - Multilingual & code-mixed captions (English + Hinglish / regional script).
  - Sarcasm / irony / quote reposts.
- Keep **real personal feed captions strictly outside git** (`.gitignore`d `tests/eval/local-data/`); commit only synthetic/anonymized benchmarks in `fixtures/`.

### 3.2 Metrics (prioritize Precision over raw Accuracy)
| Metric | Formula / Meaning | Why it matters |
|---|---|---|
| **Precision (per topic)** | `TP / (TP + FP)` | **Primary metric.** Low precision = wanted posts hidden = users uninstall |
| **Recall (per topic)** | `TP / (TP + FN)` | Secondary metric; tracks "leaked unwanted posts" users complain about |
| **F0.5 Score** | Weights precision 2× more than recall | Matches the asymmetric cost of false positives vs false negatives |
| **PR-AUC** | Area under Precision–Recall curve | Threshold-independent model comparison (handles imbalanced topics) |
| **Abstention / Pending rate** | `%` items landing in uncertain band | Measures how often Tier 3/4 LLM or blur-pending state triggers |

### 3.3 Calibrating the 3 Strictness Presets from PR Curves
Map user-facing labels to measured operating points (never raw magic numbers):
- **Gentle:** Target **Precision ≥ 0.95** (only hide high-confidence matches; accept lower recall).
- **Balanced:** Target **Precision ≥ 0.88** (maximize F0.5).
- **Strict:** Target **Recall ≥ 0.85** (accept more false positives; best for Study/Focus profile with "Hidden by AI" restore tray).

### 3.4 Controlled Ablation Matrix (How to Prove Improvements Work)
Run this table before promoting any new technique to default:

| Experiment | Description | Expected Signal |
|---|---|---|
| `A0` | Raw keyword substring match (baseline) | High FP on collisions, low recall on paraphrases |
| `A1` | `A0` + hashtag splitting + Unicode norm + word-boundary | Big precision jump at zero latency cost |
| `A2` | `multilingual-e5-small` (q8, proper `query:`/`passage:` prefix) centroid cosine | Big recall jump on paraphrases & Hinglish |
| `A3` | `paraphrase-multilingual-MiniLM-L12-v2` (q8) centroid cosine | Compare PR-AUC & latency vs `A2` |
| `A4` | Centroid + kNN + **negative examples** (max-pos − α·max-neg) | Drops FP on trap cases (*bat repair* vs *match score*) |
| `A5` | Hybrid: `w1·lexical + w2·embedding + w3·author signal` | Typically beats either lexical or semantic alone |
| `A6` | `A5` + on-device logistic regression head (5-fold CV on user feedback) | Personalized gains after ~20–50 user clicks |
| `A7` | `A6` + LLM tie-breaker **only on uncertain band** (e.g., `0.35 ≤ p ≤ 0.70`) | Near-LLM accuracy at a fraction of LLM latency/cost |

---

## 4. Layer 3: Playwright MV3 End-to-End Tests

Use Playwright's Chromium persistent context with the built extension loaded (`--load-extension=.output/chrome-mv3`):

1. **Network fixture replay (`page.route` + `route.fulfill` / HAR):**
   - Never hit live Instagram in CI. Mock `/graphql/query` and `/api/v1/` responses using sanitized JSON fixtures from `fixtures/`.
2. **Core E2E scenarios:**
   - **Zero-flash initial load:** Verify embedded `<script type="application/json">` items are filtered before first render.
   - **Early `CustomEvent` race & `bfcache`:** Assert `bridge.ts` captures messages from the very first intercepted `fetch`, and re-syncs rules cleanly on `pageshow` (`event.persisted`).
   - **Response header integrity:** Confirm rewritten `Response` works even when upstream uses `gzip`/`br` or sets `content-length`.
   - **Emptied page pagination:** Return a page where 100% of items are blocked; verify UI does not crash, freeze, or infinite-loop.
   - **Fail-open resilience:** Return malformed JSON, HTTP 500, and GraphQL HTTP `200` with `errors`; verify Instagram UI receives original response cleanly.
   - **Normal `<video>` player non-interference:** Ensure pausing/resuming a non-Reel video still works cleanly when Reels hiding is enabled.
   - **DM Reel-leak & Messages-Only mode:** Confirm shared Reel previews inside DMs are masked/collapsed while normal chat messages remain intact.
   - **Multi-tab storage consistency:** Update blocklist in Tab A and trigger quick-block in Tab B; confirm single-writer SW merges both with zero lost updates.
   - **Offscreen document lifecycle & CPU-only fallback:** Simulate closing/disconnecting the offscreen doc or hitting the latency budget timeout; verify `ensureOffscreen()` recovers cleanly and Tier 0 rules keep running silently with zero error popups.
   - **Zero-CDN CSP & secret-leak audit:** Fail the test if (a) the offscreen document initiates **any** outbound network request outside opt-in model download, or (b) synthetic hidden-input sentinel strings (`HIDDEN-SENTINEL-123`) ever appear in messages sent to storage/AI.
   - **Popup & Options UI (desktop + narrow mobile viewport):** Toggle switches, verify touch/Pointer Events, switch profiles (including `extendsProfileId` inheritance), and verify export/import round-trips identically.

---

## 5. Layer 4: Performance & Resource Budgets

Measure on a **mid-range laptop** (not just dev workstation) and record in CI/release notes:

| Metric | Target Budget | Measurement Method |
|---|---|---|
| Tier 0 engine processing (20 items) | **p95 < 5 ms** | Vitest `bench` / `performance.now()` |
| DOM fallback MutationObserver tick | **p95 < 8 ms** (debounced / idle) | Chrome DevTools Performance trace |
| Tier 1 embedding batch (10 captions, WASM `numThreads=1`) | **p95 < 300 ms** (budgeted timeout) | Offscreen doc timer log |
| Tier 1 embedding batch (10 captions, WebGPU) | **p95 < 80 ms** | Offscreen doc timer log |
| Idle memory overhead (rules only) | **< 25 MB** | `chrome://task-manager` / Playwright CDP |
| Idle memory overhead (ML loaded) | **< 450 MB** (unload after idle timeout) | Offscreen doc lifecycle benchmark |
| Bundle size (without ML weights) | **< 500 KB** gzipped | WXT bundle analyzer |

---

## 6. Layer 5: Live Canary & Maintenance Loop

- **Hidden local debug panel** (toggleable in Options): shows per-response `endpoint`, `itemsSeen`, `itemsHidden`, `pendingAI`, `unknownShapes`, `avgLatencyMs`, and `idMap` size. Zero data leaves the device.
- **Weekly 5-minute smoke test** on a dedicated test account covering: Home feed, Reels tab, Explore grid, Profile Reels tab, Story tray, Quick-block + undo toast.
- **Breakage protocol:**
  1. Save sanitized failing response into `fixtures/regressions/<date>-<issue>.json`.
  2. Write a failing Vitest test reproducing it.
  3. Update **only** `src/engine/detect.ts` or `src/isolated/selectors.ts`.
  4. Verify unit + E2E pass and bump patch release.

---

## 7. Prioritized Options to Improve Results

Ordered from **highest ROI / lowest effort** to **highest effort**:

1. **Text preprocessing first:** Hashtag splitting, emoji/Unicode normalization, synonym expansion, and transliteration (often beats swapping models).
2. **Author + follow-graph priors:** Boosting known-followed accounts and penalizing unfollowed suggested/promo accounts reduces false positives dramatically.
3. **Negative examples + contrastive scoring:** Let users mark exceptions; score `sim(post, topic_pos) - α * sim(post, topic_neg)`.
4. **Restore-as-feedback loop:** One-tap Restore in the "Hidden by AI" tray immediately supplies the highest-value hard negatives for threshold recalibration.
5. **Guided rule elicitation:** Ask 2–3 edge-case questions when users create a topic or natural-language rule (per *Social Media Feed Elicitation*, 2026).
6. **On-device logistic regression head:** Fits per-user weights over cached embeddings in <5 ms with zero server data.
7. **Selective uncertain-band escalation:** Only invoke Gemini Nano / opt-in cloud LLM on borderline scores, saving ~70–85% of LLM calls.
8. **Multimodal gap closure (optional Phase 11):** Viewport-gated thumbnail classification + selective two-pass crop on borderline images (per *Sieve*) for text-poor Reels/memes.
9. **Mindful friction alternative:** For content users are ambivalent about (e.g., Reels), offer a 3–10 s pause or subtle desaturation instead of binary hiding (per *WellScreen* & *SelfStop* & *Affective Filtering* 2026).
10. **Cross-device evaluation drift check:** Test on both WebGPU (Chrome desktop) and single-threaded WASM (Firefox / older laptops) to confirm numerical parity.
