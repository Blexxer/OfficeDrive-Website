// OfficeDrive website Worker.
// Serves the static site from ./public and handles one API route:
//   POST /api/waitlist  {"email": "...", "company": ""}  -> stores the email in the WAITLIST KV namespace.
// Only /api/* reaches this code (run_worker_first in wrangler.jsonc); every other request is served from public/.

const ALLOWED_ORIGINS = new Set([
  "https://officedrive.io",
  "https://www.officedrive.io",
  "https://officedrive-website.georgekammar.workers.dev",
]);
const MAX_BODY_BYTES = 2048;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

export async function handleWaitlist(request, env) {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "POST" } });
  }
  const origin = request.headers.get("Origin");
  if (!origin || !ALLOWED_ORIGINS.has(origin)) {
    return json(403, { ok: false, error: "origin" });
  }
  if (!(request.headers.get("Content-Type") || "").toLowerCase().startsWith("application/json")) {
    return json(415, { ok: false, error: "content_type" });
  }
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) {
    return json(413, { ok: false, error: "too_large" });
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return json(400, { ok: false, error: "bad_json" });
  }
  if (!data || typeof data !== "object") {
    return json(400, { ok: false, error: "bad_json" });
  }
  // Honeypot: the form has a hidden "company" field people never see. Bots fill it.
  // Answer as if it worked so they don't retry, but store nothing.
  if (typeof data.company === "string" && data.company.trim() !== "") {
    return json(200, { ok: true });
  }
  const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    return json(400, { ok: false, error: "invalid_email" });
  }
  const key = "email:" + email;
  const existing = await env.WAITLIST.get(key);
  if (!existing) {
    await env.WAITLIST.put(
      key,
      JSON.stringify({
        email,
        signed_up_at: new Date().toISOString(),
        source: "officedrive.io",
        country: (request.cf && request.cf.country) || null,
      })
    );
  }
  // Same answer for new and repeat sign-ups, so the form can't be used to check who is on the list.
  return json(200, { ok: true });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/waitlist") {
      return handleWaitlist(request, env);
    }
    if (url.pathname.startsWith("/api/")) {
      return json(404, { ok: false, error: "not_found" });
    }
    return env.ASSETS.fetch(request);
  },
};
