# Fixtures Policy & Structure

`fixtures/` holds **synthetic or strictly sanitized** JSON samples used by:
- Pure-engine unit tests (`tests/unit/`)
- Offline AI evaluation benchmarks (`tests/eval/`)
- Playwright MV3 E2E network mocking (`tests/e2e/`)

## Mandatory sanitization checklist
Before committing any captured sample, **remove or replace**:
- Cookies, `fb_dtsg`, CSRF tokens, authorization headers, `sessionid`, `ds_user_id`
- Real usernames, numeric `pk` IDs, email addresses, phone numbers, private DMs
- Real CDN signed image/video URLs (replace with `https://example.invalid/media.jpg`)
- Any real user's personal captions (keep real feed evaluation datasets in `.gitignore`d `tests/eval/local-data/`)

## Naming convention
- `sample-*.json` — synthetic baseline fixtures covering major shapes
- `regressions/YYYY-MM-DD-<short-slug>.json` — sanitized minimal reproducers for broken shapes
