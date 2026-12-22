// OfficeDrive website Worker.
// Serves the static site from ./public and handles one API route:
//   POST /api/waitlist  -> stores an early-access email in the WAITLIST KV namespace.
// Two ways in:
//   - JSON {"email": "...", "company": ""} from the page's script -> JSON reply.
//   - A plain form post (application/x-www-form-urlencoded) when the visitor has JavaScript off
//     -> a small HTML page saying whether it worked, so the email never ends up in a URL.
// Only /api/* reaches this code (run_worker_first in wrangler.jsonc); every other request is served from public/.

const ALLOWED_ORIGINS = new Set([
  "https://officedrive.io",
  "https://www.officedrive.io",
  "https://officedrive-website.georgekammar.workers.dev",
]);
const MAX_BODY_BYTES = 2048;
const MAX_EMAIL_BYTES = 254;
// One @, a dotted domain, and none of the characters that only show up in junk or markup.
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"\p{C}]+@[^\s@<>()[\]\\,;:"\p{C}.]+(\.[^\s@<>()[\]\\,;:"\p{C}.]+)+$/u;
const SECURITY_HEADERS = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...SECURITY_HEADERS },
  });
}

function page(status, title, message) {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title} · OfficeDrive</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.6 system-ui,sans-serif;color:#18181b;background:#fff}main{max-width:32rem;padding:24px}h1{font-size:28px;letter-spacing:-.03em;margin:0 0 8px}a{color:#2563eb}</style></head>
<body><main><h1>${title}</h1><p>${message}</p><p><a href="/">Back to officedrive.io</a></p></main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      ...SECURITY_HEADERS,
    },
  });
}

// Reply in the format the caller used: JSON for the script, a page for a plain form post.
function reply(asPage, status, body) {
  if (!asPage) return json(status, body);
  if (body.ok) return page(200, "You're on the list", "Thanks. We'll let you know when OfficeDrive opens.");
  if (body.error === "invalid_email") return page(400, "Check your email", "That email address doesn't look right. Go back and try again.");
  if (body.error === "rate_limited") return page(429, "Too many tries", "Please wait a minute and try again.");
  return page(status, "Something went wrong", "We couldn't save your email right now. Please try again later.");
}

// Rate-limit key: the IPv4 address, or the /64 network for IPv6, because one visitor can
// use any address in their own /64 and would otherwise get a fresh allowance each time.
export function limiterKey(ip) {
  if (!ip) return "unknown";
  if (!ip.includes(":") || ip.includes(".")) return ip;
  const [head, tail] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

// Read the body, giving up as soon as it passes the limit. Returns null when it is too large.
async function readBody(request) {
  if (Number(request.headers.get("Content-Length")) > MAX_BODY_BYTES) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
}

export async function handleWaitlist(request, env) {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { Allow: "POST", ...SECURITY_HEADERS } });
  }
  const contentType = (request.headers.get("Content-Type") || "").toLowerCase();
  const isJson = contentType.startsWith("application/json");
  const isForm = contentType.startsWith("application/x-www-form-urlencoded");
  const asPage = isForm;

  const origin = request.headers.get("Origin");
  if (!origin || !ALLOWED_ORIGINS.has(origin)) {
    return reply(asPage, 403, { ok: false, error: "origin" });
  }
  if (!isJson && !isForm) {
    return json(415, { ok: false, error: "content_type" });
  }

  // Basic abuse protection: a few sign-ups per minute per visitor (binding is optional).
  if (env.WAITLIST_LIMITER) {
    let success = true;
    try {
      ({ success } = await env.WAITLIST_LIMITER.limit({ key: limiterKey(request.headers.get("CF-Connecting-IP")) }));
    } catch {
      // If the limiter itself is down, let real sign-ups through.
      console.error("waitlist: rate limiter unavailable");
    }
    if (!success) return reply(asPage, 429, { ok: false, error: "rate_limited" });
  }

  let raw;
  try {
    raw = await readBody(request);
  } catch {
    return reply(asPage, 400, { ok: false, error: "bad_body" });
  }
  if (raw === null) {
    return reply(asPage, 413, { ok: false, error: "too_large" });
  }
  let data;
  if (isJson) {
    try {
      data = JSON.parse(raw);
    } catch {
      return reply(asPage, 400, { ok: false, error: "bad_json" });
    }
  } else {
    data = Object.fromEntries(new URLSearchParams(raw));
  }
  if (!data || typeof data !== "object") {
    return reply(asPage, 400, { ok: false, error: "bad_json" });
  }
  // Honeypot: the form has a hidden "company" field people never see. Bots fill it.
  // Answer as if it worked so they don't retry, but store nothing.
  if (typeof data.company === "string" && data.company.trim() !== "") {
    return reply(asPage, 200, { ok: true });
  }
  const email = typeof data.email === "string" ? data.email.trim().toLowerCase() : "";
  if (new TextEncoder().encode(email).length > MAX_EMAIL_BYTES || !EMAIL_RE.test(email)) {
    return reply(asPage, 400, { ok: false, error: "invalid_email" });
  }
  const key = "email:" + email;
  try {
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
  } catch {
    // Never claim success when the sign-up wasn't saved. No email in the log.
    console.error("waitlist: storage unavailable");
    return reply(asPage, 503, { ok: false, error: "storage" });
  }
  // Same answer for new and repeat sign-ups, so the form can't be used to check who is on the list.
  return reply(asPage, 200, { ok: true });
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
