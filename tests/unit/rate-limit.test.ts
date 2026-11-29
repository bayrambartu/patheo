import assert from "node:assert/strict";
import {
  RATE_LIMITS, clientIpFromHeaders, deriveLimitKey, isOverLimit, limitKey, normalizeClientIp,
  parseProxyMode, retryAfterMinutes, runGates, signInGates, windowStartFor, type Gate,
} from "../../src/lib/rate-limit";

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log("  PASS ", name); };
const pending: Promise<void>[] = [];
const ta = (name: string, fn: () => Promise<void>) => { pending.push(fn().then(() => { n++; console.log("  PASS ", name); })); };
const MIN = 60_000;

console.log("== windows");
t("windows are aligned and half-open: the last ms is in, the boundary starts the next", () => {
  const w = 15 * MIN;
  const start = Date.UTC(2026, 10, 29, 10, 0, 0);
  assert.equal(windowStartFor(start, w).getTime(), start);
  assert.equal(windowStartFor(start + w - 1, w).getTime(), start);
  assert.equal(windowStartFor(start + w, w).getTime(), start + w);
});
t("a different window length gives a different window", () => {
  const now = Date.UTC(2026, 10, 29, 10, 40, 0);
  assert.equal(windowStartFor(now, 15 * MIN).getTime(), Date.UTC(2026, 10, 29, 10, 30, 0));
  assert.equal(windowStartFor(now, 60 * MIN).getTime(), Date.UTC(2026, 10, 29, 10, 0, 0));
});
t("retryAfterMinutes rounds up, never below 1, and ends at the window edge", () => {
  const w = 15 * MIN, start = Date.UTC(2026, 10, 29, 10, 0, 0);
  assert.equal(retryAfterMinutes(start, w), 15);
  assert.equal(retryAfterMinutes(start + 14 * MIN + 30_000, w), 1);
  assert.equal(retryAfterMinutes(start + w - 1, w), 1);
  assert.equal(retryAfterMinutes(start + 5 * MIN, w), 10);
});

console.log("== limit");
t("the max-th attempt passes, the next is over", () => {
  assert.equal(isOverLimit(10, 10), false);
  assert.equal(isOverLimit(11, 10), true);
  assert.equal(isOverLimit(1, 10), false);
});
t("policy: sign-in buckets, sign-up bucket", () => {
  const p = (r: { max: number; windowMs: number }) => [r.max, r.windowMs];
  assert.deepEqual(p(RATE_LIMITS.signinEmailOnly), [10, 15 * MIN]);
  assert.deepEqual(p(RATE_LIMITS.signinEmailIp), [10, 15 * MIN]);
  assert.deepEqual(p(RATE_LIMITS.signinEmailHour), [100, 60 * MIN]);
  assert.deepEqual(p(RATE_LIMITS.signinIp), [50, 15 * MIN]);
  assert.deepEqual(p(RATE_LIMITS.signupIp), [5, 60 * MIN]);
  assert.deepEqual(p(RATE_LIMITS.reauthUser), [5, 15 * MIN]);
  const scopes = Object.values(RATE_LIMITS).map((r) => r.scope);
  assert.equal(new Set(scopes).size, scopes.length, "scopes must not share keys");
});

console.log("== keys");
const K = deriveLimitKey("s3cret");
t("derived key is not the secret, is stable and differs per secret", () => {
  assert.notEqual(K, "s3cret");
  assert.equal(K, deriveLimitKey("s3cret"));
  assert.notEqual(K, deriveLimitKey("other"));
  assert.match(K, /^[0-9a-f]{64}$/);
});
t("stable, case/space-insensitive, and never contains the raw value", () => {
  const a = limitKey("signin:email", "Ayse@Example.com", K);
  assert.equal(a, limitKey("signin:email", "  ayse@example.com ", K));
  assert.ok(a.startsWith("signin:email:"));
  assert.ok(!a.toLowerCase().includes("ayse") && !a.includes("example"));
  assert.match(a, /^signin:email:[0-9a-f]{64}$/);
});
t("different values, scopes and secrets give different keys", () => {
  assert.notEqual(limitKey("signin:email", "a@x.com", K), limitKey("signin:email", "b@x.com", K));
  assert.notEqual(limitKey("signin:email", "a@x.com", K), limitKey("signin:ip", "a@x.com", K));
  assert.notEqual(limitKey("signin:ip", "1.2.3.4", K), limitKey("signin:ip", "1.2.3.4", deriveLimitKey("k2")));
});
t("an IP is not stored raw either", () => {
  assert.ok(!limitKey("signin:ip", "203.0.113.7", K).includes("203.0.113.7"));
});

console.log("== TRUST_PROXY");
t("explicit header names parse; hops default to 1", () => {
  assert.deepEqual(parseProxyMode("x-real-ip"), { kind: "x-real-ip" });
  assert.deepEqual(parseProxyMode(" X-Real-IP "), { kind: "x-real-ip" });
  assert.deepEqual(parseProxyMode("x-forwarded-for"), { kind: "x-forwarded-for", hops: 1 });
  assert.deepEqual(parseProxyMode("x-forwarded-for:2"), { kind: "x-forwarded-for", hops: 2 });
});
t("unset or empty is none; '1', 'true', hops 0 or junk are invalid (no IP, warn)", () => {
  assert.deepEqual(parseProxyMode(undefined), { kind: "none" });
  assert.deepEqual(parseProxyMode(""), { kind: "none" });
  for (const v of ["1", "true", "x-forwarded-for:0", "x-forwarded-for:abc", "x-forwarded-for:100", "cf-connecting-ip"]) {
    assert.deepEqual(parseProxyMode(v), { kind: "invalid" }, v);
  }
});

console.log("== client IP");
const hdr = (o: Record<string, string>) => (name: string) => o[name] ?? null;
const REAL = parseProxyMode("x-real-ip"), XFF = parseProxyMode("x-forwarded-for"), XFF2 = parseProxyMode("x-forwarded-for:2");
t("no trusted header (none or invalid): forwarding headers are ignored", () => {
  const h = hdr({ "x-forwarded-for": "6.6.6.6", "x-real-ip": "6.6.6.6" });
  assert.equal(clientIpFromHeaders(h, parseProxyMode(undefined)), null);
  assert.equal(clientIpFromHeaders(h, parseProxyMode("1")), null);
});
t("x-forwarded-for mode ignores a forged x-real-ip (cannot pick or disable the key)", () => {
  const forged = hdr({ "x-real-ip": "9.9.9.9", "x-forwarded-for": "6.6.6.6, 198.51.100.4" });
  assert.equal(clientIpFromHeaders(forged, XFF), "198.51.100.4");
  assert.equal(clientIpFromHeaders(hdr({ "x-real-ip": "garbage", "x-forwarded-for": "198.51.100.4" }), XFF), "198.51.100.4");
});
t("x-real-ip mode ignores a forged x-forwarded-for", () => {
  assert.equal(clientIpFromHeaders(hdr({ "x-real-ip": "203.0.113.7", "x-forwarded-for": "6.6.6.6" }), REAL), "203.0.113.7");
});
t("x-forwarded-for takes the entry <hops> from the right, not the forgeable left", () => {
  const h = hdr({ "x-forwarded-for": "6.6.6.6, 203.0.113.9, 10.0.0.5" });
  assert.equal(clientIpFromHeaders(h, XFF), "10.0.0.5");
  assert.equal(clientIpFromHeaders(h, XFF2), "203.0.113.9");
  assert.equal(clientIpFromHeaders(hdr({ "x-forwarded-for": "203.0.113.9" }), XFF2), null); // fewer entries than hops
});
t("missing or garbage in the trusted header gives null", () => {
  assert.equal(clientIpFromHeaders(hdr({}), REAL), null);
  assert.equal(clientIpFromHeaders(hdr({ "x-real-ip": "not an ip; drop table" }), REAL), null);
  assert.equal(clientIpFromHeaders(hdr({ "x-real-ip": "999.1.1.1" }), REAL), null);
  assert.equal(clientIpFromHeaders(hdr({ "x-real-ip": "1".repeat(60) }), REAL), null);
});

console.log("== IP normalisation");
t("IPv4 stays as is", () => { assert.equal(normalizeClientIp("203.0.113.7"), "203.0.113.7"); });
t("IPv4-mapped IPv6 becomes the IPv4", () => {
  assert.equal(normalizeClientIp("::ffff:203.0.113.7"), "203.0.113.7");
  assert.equal(normalizeClientIp("::ffff:cb00:7107"), "203.0.113.7");
});
t("IPv6 keys on the /64: same prefix collapses, different prefix differs, '::' expands", () => {
  const a = normalizeClientIp("2001:db8:1:2:aaaa:bbbb:cccc:dddd");
  assert.equal(a, normalizeClientIp("2001:0db8:0001:0002::1"));
  assert.equal(a, normalizeClientIp("2001:DB8:1:2:ffff:ffff:ffff:ffff"));
  assert.notEqual(a, normalizeClientIp("2001:db8:1:3::1"));
  assert.equal(normalizeClientIp("2001:db8::1"), "2001:db8:0:0::/64");
  assert.equal(normalizeClientIp("::1"), "0:0:0:0::/64");
});
t("bad IPv6 is null", () => {
  for (const v of ["1:2:3", "1::2::3", "gggg::1", "1:2:3:4:5:6:7:8:9", ":::", "2001:db8::1%eth0", ""]) {
    assert.equal(normalizeClientIp(v), null, v);
  }
});

console.log("== IP with port / brackets");
t("a port or brackets are stripped, not treated as 'no IP'", () => {
  assert.equal(normalizeClientIp("203.0.113.7:51234"), "203.0.113.7");
  assert.equal(normalizeClientIp("[2001:db8:1:2::9]:443"), normalizeClientIp("2001:db8:1:2::1"));
  assert.equal(normalizeClientIp("[2001:db8:1:2::9]"), normalizeClientIp("2001:db8:1:2::1"));
  assert.equal(normalizeClientIp("[::ffff:203.0.113.7]:80"), "203.0.113.7");
  assert.equal(clientIpFromHeaders(hdr({ "x-forwarded-for": "6.6.6.6, 198.51.100.4:4711" }), XFF), "198.51.100.4");
  assert.equal(clientIpFromHeaders(hdr({ "x-real-ip": "[2001:db8::1]:8080" }), REAL), "2001:db8:0:0::/64");
});
t("bad ports and brackets are still rejected", () => {
  for (const v of ["203.0.113.7:", "203.0.113.7:99999x", "[203.0.113.7", "[gggg::1]:1", "[]", "1.2.3:80", "[1.2.3.4]:80:90"]) {
    assert.equal(normalizeClientIp(v), null, v);
  }
});

console.log("== gate order (in-memory counter, same runGates as production)");
// Same counting as the database: one counter per (scope, value, window), a
// refused request increments only the gates it reached.
function simulator() {
  const counts = new Map<string, number>();
  const key = (g: Gate, now: number) => `${g.rule.scope}|${g.value}|${windowStartFor(now, g.rule.windowMs).getTime()}`;
  const peekCount = (g: Gate, now: number) => counts.get(key(g, now)) ?? 0;
  const attempt = (email: string, ip: string | null, now: number) =>
    runGates(signInGates(email, ip), (g) => { const k = key(g, now); const c = (counts.get(k) ?? 0) + 1; counts.set(k, c); return c; }, now);
  return { attempt, peekCount };
}
const HOUR = Date.UTC(2026, 10, 29, 10, 0, 0);
const emailHour = (sim: ReturnType<typeof simulator>, now: number) =>
  sim.peekCount({ rule: RATE_LIMITS.signinEmailHour, value: "owner@example.com" }, now);
t("signInGates order: IP, then (email, IP), then email; without an IP only the email bucket", () => {
  assert.deepEqual(signInGates("a@x.com", "1.2.3.4").map((g) => g.rule.scope), ["signin:ip", "signin:email-ip", "signin:email-hour"]);
  assert.deepEqual(signInGates("a@x.com", null).map((g) => g.rule.scope), ["signin:email"]);
});
ta("101+ attempts an hour from ONE ip add at most 40 to the email-hour bucket", async () => {
  const sim = simulator();
  let refused = 0;
  for (let w = 0; w < 4; w++) for (let i = 0; i < 50; i++) { // 50 per 15-min window: under the IP gate
    if ((await sim.attempt("owner@example.com", "203.0.113.1", HOUR + w * 15 * MIN + i * 1000)).limited) refused++;
  }
  assert.equal(emailHour(sim, HOUR), 40);
  assert.equal(refused, 160);
});
ta("the owner on another IP is NOT locked out by one attacking IP", async () => {
  const sim = simulator();
  for (let w = 0; w < 4; w++) for (let i = 0; i < 50; i++) await sim.attempt("owner@example.com", "203.0.113.1", HOUR + w * 15 * MIN + i * 1000);
  assert.equal((await sim.attempt("owner@example.com", "198.51.100.77", HOUR + 59 * MIN)).limited, false);
});
ta("it takes 3 or more IPs to push the email bucket over 100", async () => {
  const sim = simulator();
  const flood = async (ip: string) => { for (let w = 0; w < 4; w++) for (let i = 0; i < 50; i++) await sim.attempt("owner@example.com", ip, HOUR + w * 15 * MIN + i * 1000); };
  await flood("203.0.113.1"); await flood("203.0.113.2");
  assert.equal(emailHour(sim, HOUR), 80);
  assert.equal((await sim.attempt("owner@example.com", "198.51.100.77", HOUR + 59 * MIN)).limited, false);
  await flood("203.0.113.3");
  assert.ok(emailHour(sim, HOUR) > 100);
  assert.equal((await sim.attempt("owner@example.com", "198.51.100.77", HOUR + 59 * MIN + 30_000)).limited, true);
});
ta("a request refused by the IP gate touches no email bucket", async () => {
  const sim = simulator();
  for (let i = 0; i < 50; i++) await sim.attempt(`user${i}@example.com`, "203.0.113.1", HOUR + i * 1000);
  assert.equal((await sim.attempt("victim@example.com", "203.0.113.1", HOUR + 60_000)).limited, true);
  assert.equal(sim.peekCount({ rule: RATE_LIMITS.signinEmailIp, value: "victim@example.com|203.0.113.1" }, HOUR + 60_000), 0);
  assert.equal(sim.peekCount({ rule: RATE_LIMITS.signinEmailHour, value: "victim@example.com" }, HOUR + 60_000), 0);
});
ta("no IP: the 10th attempt passes and the 11th is refused with the minutes left", async () => {
  const sim = simulator();
  const rs = await Promise.all(Array.from({ length: 11 }, (_, i) => sim.attempt("a@x.com", null, HOUR + i * 1000)));
  assert.deepEqual(rs.slice(0, 10).map((r) => r.limited), Array(10).fill(false));
  assert.deepEqual(rs[10], { limited: true, retryAfterMin: 15 });
});


Promise.all(pending).then(() => console.log(`\n${n} passed`), (e) => { console.error(e); process.exit(1); });
