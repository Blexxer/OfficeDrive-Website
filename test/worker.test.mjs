import assert from "node:assert/strict";
import worker, { handleWaitlist } from "../src/worker.js";

function kv() {
  const m = new Map();
  return { m, get: async (k) => m.get(k) ?? null, put: async (k, v) => { m.set(k, v); } };
}
function req(body, { origin = "https://officedrive.io", method = "POST", ct = "application/json" } = {}) {
  const headers = {};
  if (origin) headers.Origin = origin;
  if (ct) headers["Content-Type"] = ct;
  return new Request("https://officedrive.io/api/waitlist", { method, headers, body: method === "POST" ? body : undefined });
}

const env = { WAITLIST: kv(), ASSETS: { fetch: async () => new Response("asset") } };

// valid sign-up stored once, lower-cased
let r = await handleWaitlist(req(JSON.stringify({ email: "  Jane@Example.com ", company: "" })), env);
assert.equal(r.status, 200);
assert.ok(env.WAITLIST.m.has("email:jane@example.com"));
const first = env.WAITLIST.m.get("email:jane@example.com");
// repeat sign-up: same answer, record not overwritten
r = await handleWaitlist(req(JSON.stringify({ email: "jane@example.com" })), env);
assert.equal(r.status, 200);
assert.equal(env.WAITLIST.m.get("email:jane@example.com"), first);
// invalid email
r = await handleWaitlist(req(JSON.stringify({ email: "nope" })), env);
assert.equal(r.status, 400);
// honeypot: ok but nothing stored
r = await handleWaitlist(req(JSON.stringify({ email: "bot@spam.com", company: "Acme" })), env);
assert.equal(r.status, 200);
assert.ok(!env.WAITLIST.m.has("email:bot@spam.com"));
// wrong origin / missing origin
assert.equal((await handleWaitlist(req(JSON.stringify({ email: "a@b.co" }), { origin: "https://evil.example" }), env)).status, 403);
assert.equal((await handleWaitlist(req(JSON.stringify({ email: "a@b.co" }), { origin: null }), env)).status, 403);
// wrong content type, bad json, too large, wrong method
assert.equal((await handleWaitlist(req("email=a@b.co", { ct: "application/x-www-form-urlencoded" }), env)).status, 415);
assert.equal((await handleWaitlist(req("{not json"), env)).status, 400);
assert.equal((await handleWaitlist(req(JSON.stringify({ email: "a@b.co", pad: "x".repeat(3000) })), env)).status, 413);
assert.equal((await handleWaitlist(req(null, { method: "GET", ct: null }), env)).status, 405);
// routing: other paths go to assets, unknown /api 404
assert.equal(await (await worker.fetch(new Request("https://officedrive.io/"), env)).text(), "asset");
assert.equal((await worker.fetch(new Request("https://officedrive.io/api/other"), env)).status, 404);
assert.equal(env.WAITLIST.m.size, 1);
console.log("all worker tests passed");
