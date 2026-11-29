import "server-only";
import { and, eq, lt, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/db";
import { rateLimits } from "@/db/schema";
import {
  RATE_LIMITS,
  RETENTION_MS,
  clientIpFromHeaders,
  configuredHeaderValue,
  deriveLimitKey,
  limitKey,
  parseProxyMode,
  runGates,
  signInGates,
  windowStartFor,
  type Gate,
  type ProxyMode,
  type RateLimitRule,
} from "./rate-limit";

/**
 * Attempt counters in Postgres. Fail mode: OPEN. The counters share a database
 * with the user lookup, so a real outage already stops sign-in; failing open
 * only keeps a limiter-only fault (say, a missing migration) from locking every
 * user out. The error is logged.
 */

export type LimitResult = { limited: boolean; retryAfterMin: number };
const OK: LimitResult = { limited: false, retryAfterMin: 0 };

let warnedMode = false;
let warnedSecret = false;
let warnedHeader = false;

/** TRUST_PROXY, parsed; an unusable value means "no IP" and warns once. */
export function proxyMode(): ProxyMode {
  const mode = parseProxyMode(process.env.TRUST_PROXY);
  if (mode.kind === "invalid" && !warnedMode) {
    warnedMode = true;
    console.warn(
      '[rate-limit] TRUST_PROXY must be "x-real-ip", "x-forwarded-for" or "x-forwarded-for:<hops>"; ' +
        "ignoring it, so the per-IP limits are off.",
    );
  }
  return mode;
}

/** Same lookup as Auth.js; null (with a one-time log) when no secret is set. */
function limitSecret(): string | null {
  const secret =
    process.env.AUTH_SECRET ||
    process.env.NEXTAUTH_SECRET ||
    process.env.AUTH_SECRET_1 ||
    process.env.AUTH_SECRET_2 ||
    process.env.AUTH_SECRET_3 ||
    "";
  if (secret) return deriveLimitKey(secret);
  if (!warnedSecret) {
    warnedSecret = true;
    console.error("[rate-limit] no AUTH_SECRET set; attempts are not counted");
  }
  return null;
}

export function clientIp(h: { get(name: string): string | null }): string | null {
  const mode = proxyMode();
  const get = (n: string) => h.get(n);
  const ip = clientIpFromHeaders(get, mode);
  if (!ip && !warnedHeader && configuredHeaderValue(get, mode)) {
    warnedHeader = true;
    console.warn(
      `[rate-limit] TRUST_PROXY is set but the ${mode.kind} header holds no usable IP; ` +
        "per-IP limits are skipped for such requests. Check the proxy and the hop count.",
    );
  }
  return ip;
}

/** The client IP of the current server action (needs a request context). */
export async function currentClientIp(): Promise<string | null> {
  return clientIp(await headers());
}

/** Atomically count one attempt (INSERT ... ON CONFLICT DO UPDATE) and return the new count. */
async function hit(rule: RateLimitRule, value: string, now: number, secret: string): Promise<number> {
  const [row] = await db
    .insert(rateLimits)
    .values({
      key: limitKey(rule.scope, value, secret),
      windowStart: windowStartFor(now, rule.windowMs),
      count: 1,
    })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning({ count: rateLimits.count });
  return row.count;
}

/** Current count without counting. */
async function peek(rule: RateLimitRule, value: string, now: number, secret: string): Promise<number> {
  const [row] = await db
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(
      and(
        eq(rateLimits.key, limitKey(rule.scope, value, secret)),
        eq(rateLimits.windowStart, windowStartFor(now, rule.windowMs)),
      ),
    )
    .limit(1);
  return row?.count ?? 0;
}

/** About 1% of calls delete counters older than a day, so the table stays small. */
async function maybeCleanup(now: number) {
  if (Math.random() >= 0.01) return;
  await db.delete(rateLimits).where(lt(rateLimits.windowStart, new Date(now - RETENTION_MS)));
}

async function guarded<T>(fallback: T, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    console.error("[rate-limit] counter failed; allowing the request", error);
    return fallback;
  }
}

type Mode = "hit" | "peek";

/** Runs the gates in order against the database; see runGates for the stop rule. */
async function run(gates: Gate[], mode: Mode): Promise<LimitResult> {
  const secret = limitSecret();
  if (!secret) return OK;
  const now = Date.now();
  const result = await runGates(
    gates,
    (g) => (mode === "hit" ? hit(g.rule, g.value, now, secret) : peek(g.rule, g.value, now, secret)),
    now,
  );
  if (mode === "hit") await maybeCleanup(now).catch(() => {});
  return result.limited ? result : OK;
}

/**
 * Counts one credential sign-in attempt. Call it BEFORE any password hashing so
 * the expensive work is bounded. See the policy in rate-limit.ts.
 */
export function recordSignInAttempt(email: string, ip: string | null): Promise<LimitResult> {
  return guarded(OK, () => run(signInGates(email, ip), "hit"));
}

/** Read-only: is this email/IP currently over the sign-in limit? Used to word the error. */
export function signInLimitStatus(email: string, ip: string | null): Promise<LimitResult> {
  return guarded(OK, () => run(signInGates(email, ip), "peek"));
}

/** Counts one sign-up from this IP (no-op without a trusted IP). */
export function recordSignUpAttempt(ip: string | null): Promise<LimitResult> {
  if (!ip) return Promise.resolve(OK);
  return guarded(OK, () => run([{ rule: RATE_LIMITS.signupIp, value: ip }], "hit"));
}

/**
 * Counts one password re-entry (change password, delete account) by a signed-in
 * user: 5 per 15 minutes per user id, no IP. Call it before bcrypt.compare.
 */
export function recordReauthAttempt(userId: string): Promise<LimitResult> {
  return guarded(OK, () => run([{ rule: RATE_LIMITS.reauthUser, value: userId }], "hit"));
}
