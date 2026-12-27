# Import news from a URL

The URL importer is part of the Render/Express newsroom API. It uses the existing MongoDB Atlas article collection, existing server-side Gemini configuration, admin sessions, and the current article review workflow. The separate Cloudflare Worker does not share this database or expose these routes; the admin hides the importer when the API does not advertise `integrations.urlImport`.

## Configuration

No new secret or database is required. The Render service must already have:

- `MONGODB_URI` for the existing `saharsa_news` database.
- `SESSION_SECRET` for the existing newsroom sessions.
- `GEMINI_API_KEY` and optional `AI_MODEL` for source-grounded Hindi drafts.

If Gemini is not configured, URL previews return a configuration error and record the failed attempt. Existing Cloudinary variables remain unchanged. The importer never uploads an article image to Cloudinary.

## Admin usage

1. Sign in to the Render-backed `/admin` dashboard as `SUPER_ADMIN` or `ADMIN`.
2. Open **Import news from URL** and submit a public article URL or RSS/Atom feed URL.
3. For a feed, choose one item from the returned list.
4. Review and edit the Hindi headline, summary, story, category, location, SEO fields, and verification notes.
5. Keep the image field empty unless the newsroom has permission to publish that image. To use one, enter its URL and explicitly confirm rights.
6. Select **Save for review**. The article enters `PENDING_REVIEW`; the normal verification, approval, and publish actions still apply.

The import history lists previews, successful imports, failures, and duplicate detections with the admin account and timestamps. A preview expires after 30 minutes. Reimporting an existing canonical URL or matching title is blocked as a possible duplicate.

## Source handling and privacy

Requests are limited to public HTTP/HTTPS hosts on standard ports. DNS answers and each redirect are checked against private and internal IP ranges; publisher `robots.txt` is checked before the page is fetched. Restricted or inaccessible pages are reported without bypassing publisher controls. A page is capped at 1 MiB, fetched with a bounded timeout, and never fetched with the admin's browser credentials.

The importer extracts publisher metadata and temporarily supplies bounded source text to the configured Gemini API to create an original Hindi draft. It does not save the source article body or copy the publisher's full article into MongoDB. The editable generated draft, source attribution, canonical URL, source publication date when available, and import timestamps are stored. Publisher images are candidates only; they are not selected or copied automatically.

## API

- `POST /api/url-imports/preview` — admin-only URL validation, secure fetch, metadata extraction, duplicate check, and editable Gemini preview. RSS feed URLs return `needsSelection` with safe story choices.
- `POST /api/url-imports/:id/confirm` — admin-only preview confirmation. Saves an attributed article in `PENDING_REVIEW` only.
- `GET /api/url-imports/history?limit=20` — admin-only recent import history.

No automatic publishing or production database migration is part of this feature.
