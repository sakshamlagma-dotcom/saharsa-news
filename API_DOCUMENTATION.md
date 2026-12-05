# API documentation (Cloudflare Worker)

All API paths are proxied from Pages to `saharsa-news-api`. JSON endpoints require the HttpOnly `sn_session` cookie unless called out as public or automation-token endpoints.

The current production website uses the separate Render/Express API. Both backends implement the AI-draft review flow independently: Render stores newsroom records in `render_*` collections and AI drafts in `render_ai_drafts`; the Worker stores its own records in unprefixed collections, including `ai_drafts`. These stores are not synchronized or merged.

## Render/Express production newsroom

The Render API is the production newsroom backend. Its manual submission workflow is separate from the Worker API documented below:

- `POST /api/articles` — authenticated `SUPER_ADMIN`, `ADMIN`, `EDITOR`, or `REPORTER`. Accepts `title`, `body`, `category`, `location`, `sourceName`, optional `sourceUrl`, and optional `featuredImage`. Submissions are always saved as `PENDING_REVIEW`; source attribution and links are retained.
- A `SUPER_ADMIN` or `ADMIN` must move a manual submission through `VERIFIED` and then `APPROVED`. Only approved stories can be published. Sensitive-topic submissions require a separate `SENSITIVE_VERIFIED` Admin action after `VERIFIED` and before approval; no submission is published automatically.
- Editing any manual submission, including a published one, withdraws it to `PENDING_REVIEW`, clears verification, and requires Admin review before it is public again.
- Existing Gemini drafting and editing remain available to editors and Admins. Approving an AI draft for a manual submission applies the draft but returns the article to `PENDING_REVIEW` with verification cleared; the source attribution remains intact.
- `POST /api/media/sign` — the same newsroom roles, including `REPORTER`, can request an upload signature when Cloudinary is configured. A public image URL can be supplied instead.
- RSS sources default to disabled. A source must pass feed validation before an administrator enables it. Publisher `robots.txt` rules are checked before feed requests; disallowed or access-restricted sources are reported as `BLOCKED` and disabled. Invalid XML is reported as `FAILED` with `INVALID_FEED`, not as a publisher block.

The existing setup creates only the first SUPER_ADMIN; reporter/admin account invitation and role management are not available in the dashboard. Accounts must already be authorized in the Render newsroom to use these roles. These changes require no new environment variables or database migration.

Public Pages routes: `GET /`, `GET /article/:slug` (server-rendered NewsArticle schema), `GET /api/public/articles`, `GET /feed.xml`, `GET /sitemap.xml`, `GET /news-sitemap.xml`, and `GET /robots.txt`. Only `PUBLISHED` articles are exposed.

## Health and setup

- `GET /api/health` — Worker/Atlas health (requires MongoDB secret/network access).
- `GET /api/config` — public site, category/location and integration readiness configuration.
- `GET /api/auth/me` — current session and whether initial setup is required.
- `POST /api/auth/setup` — create the first SUPER_ADMIN only. Body: `{ "email": "admin@example.com", "password": "12+ characters" }`.
- `POST /api/auth/login` — body `{ "email", "password" }`; rate-limited.
- `POST /api/auth/logout` — destroy current session.

## Articles (authenticated)

- `GET /api/dashboard` — newsroom counters and failed automation jobs.
- `GET /api/articles?page=1&limit=25&status=NEW&category=सहरसा&location=Kahara` — paginated articles and total.
- `POST /api/articles` — body `{ "title", "body", "category", "location", "sourceUrl?", "sourceName?", "featuredImage?" }`. Sensitive topics enter `NEEDS_VERIFICATION`.
- `PATCH /api/articles/:id` — update `title`, `body`, `summary`, `seoTitle`, `seoDescription`, `category`, `location`, or `featuredImage`. Use an empty image value to remove it; image URLs must be public HTTP(S) URLs.
- `POST /api/articles/:id/status` — body `{ "status": "VERIFIED|APPROVED|PUBLISHED|REJECTED" }`. Publishing requires prior approval; sensitive stories require prior human verification.
- `POST /api/articles/bulk` — body `{ "action": "PUBLISHED|DELETE", "ids": ["..."] }` for 1–100 article IDs. Returns per-article results; publishing requires an approved, verified article and an Admin-approved AI draft when applicable. Bulk deletion is permanent and requires an authenticated newsroom role.
- `DELETE /api/articles/:id` — editor/admin action.

## Sources and ingestion

- `GET /api/sources` — list configured sources.
- `POST /api/sources` — admin body `{ "name", "url", "type?", "enabled?", "reliability?" }`.
- `PATCH /api/sources/:id` — admin body `{ "enabled": true|false }`.
- `POST /api/ingest` — authenticated manual RSS fetch; imported articles always require verification.
- `POST /api/automation/discover` — machine endpoint requiring `Authorization: Bearer <AUTOMATION_TOKEN>`. Fetches a bounded number of enabled feeds; returns job ID, added count and errors.
- `GET /api/automation/status` — enabled state and recent jobs.
- `PATCH /api/automation/control` — admin body `{ "enabled": true|false }` to pause/resume discovery.
- `GET /api/automation/jobs/:id` — editorial/admin job details.
- `GET /api/articles/:id/ai-draft` — reopen the latest saved draft awaiting review.
- `POST /api/ai/draft/:id` — editor-triggered Gemini draft generation from an existing article. The response is saved as `NEEDS_EDITOR_REVIEW`; it does not update, approve, or publish the article.
- `PATCH /api/ai/drafts/:id` — editor/admin edits to headline, summary, full body, category, event location, SEO title/description, and verification notes.
- `POST /api/ai/drafts/:id/status` — Admin/SUPER_ADMIN only; body `{ "status": "APPROVED|REJECTED" }`. Approval applies the reviewed content and moves the article to `APPROVED`; use the separate article status route to publish. Sensitive stories must first be verified.
- Gemini errors return safe codes; HTTP 429 forwards a numeric `Retry-After` value when provided, timeouts return 504, and network/invalid-response failures do not save drafts. Requests are not automatically retried, avoiding repeat quota use; editors can retry from the dashboard.
- `POST /api/media/sign` — editor-only short-lived Cloudinary upload signature. Client uploads the selected image directly to Cloudinary; API secret stays server-side. Cloudinary is optional; editors can also enter a public image URL manually.

`GEMINI_API_KEY` is a server-side secret in Render or `wrangler secret` for the Worker; never expose it to browser code or commit it to the repository.

## Audit

- `GET /api/audit?limit=50` — SUPER_ADMIN/ADMIN only.

Roles: SUPER_ADMIN, ADMIN, EDITOR and REPORTER. Account invitation/role-management UI is not implemented; only the initial SUPER_ADMIN can be created through public setup. Facebook/Instagram publishing APIs are not implemented yet and are intentionally shown as unavailable even if tokens are set.
