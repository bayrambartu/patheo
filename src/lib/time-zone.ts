/**
 * The viewer's calendar day. CONTRACT (orchestrator, v1 polish P-T).
 *
 * "Today" must be the user's day, not the server's UTC day: at 02:45 in
 * Istanbul it is still yesterday in UTC, and a Monday application then fell
 * outside the weekly chart. The browser reports its IANA time zone in a cookie
 * (set by a small client component in the app layout); the server reads it with
 * `getUserTimeZone()` / `getUserToday()` from `time-zone-server.ts`.
 *
 * Pure: no cookies, no React. Safe to import anywhere.
 */

export const TIME_ZONE_COOKIE = "tz";

/** Used when the cookie is missing or invalid (first visit, or a forged value). */
export const FALLBACK_TIME_ZONE = "UTC";

/**
 * A valid IANA time zone name ("Europe/Istanbul"), or FALLBACK_TIME_ZONE.
 * Anything Intl rejects, or anything suspiciously long, falls back.
 */
export function normalizeTimeZone(value: string | null | undefined): string {
  const tz = (value ?? "").trim();
  if (!tz || tz.length > 64) return FALLBACK_TIME_ZONE;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return FALLBACK_TIME_ZONE;
  }
}

/**
 * The calendar day ("YYYY-MM-DD") of `date` in `timeZone` (already normalised).
 * Use it for a stored timestamp ("Analysed <day>", created-at days).
 *
 * Built from formatToParts with the en-US locale, so it does not depend on the
 * output format of another locale (sv-SE needs full ICU).
 */
export function dayIn(timeZone: string, date: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year").padStart(4, "0")}-${get("month")}-${get("day")}`;
}

/** The calendar day ("YYYY-MM-DD") at `now` in `timeZone` (already normalised). */
export function todayIn(timeZone: string, now: Date = new Date()): string {
  return dayIn(timeZone, now);
}
