# OfficeDrive website

Public website for OfficeDrive at officedrive.io.

- `public/index.html` is the home page. Every file in `public/` is served as-is.
- Hosting: Cloudflare Workers (static assets), configured in `wrangler.jsonc`.
- Deploys automatically: every push to `main` publishes the site.
- No build step, no secrets.

The OfficeDrive app itself is a separate project, served at app.officedrive.io.
