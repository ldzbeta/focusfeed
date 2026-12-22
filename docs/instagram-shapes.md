# Instagram Web JSON & DOM Shapes (Living Phase 0 Doc)

> **Purpose:** Single source of truth for reverse-engineered endpoint shapes, embedded bootstrap scripts, and stable DOM anchors. Everything documented here maps 1:1 to `src/engine/detect.ts` and `src/isolated/selectors.ts`.
>
> **Status:** Template ready — verify every row against live DevTools traffic on a **test account** during Phase 0.

---

## 1. Network Endpoints Allowlist

| Surface | URL Pattern | Method | `doc_id` / Query Hint | Pagination Cursor Field | Verified Date |
|---|---|---|---|---|---|
| Home feed (initial) | `/graphql/query` | POST | _TBD_ | _TBD_ | _pending_ |
| Home feed (REST fallback) | `/api/v1/feed/timeline/` | GET/POST | — | `next_max_id` / `more_available` | _pending_ |
| Reels feed | `/graphql/query` | POST | _TBD_ | _TBD_ | _pending_ |
| Explore grid | `/api/v1/discover/web/explore_grid/` or `/graphql/query` | GET/POST | _TBD_ | _TBD_ | _pending_ |
| Profile posts grid | `/graphql/query` | POST | _TBD_ | _TBD_ | _pending_ |
| Stories tray | `/graphql/query` or `/api/v1/feed/reels_tray/` | GET/POST | _TBD_ | — | _pending_ |
| Comments | `/api/v1/media/{id}/comments/` | GET | — | _TBD_ | _pending_ |

---

## 2. First-Load Embedded HTML Data

Check how initial content arrives on full page reload (`Ctrl+Shift+R`):
- Tag selector: `script[type="application/json"]`
- Pre-filter markers (substring check before `JSON.parse`):
  - `image_versions2`
  - `video_versions`
  - `display_url`
  - `carousel_media`
- Streaming late scripts: verify whether a `MutationObserver` on `document.documentElement` catches additional `<script>` nodes before React hydrates.

---

## 3. Media Shape Signatures (`src/engine/detect.ts`)

| Kind | Candidate Distinguishing Fields (to verify) | Author ID Field | Caption / Alt Fields | Extraction Order |
|---|---|---|---|---|
| **Story** | `reel_type`, `items[]`, tray wrapper | `user.pk` / `user.id` | — | **1 (before post)** |
| **Ad / Sponsored** | `ad_id`, `is_ad`, `label === "Sponsored"`, `sponsor_tags` | `user.pk` / `owner.id` | `caption.text`, `accessibility_caption` | **2** |
| **Suggested** | `follow_ranking_token`, `is_suggested`, `explore`, `friendship_status.following === false` | `user.pk` / `owner.id` | `caption.text` | **3** |
| **Reel / Clip** | `product_type === "clips"`, `clips_metadata`, `media_type === 2` + `video_versions` | `user.pk` / `owner.id` | `caption.text`, `clips_metadata.audio_info` | **4** |
| **Carousel** | `carousel_media[]`, `media_type === 8` | `user.pk` / `owner.id` | `caption.text`, per-slide `accessibility_caption` | **5** |
| **Standard Post** | `pk`/`id` + `code` + (`user` or `owner`) | `user.pk` / `owner.id` | `caption.text`, `accessibility_caption` | **6** |

---

## 4. Stable DOM Anchors (`src/isolated/selectors.ts`)

> **Rule:** Never use obfuscated CSS class names. Record only structural / semantic anchors.

| UI Element | Candidate Stable Anchor | Verified Date | Notes |
|---|---|---|---|
| Sidebar Reels link | `a[href="/reels/"]`, `a[href^="/reels/"]` | _pending_ | Hide closest nav item wrapper |
| Sidebar Explore link | `a[href="/explore/"]` | _pending_ | Hide closest nav item wrapper |
| Profile Reels tab | `a[href$="/reels/"]` within profile tablist | _pending_ | Scope to `role="tablist"` |
| Feed post card | `article` | _pending_ | Verify virtualized wrapper behavior |
| Reel link inside feed | `a[href^="/reel/"]` | _pending_ | Distinguish from author avatar links |
| Timestamp anchor | `time[datetime]` | _pending_ | Reliable anchor for post header/footer |

---

## 5. Edge Cases to Verify in Phase 0
- [ ] What happens if an entire page's `edges` / `feed_items` array is spliced to `[]`? Does infinite scroll stall or loop?
- [ ] Does `fetch` return `content-encoding: gzip`/`br` or `content-length` headers that break `new Response(JSON.stringify(filtered), ...)` if not stripped?
- [ ] Which endpoints use `XMLHttpRequest` vs `window.fetch`?
- [ ] Are `accessibility_caption` (alt text) fields present on feed JSON responses?
- [ ] How does SPA navigation (Home → Reels → Profile → Home) trigger new requests?
