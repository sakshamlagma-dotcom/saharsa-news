# Automation guide

## Production RSS discovery

The active repository schedule is `.github/workflows/discover.yml`: GitHub Actions runs at minute 23 of every hour and supports `workflow_dispatch`. It calls `POST https://saharsa-news.onrender.com/api/automation/discover` with the `AUTOMATION_TOKEN` bearer secret. Curl retries transient failures up to two times, with a ten-second delay; the server's discovery lock, canonical URL/title duplicate checks, and source keys make a retry safe. Keep the token in the Render service environment and GitHub Actions secrets only.

The Render API checks the saved automation setting before accepting scheduled discovery. Pausing returns a conflict to the scheduled caller; resuming permits the next hourly run. The authenticated newsroom's explicit “अभी RSS जांचें” action remains a manual run. Jobs record completion state, source-level errors, counts, and timestamps; each source records its last fetch, success, and error. Discovered articles remain unverified and are never auto-published.

## Separate Cloudflare Worker

`worker/src/index.js` contains a `scheduled` handler, but the checked-in `worker/wrangler.toml` has no `[triggers]` or `crons` entry, and the production GitHub Actions workflow targets Render, not the Worker. Treat Worker Cron as inactive unless a provider-side configuration is independently verified. The Worker uses a different API and unprefixed MongoDB collections; it is not a drop-in scheduler/API for the Render production data.

The Worker discovery routine also checks its own automation setting, records job/source state, deduplicates with a source key, and leaves items in `NEEDS_VERIFICATION`. Its state is separate from Render's. Do not mix or migrate these stores without a separately approved mapping, backup, and migration.

An editor can request a Gemini Hindi draft from an existing item. It is saved separately as `NEEDS_EDITOR_REVIEW`; AI output is not a verification record. A signed Cloudinary upload allows the admin form to store a featured image without exposing the Cloudinary API secret.

## Editorial safety

- Review source permission, licensing and fetch limits before adding it.
- Imported source text is retained as source material; editors must produce original reporting and attribution before publishing.
- Crime, death, accidents and allegations need human review and are blocked from the simple approval transition.
- Never publish an item on the basis of API/RSS availability alone.
- Verify date, location, source authority, independent confirmation and privacy impact.

## Planned workflow

`scheduled source fetch → parse → normalize → deduplicate → location relevance → source evidence → verification record → original Hindi draft → human/policy approval → owned site publish → notification/social queue`

Each future stage should be persisted as an idempotent job with retry limits and audit records. Automatic publication should remain disabled until the source allowlist, verification threshold and exception policy are configured and reviewed.
