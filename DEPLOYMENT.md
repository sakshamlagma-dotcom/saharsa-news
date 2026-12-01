# Production evidence and deployment boundaries

Read-only production checks on 2026-12-01 found that `saharsanews.online` and `saharsa-news.onrender.com` return the same Render/Express API shape: `/api/health` reports `database: mongodb`, and `/api/config` includes `rssRegions`, matching `server.js`. The public `/api/public/articles` endpoint returned an empty list in this check. The Worker source instead reports `mongodb-atlas` and exposes a different API contract. The Pages.dev hostname could not be resolved from this environment.

The evidence supports Render/Express as the current production API, but does not establish the custom domain's DNS/provider configuration or reveal database contents. Render uses prefixed collections such as `render_articles`, `render_news_sources`, and `render_automation_jobs`; the Worker uses unprefixed collections such as `articles`, `news_sources`, and `automation_jobs`. Do not switch production traffic, share Worker data assumptions, migrate, or deploy as part of this audit. Any cutover requires an approved mapping, backup, and migration plan.

The production scheduler is `.github/workflows/discover.yml`: GitHub Actions calls the Render API hourly at minute 23, with retries and a manual dispatch option. `.github/workflows/deploy.yml` deploys only the separate Worker from `worker/`; it does not deploy Render or configure Pages. The checked-in Worker configuration has no Cron Trigger. Keep these paths distinct.

## Render production environment

The Render Express service requires `MONGODB_URI` and a `SESSION_SECRET` of at least 32 characters. `MONGODB_DB` defaults to `saharsa_news`; `PORT` is supplied by Render. `AUTOMATION_TOKEN` must be configured both in the Render service and as a GitHub Actions secret for the hourly workflow. Optional integrations use `GEMINI_API_KEY` / `OPENAI_API_KEY` and `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET`. Configure values only in provider secret settings; never put real credentials in the repository.

## Separate Cloudflare target (not verified as production)

The following describes the repository's alternate Pages/Worker setup; it is not evidence that the current production site is deployed there. Do not follow its cutover steps against production without a separately approved migration plan.

There are two separate Cloudflare targets. Keep the Pages project rooted at the repository root so it can see both `public/` and the root `functions/` directory. Keep the API Worker rooted at `worker/`, where `worker/wrangler.toml` points to `src/index.js`.

For the Pages project connected to this GitHub repository, use these Dashboard build settings:

| Setting | Value |
|---|---|
| Project name | `saharsa-news` |
| Production branch | `main` |
| Framework preset | `None` |
| Root directory | repository root (`/`, leave the field blank/default) |
| Build command | `exit 0` |
| Build output directory | `public` |

Do not use `wrangler deploy` as the Pages build command. It is the Worker deploy command and, from the repository root, the root Pages config has no Worker `main` entrypoint. Pages Git integration is the only frontend deployment path. The GitHub Actions workflow deploys only the backend Worker from `worker/`, so pushes will not trigger a second Pages deployment.

The root `wrangler.toml` is the Pages config and binds Pages Functions' `API` service to the separately deployed `saharsa-news-api` Worker. The `worker/wrangler.toml` is the API Worker config; do not point Pages at that file or move the Pages `functions/` directory into `public/`.

## Cloudflare Workers Git integration

Configure the API Worker as a separate Workers project with **Root directory** `worker`, **Build command** `npm ci`, and **Deploy command** `npm run deploy`. The deploy script explicitly loads `worker/wrangler.toml`, whose `main` points to the existing `worker/src/index.js` entry-point. Do not run `wrangler deploy` from the repository root: its `wrangler.toml` is for Pages and has no Worker entry-point. Keep the existing GitHub Actions deployment workflow unchanged; it already installs from `worker/` and runs Wrangler with `working-directory: worker`.

For a Pages Git integration deployment, add **Settings → Bindings → Add → Service binding** with Variable name `API` and Service `saharsa-news-api`, then redeploy Pages. Keep this value aligned with the `API` binding in the root Pages config for local Wrangler development.

## One-time provider setup

1. Create a Cloudflare Free account and a GitHub repository. For a private GitHub Free repository, Actions includes 2,000 standard runner minutes/month; public standard runners are free, but public scheduled workflows can be disabled after 60 days of no repository activity.
2. Create a MongoDB Atlas Free cluster (M0), choose the closest supported region, create a database user with access only to the `saharsa_news` database, and copy the `mongodb+srv://` URI. M0 has a hard 512 MB data+index limit.
3. In Atlas Network Access, allow the Worker to connect. Cloudflare Worker egress does not have a single fixed IPv4 allowlist for this setup. The broad `0.0.0.0/0` access-list entry may be necessary; use a strong dedicated database password and least-privilege user, and do not reuse the Atlas owner account. This is a security tradeoff of direct public Worker-to-Atlas connectivity on the free architecture.
4. Create a Cloudflare API token with account permissions to edit Workers and Pages. Keep the token only in GitHub Actions secrets.
5. Optional: create a Cloudinary Free account and a Gemini API key. Free Gemini requests may have content-use terms; omit sensitive data from prompts.

## Initial deployment setup

Do not run these commands until deployment is approved. First create/deploy the API Worker, then connect the Pages Git integration and add its service binding. The `saharsa-news-api` service must exist before Pages can bind to it.

From this project directory:

```sh
cd worker
npm ci
npx wrangler login
npx wrangler secret put MONGODB_URI
npx wrangler secret put AUTOMATION_TOKEN
# Optional secrets:
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put CLOUDINARY_CLOUD_NAME
npx wrangler secret put CLOUDINARY_API_KEY
npx wrangler secret put CLOUDINARY_API_SECRET
npx wrangler deploy
```

Use a unique strong random `AUTOMATION_TOKEN` for the separate Worker target if its protected discovery endpoint will be used. The production Render workflow uses the Render service's `AUTOMATION_TOKEN` and a matching GitHub Actions secret; do not point that workflow at the Worker. `MONGODB_URI` is the Atlas driver URI for database `saharsa_news`. The checked-in Worker config has no Cron Trigger; production discovery uses the hourly GitHub Actions scheduler. Add permitted RSS sources in the authenticated production newsroom; do not create or reset an admin during a code-only deployment.

Create the Pages project through **Cloudflare Dashboard → Workers & Pages → Create application → Pages → Connect to Git** using the build settings above. Pages will deploy from the configured `main` branch. Do not run `wrangler pages project create` or `wrangler pages deploy` while using Pages Git integration.

The Pages service binding named `API` points to the deployed Worker `saharsa-news-api`. The site will be available at `https://saharsa-news.pages.dev`; Pages supplies HTTPS. A custom domain is optional and domain registration may cost money.

## GitHub Actions setup

Push this repository to GitHub with the default branch named `main`. Add repository Actions secrets:

- `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` — only for the separate Worker deployment.
- `AUTOMATION_TOKEN` — the Render service token required by `.github/workflows/discover.yml`; the workflow currently targets the Render URL directly and does not use a `SAHARSA_API_BASE_URL` secret.

`.github/workflows/deploy.yml` deploys only the Worker on changes under `worker/`; this is not the Render production deployment. `.github/workflows/discover.yml` calls the Render API hourly with bounded retries; its Render URL is currently specified in the workflow. The `AUTOMATION_TOKEN` secret must match the Render service environment variable. The checked-in Worker config has no Cron Trigger, so its `scheduled` handler is not an active scheduler in this repository configuration.

## First run

1. For the separate Pages target only, create its first SUPER_ADMIN only after confirming that it is connected to its intended, separate database.
2. Add authorized RSS sources in the News Sources panel. Respect source terms, robots rules, attribution and feed rate limits.
3. Verify Automation Control and test discovery only in the intended environment. Imported stories stay in verification.
4. Configure Cloudinary/Gemini secrets only if needed. Confirm integrations in that environment.
5. Production scheduled discovery continues to target Render; do not replace its endpoint with the Worker URL without an approved data migration and cutover plan.

## Local Cloudflare development

Use two terminals. Start the Worker from `worker/` with local secrets in an ignored `.dev.vars` file copied from `.dev.vars.example`:

```sh
cd worker
npm ci
npm run dev
```

In another terminal from the project root:

```sh
./worker/node_modules/.bin/wrangler pages dev public
```

Local API calls need a reachable Atlas cluster. Never commit `.dev.vars`, credentials, Atlas URI, Cloudinary secret or Meta tokens.

## Secrets and rotation

Set or rotate Worker secrets with `npx wrangler secret put SECRET_NAME` from `worker/`. GitHub Actions secrets are separate copies. If a secret is exposed, rotate it at its provider and update both locations. No secret belongs in `public/`, HTML, JavaScript, `wrangler.toml`, or Git history.

See [FREE_TIER_LIMITS.md](./FREE_TIER_LIMITS.md) for verified quotas, tradeoffs and official links. Keep a periodic Atlas export; M0 is not a backup service.
