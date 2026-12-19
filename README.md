# OfficeDrive website

Public website for OfficeDrive at officedrive.io.

- `public/index.html` is the home page. Every file in `public/` is served as-is.
- `src/worker.js` handles `/api/*` only (everything else is served straight from `public/`):
  - `POST /api/waitlist` with `{"email": "..."}` saves an early-access sign-up in the `WAITLIST` KV namespace
    (`officedrive-waitlist`). Key `email:<address>`, value JSON with `signed_up_at`, `source`, `country`.
    Requests must come from officedrive.io (Origin check); a hidden `company` field catches bots.
- Hosting: Cloudflare Workers (static assets + the small Worker above), configured in `wrangler.jsonc`.
- Deploys automatically: every push to `main` publishes the site.
- Tests: `node test/worker.test.mjs` (no dependencies).
- No build step, no secrets.

To see sign-ups: Cloudflare dashboard → Storage & Databases → KV → `officedrive-waitlist`.

The OfficeDrive app itself is a separate project, served at app.officedrive.io.
