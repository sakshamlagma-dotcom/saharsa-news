# Saharsa News

Hindi-first local newsroom. Read-only checks on 2026-12-01 found that `https://saharsanews.online/` and `https://saharsa-news.onrender.com/` return the Render/Express API contract (`/api/health` reports `database: mongodb`; `/api/config` includes `rssRegions`). The current production API therefore matches `server.js` and MongoDB Atlas. Those checks do not expose DNS/provider settings or live collection contents.

## Separate Cloudflare target

`public/` contains the public site and admin UI; `functions/` contains Pages Functions; `worker/` contains a separate Hono API implementation. This Cloudflare target is not verified as the current production backend. It has a different API contract and uses unprefixed MongoDB collections, while Render uses `render_*` collections. Do not route production traffic to the Worker or assume its database contains Render data; a future cutover requires an approved migration plan and backup. See [DEPLOYMENT.md](./DEPLOYMENT.md).

## Roadmap

1. **Foundation (Cloudflare target):** first-admin setup, login/session, roles, Atlas-backed articles/sources/audit, dashboard and public pages.
2. **Discovery:** limited RSS/Atom fetch, Saharsa relevance and deterministic deduplication, scheduled Worker/GitHub triggers, retry and job history. Items remain unverified.
3. **AI/image starter:** editor-triggered, source-grounded Gemini draft saved for human review, editable with category/location/SEO fields, and gated by Admin approval before the separate publish action; signed Cloudinary image upload.
4. **Owned publishing:** public article pages, sitemap, News sitemap, RSS and SEO metadata. Editors progress articles through VERIFIED → APPROVED → PUBLISHED.
5. **Social publishing (pending):** official Meta API queue, eligibility/token status, retries and audit history.
6. **Reels (pending):** licensed assets, Hindi TTS, subtitles, FFmpeg templates and gated publishing.
7. **Production hardening:** backups, monitoring, analytics and high-volume testing.

## Run locally

For the local legacy prototype, use the local Express setup below. For Pages/Workers development and deployment, use [DEPLOYMENT.md](./DEPLOYMENT.md).

1. Install Node.js 20+.
2. Run `npm ci` in this folder.
3. Copy `.env.example` to `.env` and set a local MongoDB URI and a long random session secret.
4. Run `npm start` and visit `http://localhost:4310`.

The SQLite migration script is retained for explicitly planned imports; it does not run automatically. Never run a migration against production without an approved plan and backup.

## Current functions

- Public newsroom at `/`, admin UI at `/admin`, Pages Functions SSR article pages, RSS and sitemaps.
- Render/Express API backed by MongoDB Atlas; a separate Worker implementation is retained.
- First SUPER_ADMIN setup, role checks, admin login and login-attempt throttling.
- Manual and scheduled RSS ingestion with bounded feed batches, local relevance classification, hash-based duplicate key and job/error records.
- Human-gated article status transitions; sensitive stories cannot use the standard approval path.
- Editor-triggered Gemini drafts, server-side secret handling, editable persisted drafts, human/Admin review gates and signed Cloudinary uploads (only active when secrets are configured).
- Render-only URL/RSS news import with SSRF and robots checks, publisher attribution, Gemini-generated editable Hindi drafts, duplicate detection, admin import history, and mandatory `PENDING_REVIEW` handling. See [URL_IMPORT_GUIDE.md](./URL_IMPORT_GUIDE.md).
- Automation pause/resume control, source enable/disable, latest job state in admin UI.
- GitHub Actions deploy and scheduled discovery workflow.

## Not production-complete yet

This is not the full autonomous platform. Multi-source fact verification, automatic publishing, Meta APIs, TTS/video generation, email/Telegram, analytics and full role/user management remain pending. GitHub/Cloudflare/Atlas accounts and their secrets are needed before real cloud deployment; none are embedded in the repo. Read [FREE_TIER_LIMITS.md](./FREE_TIER_LIMITS.md) for quota constraints.

Run `npm run check`, `npm test`, and `npm audit --omit=dev` for syntax, integration-flow, and production-dependency checks.

See [API_DOCUMENTATION.md](./API_DOCUMENTATION.md), [AUTOMATION_GUIDE.md](./AUTOMATION_GUIDE.md), and [DEPLOYMENT.md](./DEPLOYMENT.md).
