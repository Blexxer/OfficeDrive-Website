# OfficeDrive website

Public website for OfficeDrive at officedrive.io.

- `public/index.html` is the home page, `public/privacy.html` the privacy notice (served at /privacy), `public/404.html` the not-found page. Every file in `public/` is served as-is.
- `public/_headers` sets security headers (CSP, HSTS, nosniff, frame blocking) on every page; `robots.txt` and `sitemap.xml` are for search engines.
- `src/worker.js` handles `/api/*` only (everything else is served straight from `public/`):
  - `POST /api/waitlist` with `{"email": "..."}` saves an early-access sign-up in the `WAITLIST` KV namespace
    (`officedrive-waitlist`). Key `email:<address>`, value JSON with `signed_up_at`, `source`, `country`.
    Requests must come from officedrive.io (Origin check); a hidden `company` field catches bots; at most 5 tries a minute per visitor (`WAITLIST_LIMITER`).
    Without JavaScript the forms post normally and get a small confirmation page back, so the email never appears in a URL.
- Hosting: Cloudflare Workers (static assets + the small Worker above), configured in `wrangler.jsonc`.
- Deploys automatically: every push to `main` publishes the site.
- Tests: `node test/worker.test.mjs` (no dependencies).
- No build step, no secrets.

To see sign-ups: Cloudflare dashboard → Storage & Databases → KV → `officedrive-waitlist`.

The OfficeDrive app itself is a separate project, served at app.officedrive.io.
