# Research Synthesis & Literature Review

This document compiles the peer-reviewed/arXiv papers, open-source architectures, and runtime engineering notes informing **FocusFeed**. Every entry captures *what was verified* and *how it changes our plan*.

---

## 1. Feed Interception & Client-Side Reranking

### 1.1 *Reranking Social Media Feeds: A Practical Guide for Field Experiments* (Stanford HCI / FeedMonitor)
- **Source:** arXiv:2406.19571v2 (updated Feb 2026) — https://arxiv.org/html/2406.19571v2
- **Code:** https://github.com/StanfordHCI/FeedMonitor
- **Key findings:**
  - Formalizes browser-extension feed interception as a practical blueprint for real-time feed modification without platform cooperation.
  - Emphasizes minimizing user-facing delay and tracking **what replaced removed content** (not just what was removed).
  - Notes that down-ranking/soft-intervention and complete removal are distinct intervention strategies with different trade-offs for user satisfaction.
  - Explicitly warns about platform schema churn requiring modular, easily updated parsers.
- **How it changes FocusFeed:**
  - Log both `hiddenCount` and `shownExposureCount` locally (for eval and reflection).
  - Keep **soft modes** (blur/collapse/"why hidden" or mindful delay) alongside hard removal, not just binary splicing.

### 1.2 FilterTube (Open Source, MIT)
- **Source:** https://github.com/varshneydevansh/FilterTube
- **Architecture docs:** https://deepwiki.com/varshneydevansh/FilterTube
- **Key findings:**
  - Demonstrates **JSON-first identity filtering**: resolve handles to immutable channel IDs (`UC...`), store learned maps locally, and treat short-form URLs as join keys until stronger owner data arrives.
  - Uses explicit rules (blocklist/whitelist, profiles, Study mode) in production; does **not** ship an LLM/semantic classifier by default. Local ML remains gated on being local, explainable, user-controlled, and non-profiling.
  - Uses a clean local-first privacy posture (zero accounts, device-local logs and rules, optional P2P sync later).
- **How it changes FocusFeed:**
  - Mirrors the JSON-first + `username → pk` identity waterfall.
  - Adopts FilterTube's bar for ML: local by default, explainable on demand, user-controlled, zero profiling.

### 1.3 Instagram MV3 Interception Patterns
- **Sources:**
  - `instagram-media-saver` architecture notes: https://github.com/Papan1a/instagram-media-saver/blob/master/docs/architecture.md
  - Network interception guide: https://dev.to/hamdi_laadhari/chrome-extension-network-interception-the-modern-way-to-scrape-instagram-and-beyond-49bl
  - `igexporter` (`kept`): https://github.com/shakibbinkabir/igexporter
- **Key engineering invariants confirmed:**
  - Both `MAIN`-world patcher and `ISOLATED` message listener must load at `document_start`; otherwise early `postMessage` payloads are silently dropped.
  - Initial reloads embed data in `<script type="application/json">` — pre-filter by markers (`image_versions2`, `video_versions`, `display_url`, `carousel_media`) and observe late streaming scripts.
  - **Ordering matters:** extract Reels/Stories before generic posts so stories do not leak as unknown-author posts.
  - **Single storage writer:** multiple tabs doing concurrent read-modify-write cause lost records; funnel all writes through the background service worker.
  - **Service worker is stateless in memory:** persist everything to storage/IndexedDB.

---

## 2. On-Device ML & Browser Extension Runtimes

### 2.1 *Running a Real ML Model Inside a Chrome MV3 Extension* (SpotRecall, Sep 2026)
- **Source:** https://medium.com/@dqj1998/running-a-real-ml-model-inside-a-chrome-mv3-extension-without-the-service-worker-eating-it-9ef768a06b77
- **Key findings:**
  - Chrome suspends MV3 service workers after ~30 seconds of idleness. Never host inference or treat SW memory as truth.
  - Use an **offscreen document** (`chrome.offscreen`) strictly for rebuildable, expensive compute, guarded by **one shared `ensureOffscreen()` promise** to avoid `createDocument()` races.
  - **Hidden CSP trap:** WebGPU/ONNX Runtime can attempt to dynamically import CDN-hosted `.mjs` modules and fail under strict MV3 CSP. Fix by bundling ONNX Runtime WASM/JSEP assets locally (`chrome.runtime.getURL('ort/')`) and setting `numThreads = 1` (since extension offscreen pages lack cross-origin isolation for `SharedArrayBuffer`).
  - Use sequence IDs for stale-job cancellation and serve keyword results immediately while semantic indexing is still loading.
- **How it changes FocusFeed:**
  - Formally upgrades architecture from 3 contexts to **4 contexts**.
  - Adds a dedicated CI check ensuring zero CDN runtime URLs are requested by the offscreen document.

### 2.2 *Sieve AI Image Detector* (Local ONNX Vision Architecture)
- **Source:** https://github.com/Phineas1500/sieve-ai-image-detector
- **Key findings:**
  - Viewport-gated processing (`IntersectionObserver` + `MutationObserver`) prevents wasting GPU/CPU on unseen images.
  - **Automatic numerical self-test:** verifies WebGPU computes the model accurately and automatically falls back to WASM (SIMD) if a GPU driver produces wrong values.
  - **Selective two-pass scoring (TTA):** runs a second inference pass only on borderline items (e.g. 25–85% confidence), cutting compute while stabilizing uncertain predictions.
- **How it changes FocusFeed:**
  - Directly informs our **uncertain-band escalation** pattern (Tier 0 → Tier 1 embeddings → optional Tier 3/4 LLM only on borderline items) and future Phase 11 thumbnail vision design.

### 2.3 Candidate Embedding Models for Transformers.js / ONNX
| Model | Quantized Size | Languages | Input Convention | License | Notes |
|---|---|---|---|---|---|
| `Xenova/multilingual-e5-small` | ~118 MB (q8 ONNX) | ~100 languages | Prefix `query: ` / `passage: ` | MIT | Strong default candidate for English + Hinglish / regional captions |
| `Xenova/paraphrase-multilingual-MiniLM-L12-v2` | ~118 MB (q8 ONNX) | 50+ languages | Plain text | Apache-2.0 (verify) | Good comparison baseline against E5-small in eval harness |
| `onnx-community/embeddinggemma-300m-ONNX` | ~300 MB | Multilingual | Model-specific | Gemma terms (verify before bundling) | Higher capacity option for desktop/WebGPU users |

*Benchmark source references:* https://webai.show/models/multilingual-e5-small/ · https://webai.show/models/multilingual-embeddings/ · https://webai.show/models/embeddinggemma/ · https://huggingface.co/blog/embeddinggemma

### 2.4 Chrome Built-in AI / Prompt API (Gemini Nano)
- **Sources:**
  - https://developer.chrome.com/docs/ai/prompt-api
  - https://developer.chrome.com/docs/modern-web-guidance/guides/built-in-ai/language-model (Nov 2026)
- **Verified requirements:**
  - Extensions can call `LanguageModel` directly without Origin Trial registration.
  - Hardware requirements remain steep: **22 GB free disk space**, **16 GB RAM + 4 CPU cores** (or **>4 GB VRAM** GPU), unmetered network for initial model download, desktop OS only (Windows 10/11, macOS 13+, Linux, Chromebook Plus ChromeOS).
- **How it changes FocusFeed:**
  - Never depend on Gemini Nano. Always check `LanguageModel.availability()` first and treat it strictly as an optional enhancement for uncertain-band judgment and guided rule elicitation.

### 2.5 Short-Form Video & On-Device Affective Filtering Papers
- *AI-powered detection of cyberbullying in short-form video content* (PMC12893605, 2026) — https://pmc.ncbi.nlm.nih.gov/articles/PMC12893605/: Highlights why multimodal cues (visual, audio, caption) matter for Reels/Shorts, reinforcing our honesty note that caption-only filtering has a ceiling on text-poor videos.
- *Real-Time Affective Filtering for On-Device Social Media Video* (arXiv:2609.21624, Sep 2026) — https://arxiv.org/html/2609.21624: Demonstrates real-time adaptation of Instagram video by decoupling inference from playback to hide latency without artifacts — validates our async timeout-bounded pipeline and suggests a lightweight **optional visual calming/desaturation** mode as an alternative to hiding Reels completely.

---

## 3. HCI & User-Control Research

### 3.1 *Social Media Feed Elicitation* (arXiv:2602.18594v1, Feb 2026)
- **Source:** https://arxiv.org/html/2602.18594v1
- **Key findings:**
  - Users routinely miss edge cases when writing natural-language feed preferences from scratch.
  - Interactive **feed elicitation interviews** (contextual follow-ups with concrete examples) produce significantly preferred custom feeds compared to manual one-shot descriptions.
- **How it changes FocusFeed:**
  - In Phase 10, replace the plain "type a rule" text box with a 2–3 question **guided rule wizard** that proposes concrete edge cases before compiling an inspectable deterministic rule.

### 3.2 *Value Alignment of Social Media Ranking Algorithms* (arXiv:2509.14434v1, Sep 2025)
- **Source:** https://arxiv.org/html/2509.14434v1
- **Key findings:**
  - Users can meaningfully configure feeds using explicit weights over high-level human values (Schwartz's Basic Human Values) rather than only raw keyword blocklists.
- **How it changes FocusFeed:**
  - Supports **topic bundles / value presets** (e.g., "Learning & Craft", "Friends Only", "Low Outrage") as starter profiles in Phase 8.

### 3.3 Digital Wellbeing & Design Friction
- *Designing Toward Digital Self-Awareness and Wellbeing* (*WellScreen*, arXiv:2509.21860v1, Sep 2025) — https://arxiv.org/html/2509.21860v1
  - Cites Monge Roffarello & De Russis (2019): across 42 digital wellbeing apps, users adhered to **only ~2%** of timer-based interventions.
  - Lightweight **estimation–reflection** prompts (ask user to estimate time/use, show actual) produced a **10% improvement in positive affect** in a 2-week deployment (N=25).
- *How Viewing One's Live Self Interrupts Mindless Short-Form Video* (*SelfStop*, arXiv:2604.19424v1, Apr 2026) — https://arxiv.org/html/2604.19424v1
  - Demonstrates that non-coercive **design friction** and self-related cues interrupt unconscious short-form video loops more respectfully than hard lockouts.
- **How it changes FocusFeed:**
  - Add Phase 5: optional **mindful friction** (3–10 s pause before opening Reels/Explore) and lightweight **estimate-vs-actual** daily check-in, instead of relying on brittle hard timers.

---

## 4. Cross-Browser & Testing References
- **WXT Content Scripts (`injectScript` vs `world: "MAIN"`, `createShadowRootUi`):** https://wxt.dev/guide/essentials/content-scripts.html
- **WXT Target Different Browsers (MV2 Firefox vs MV3 Chrome/Firefox-Android):** https://wxt.dev/guide/essentials/target-different-browsers
- **Playwright Chrome Extensions:** https://playwright.dev/docs/chrome-extensions
- **Playwright Network Mocking / HAR Replay:** https://playwright.dev/docs/mock
- **Testing Chrome Extensions in CI (popup, SW, daily live check):** https://extenify.app/blog/test-chrome-extension-with-playwright
