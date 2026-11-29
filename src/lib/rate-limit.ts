/**
 * Sign-in / sign-up attempt limits: the pure part (policy, window math, key
 * hashing, client IP). No database or server-only imports, so it is
 * unit-testable. The counters live in rate-limit-server.ts.
 *
 * Fixed windows: a burst straddling a window edge can get up to 2x the limit.
 * That is fine for brute-force and spam protection and keeps the counter a
 * single atomic upsert.
 *
 * Sign-in policy and its lockout trade-off. Attempts are counted whether right
 * or wrong, so anyone who knows an email could burn its bucket and lock the
 * owner out. With a trusted client IP the buckets are checked IN THIS ORDER and
 * checking stops at the first one that is over, so a refused request adds
 * nothing to the later buckets:
 *   1. IP            50 / 15 min
 *   2. (email, IP)   10 / 15 min
 *   3. email        100 / 1 h
 * The email bucket is therefore only reached by requests that passed 1 and 2:
 * one IP adds at most 10 per 15 minutes (40 an hour) to it, so locking the owner
 * out needs 3 or more IPs, and the owner on their own IP is untouched until then.
 * Without a trusted IP (TRUST_PROXY unset) only email 10 / 15 min exists, and the
 * lockout is possible. Not in v1: a daily per-email cap (with an IP, at most
 * about 2,400 checks a day per account from 3+ IPs; without, 960) and a global
 * budget (without a trusted IP, sign-up spam is not limited).
 */
import { createHmac } from "node:crypto";

export type RateLimitRule = {
  /** Key prefix, e.g. "signin:email". */
  scope: string;
  max: number;
  windowMs: number;
};

const MINUTE = 60_000;

export const RATE_LIMITS = {
  /** Without a trusted IP: every credential sign-in attempt for one email. */
  signinEmailOnly: { scope: "signin:email", max: 10, windowMs: 15 * MINUTE },
  /** With an IP: attempts for one email from one IP. */
  signinEmailIp: { scope: "signin:email-ip", max: 10, windowMs: 15 * MINUTE },
  /** With an IP: attempts for one email from anywhere (caps a distributed attack). */
  signinEmailHour: { scope: "signin:email-hour", max: 100, windowMs: 60 * MINUTE },
  /** With an IP: every attempt from one client IP. */
  signinIp: { scope: "signin:ip", max: 50, windowMs: 15 * MINUTE },
  /** Re-entering the current password (change/delete), per signed-in user, no IP. */
  reauthUser: { scope: "reauth:user", max: 5, windowMs: 15 * MINUTE },
  /** Sign-ups from one client IP (only with a trusted IP). */
  signupIp: { scope: "signup:ip", max: 5, windowMs: 60 * MINUTE },
} as const satisfies Record<string, RateLimitRule>;

/** Rows older than this are deleted opportunistically. */
export const RETENTION_MS = 24 * 60 * MINUTE;

/** Start of the fixed window containing `now` (UTC, aligned to the epoch). */
export function windowStartFor(now: number, windowMs: number): Date {
  return new Date(Math.floor(now / windowMs) * windowMs);
}

/** Past the limit? `count` already includes the current attempt. */
export function isOverLimit(count: number, max: number): boolean {
  return count > max;
}

/** Whole minutes (at least 1) until the window containing `now` ends. */
export function retryAfterMinutes(now: number, windowMs: number): number {
  const end = windowStartFor(now, windowMs).getTime() + windowMs;
  return Math.max(1, Math.ceil((end - now) / MINUTE));
}

export type Gate = { rule: RateLimitRule; value: string };

/** The sign-in buckets in checking order (see the policy above). */
export function signInGates(email: string, ip: string | null): Gate[] {
  if (!ip) return [{ rule: RATE_LIMITS.signinEmailOnly, value: email }];
  return [
    { rule: RATE_LIMITS.signinIp, value: ip },
    { rule: RATE_LIMITS.signinEmailIp, value: `${email}|${ip}` },
    { rule: RATE_LIMITS.signinEmailHour, value: email },
  ];
}

/**
 * Walks the gates in order with `count` (which counts or just reads one bucket
 * and returns its count including this attempt) and stops at the first one that
 * is over. Later gates are never touched for a refused request.
 */
export async function runGates(
  gates: Gate[],
  count: (gate: Gate) => Promise<number> | number,
  now: number,
): Promise<{ limited: boolean; retryAfterMin: number }> {
  for (const gate of gates) {
    if (isOverLimit(await count(gate), gate.rule.max)) {
      return { limited: true, retryAfterMin: retryAfterMinutes(now, gate.rule.windowMs) };
    }
  }
  return { limited: false, retryAfterMin: 0 };
}

/**
 * Storage key: scope + HMAC-SHA256 of the value, so no raw email or IP is ever
 * stored and the hash cannot be reversed by a dictionary of emails without the
 * secret. Emails are normalised (trim, lowercase) so case does not dodge it.
 * `key` comes from deriveLimitKey().
 */
export function limitKey(scope: string, value: string, key: string): string {
  const digest = createHmac("sha256", key).update(value.trim().toLowerCase()).digest("hex");
  return `${scope}:${digest}`;
}

/** A key of its own for this feature, derived from the app secret (never the secret itself). */
export function deriveLimitKey(secret: string): string {
  return createHmac("sha256", secret).update("patheo:rate-limit").digest("hex");
}

/* -------------------------------------------------------------------------- */
/*  Client IP                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Which header to trust for the client IP, from the TRUST_PROXY setting:
 *   x-real-ip               our proxy sets it (overwriting any client value)
 *   x-forwarded-for         one trusted proxy appends the client: last entry
 *   x-forwarded-for:<hops>  <hops> trusted proxies append: that entry from the right
 * Anything else, including "1", is "invalid": no IP, and the caller warns once.
 * Exactly one header is read, so a client cannot steer the key with another one.
 */
export type ProxyMode =
  | { kind: "none" }
  | { kind: "invalid" }
  | { kind: "x-real-ip" }
  | { kind: "x-forwarded-for"; hops: number };

export function parseProxyMode(value: string | undefined): ProxyMode {
  const v = (value ?? "").trim().toLowerCase();
  if (v === "") return { kind: "none" };
  if (v === "x-real-ip") return { kind: "x-real-ip" };
  if (v === "x-forwarded-for") return { kind: "x-forwarded-for", hops: 1 };
  const m = /^x-forwarded-for:(\d{1,2})$/.exec(v);
  if (m && Number(m[1]) >= 1) return { kind: "x-forwarded-for", hops: Number(m[1]) };
  return { kind: "invalid" };
}

function parseIpv4(text: string): number[] | null {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  return nums.every((x) => x >= 0 && x <= 255) ? nums : null;
}

/** IPv6 text to its 8 16-bit groups, or null. Handles "::" and a dotted IPv4 tail. */
function parseIpv6(text: string): number[] | null {
  let t = text;
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(t);
  if (dotted) {
    const v4 = parseIpv4(dotted[1]);
    if (!v4) return null;
    t = t.slice(0, -dotted[1].length) + ((v4[0] << 8) | v4[1]).toString(16) + ":" + ((v4[2] << 8) | v4[3]).toString(16);
  }
  const halves = t.split("::");
  if (halves.length > 2) return null;
  const toGroups = (h: string) => (h === "" ? [] : h.split(":"));
  const head = toGroups(halves[0]);
  const tail = halves.length === 2 ? toGroups(halves[1]) : [];
  if (halves.length === 1 && head.length !== 8) return null;
  const missing = 8 - head.length - tail.length;
  if (missing < (halves.length === 2 ? 1 : 0)) return null;
  const all = [...head, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...tail];
  if (all.length !== 8) return null;
  const nums = all.map((g) => (/^[0-9a-fA-F]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return nums.every((x) => !Number.isNaN(x)) ? nums : null;
}

/**
 * The value an IP is limited by: IPv4 as is; IPv4-mapped IPv6 (::ffff:a.b.c.d)
 * as that IPv4; any other IPv6 as its /64 prefix (one subscriber owns a whole
 * /64, so single addresses would let them dodge the limit). null if not an IP.
 */
export function normalizeClientIp(raw: string): string | null {
  let text = raw.trim();
  if (!text || text.length > 55) return null;
  // "[v6]" and "[v6]:port" (RFC 7239 style), "a.b.c.d:port" (some proxies).
  const bracket = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(text);
  if (bracket) text = bracket[1];
  else {
    const v4port = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/.exec(text);
    if (v4port) text = v4port[1];
  }
  if (text.length > 45) return null;
  if (!text.includes(":")) {
    const v4 = parseIpv4(text);
    return v4 ? v4.join(".") : null;
  }
  const g = parseIpv6(text);
  if (!g) return null;
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return [g[6] >> 8, g[6] & 255, g[7] >> 8, g[7] & 255].join(".");
  }
  return g.slice(0, 4).map((x) => x.toString(16)).join(":") + "::/64";
}

/**
 * The client IP, or null when there is no reliable one (no trusted header, a
 * header that is absent or not an IP). Only the configured header is read.
 */
export function clientIpFromHeaders(
  get: (name: string) => string | null | undefined,
  mode: ProxyMode,
): string | null {
  if (mode.kind === "x-real-ip") return normalizeClientIp(get("x-real-ip") ?? "");
  if (mode.kind === "x-forwarded-for") {
    const entries = (get("x-forwarded-for") ?? "").split(",").map((e) => e.trim());
    const entry = entries.length >= mode.hops ? entries[entries.length - mode.hops] : "";
    return normalizeClientIp(entry);
  }
  return null;
}

/** The raw value of the configured header, for "configured but unusable" warnings. */
export function configuredHeaderValue(
  get: (name: string) => string | null | undefined,
  mode: ProxyMode,
): string | null {
  if (mode.kind === "x-real-ip") return get("x-real-ip") ?? null;
  if (mode.kind === "x-forwarded-for") return get("x-forwarded-for") ?? null;
  return null;
}
