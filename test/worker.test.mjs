import assert from "node:assert/strict";
import worker, { handleWaitlist, limiterKey } from "../src/worker.js";

function kv() {
  const m = new Map();
  return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); } };
}
function req(body, { origin = "https://officedrive.io", method = "POST", ct = "application/json", ip = "1.2.3.4" } = {}) {
  const headers = { "CF-Connecting-IP": ip };
  if (origin) headers.Origin = origin;
  if (ct) headers["Content-Type"] = ct;
  return new Request("https://officedrive.io/api/waitlist", { method, headers, body: method === "POST" ? body : undefined });
}
const form = "application/x-www-form-urlencoded";
const env = { WAITLIST: kv(), ASSETS: { fetch: async () => new Response("asset") } };

// JSON: valid sign-up stored once, lower-cased
let r = await handleWaitlist(req(JSON.stringify({ email: "  Jane@Example.com ", company: "" })), env);
assert.equal(r.status, 200);
assert.equal(r.headers.get("Content-Type"), "application/json");
assert.equal(r.headers.get("X-Content-Type-Options"), "nosniff");
assert.ok(env.WAITLIST.m.has("email:jane@example.com"));
const first = env.WAITLIST.m.get("email:jane@example.com");
// repeat sign-up: same answer, record not overwritten
r = await handleWaitlist(req(JSON.stringify({ email: "jane@example.com" })), env);
assert.equal(r.status, 200);
assert.equal(env.WAITLIST.m.get("email:jane@example.com"), first);
// invalid email
assert.equal((await handleWaitlist(req(JSON.stringify({ email: "nope" })), env)).status, 400);
// honeypot: ok but nothing stored
r = await handleWaitlist(req(JSON.stringify({ email: "bot@spam.com", company: "Acme" })), env);
assert.equal(r.status, 200);
assert.ok(!env.WAITLIST.m.has("email:bot@spam.com"));
// wrong origin / missing origin
assert.equal((await handleWaitlist(req(JSON.stringify({ email: "a@b.co" }), { origin: "https://evil.example" }), env)).status, 403);
assert.equal((await handleWaitlist(req(JSON.stringify({ email: "a@b.co" }), { origin: null }), env)).status, 403);
// wrong content type, bad json, too large, wrong method
assert.equal((await handleWaitlist(req("email=a@b.co", { ct: "text/plain" }), env)).status, 415);
assert.equal((await handleWaitlist(req("{not json"), env)).status, 400);
assert.equal((await handleWaitlist(req(JSON.stringify({ email: "a@b.co", pad: "x".repeat(3000) })), env)).status, 413);
assert.equal((await handleWaitlist(req(null, { method: "GET", ct: null }), env)).status, 405);

// Plain form post (JavaScript off): stored, answered with an HTML page, email never in a URL
r = await handleWaitlist(req("email=Form%40Example.com&company=", { ct: form }), env);
assert.equal(r.status, 200);
assert.match(r.headers.get("Content-Type"), /^text\/html/);
assert.match(await r.text(), /on the list/);
assert.ok(env.WAITLIST.m.has("email:form@example.com"));
r = await handleWaitlist(req("email=bad", { ct: form }), env);
assert.equal(r.status, 400);
assert.match(await r.text(), /doesn't look right/);
r = await handleWaitlist(req("email=x%40y.co&company=bot", { ct: form }), env);
assert.equal(r.status, 200);
assert.ok(!env.WAITLIST.m.has("email:x@y.co"));
assert.equal((await handleWaitlist(req("email=a%40b.co", { ct: form, origin: "https://evil.example" }), env)).status, 403);

// Rate limiter (when bound): blocked requests store nothing
const limited = { ...env, WAITLIST_LIMITER: { limit: async () => ({ success: false }) } };
r = await handleWaitlist(req(JSON.stringify({ email: "limit@x.co" })), limited);
assert.equal(r.status, 429);
assert.ok(!env.WAITLIST.m.has("email:limit@x.co"));
const allowed = { ...env, WAITLIST_LIMITER: { limit: async ({ key }) => { assert.equal(key, "1.2.3.4"); return { success: true }; } } };
assert.equal((await handleWaitlist(req(JSON.stringify({ email: "ok@x.co" })), allowed)).status, 200);

// Storage down: an honest 503 in both formats, never "you're on the list"
const quiet = console.error;
console.error = () => {};
for (const broken of [
  { get: async () => { throw new Error("kv"); }, put: async () => {} },
  { get: async () => null, put: async () => { throw new Error("kv"); } },
]) {
  r = await handleWaitlist(req(JSON.stringify({ email: "down@x.co" })), { ...env, WAITLIST: broken });
  assert.equal(r.status, 503);
  assert.equal((await r.json()).ok, false);
  r = await handleWaitlist(req("email=down%40x.co", { ct: form }), { ...env, WAITLIST: broken });
  assert.equal(r.status, 503);
  assert.match(await r.text(), /couldn't save/);
}
// Limiter down: sign-ups still work
const limiterDown = { WAITLIST: kv(), WAITLIST_LIMITER: { limit: async () => { throw new Error("rl"); } } };
assert.equal((await handleWaitlist(req(JSON.stringify({ email: "a@b.co" })), limiterDown)).status, 200);
assert.equal(limiterDown.WAITLIST.m.size, 1);
console.error = quiet;

// IPv6 visitors are limited by network, not by single address
assert.equal(limiterKey("2001:db8:1:2:aaaa::1"), limiterKey("2001:0db8:0001:0002:ffff:1:2:3"));
assert.notEqual(limiterKey("2001:db8:1:2::1"), limiterKey("2001:db8:1:3::1"));
assert.equal(limiterKey("2001:db8::1"), "2001:db8:0:0::/64");
assert.equal(limiterKey("1.2.3.4"), "1.2.3.4");
assert.equal(limiterKey(null), "unknown");

// Size is counted in bytes, and an endless body is cut off instead of being read to the end
assert.equal((await handleWaitlist(req(JSON.stringify({ email: "a@b.co", pad: "\u20ac".repeat(800) })), env)).status, 413);
let pulled = 0;
const endless = new ReadableStream({ pull(c) { pulled++; c.enqueue(new Uint8Array(1024)); } });
r = await handleWaitlist(new Request("https://officedrive.io/api/waitlist", { method: "POST", duplex: "half", body: endless, headers: { Origin: "https://officedrive.io", "Content-Type": "application/json" } }), env);
assert.equal(r.status, 413);
assert.ok(pulled < 10);

// Junk addresses refused, unusual real ones accepted
const mail = async (email) => (await handleWaitlist(req(JSON.stringify({ email })), { WAITLIST: kv() })).status;
for (const bad of ["<script>@x.co", "a@b", "a@b..co", "a@.co", "a@@b.co", "a,b@x.co", "a\u0000@x.co", "a@x.co\nbcc:z@y.co", "\u20ac".repeat(100) + "@x.co"]) assert.equal(await mail(bad), 400, bad);
for (const good of ["first.last+tag@sub.example.co.uk", "o'brien@example.com", "j\u00fcrgen@m\u00fcller.de"]) assert.equal(await mail(good), 200, good);

// routing: other paths go to assets, unknown /api 404
assert.equal(await (await worker.fetch(new Request("https://officedrive.io/"), env)).text(), "asset");
assert.equal((await worker.fetch(new Request("https://officedrive.io/api/other"), env)).status, 404);
assert.deepEqual([...env.WAITLIST.m.keys()].sort(), ["email:form@example.com", "email:jane@example.com", "email:ok@x.co"]);
console.log("all worker tests passed");
