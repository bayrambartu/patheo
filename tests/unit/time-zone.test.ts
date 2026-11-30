import assert from "node:assert/strict";
import { FALLBACK_TIME_ZONE, TIME_ZONE_COOKIE, dayIn, normalizeTimeZone, todayIn } from "../../src/lib/time-zone";

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log("  PASS ", name); };

console.log("== normalizeTimeZone");
t("cookie name and fallback", () => {
  assert.equal(TIME_ZONE_COOKIE, "tz");
  assert.equal(FALLBACK_TIME_ZONE, "UTC");
});
t("a valid IANA name is kept", () => {
  assert.equal(normalizeTimeZone("Europe/Istanbul"), "Europe/Istanbul");
  assert.equal(normalizeTimeZone("America/Los_Angeles"), "America/Los_Angeles");
  assert.equal(normalizeTimeZone(" Europe/Istanbul "), "Europe/Istanbul");
});
t("missing, unknown, hostile or oversized values fall back to UTC", () => {
  for (const v of ["", "   ", undefined, null, "Not/AZone", "UTC; drop table", "x".repeat(200), "Europe/Istanbul".padEnd(200, "x")]) {
    assert.equal(normalizeTimeZone(v), "UTC", String(v));
  }
});

console.log("== todayIn");
t("Istanbul is already Monday when UTC is still Sunday", () => {
  const now = new Date("2026-11-29T23:45:00Z");
  assert.equal(todayIn("Europe/Istanbul", now), "2026-11-30");
  assert.equal(todayIn("UTC", now), "2026-11-29");
});
t("west of UTC is still the previous day", () => {
  assert.equal(todayIn("America/Los_Angeles", new Date("2026-11-30T05:00:00Z")), "2026-11-29");
});
t("defaults to the current time and returns YYYY-MM-DD", () => {
  assert.match(todayIn("UTC"), /^\d{4}-\d{2}-\d{2}$/);
});

console.log("== dayIn");
t("the day of a stored timestamp in the user's zone", () => {
  const at = new Date("2026-11-29T23:45:00Z");
  assert.equal(dayIn("Europe/Istanbul", at), "2026-11-30");
  assert.equal(dayIn("UTC", at), "2026-11-29");
  assert.equal(dayIn("America/Los_Angeles", new Date("2026-11-30T05:00:00Z")), "2026-11-29");
});
t("single-digit months and days are zero-padded; year boundary", () => {
  assert.equal(dayIn("UTC", new Date("2026-03-05T12:00:00Z")), "2026-03-05");
  assert.equal(dayIn("Europe/Istanbul", new Date("2026-12-31T22:30:00Z")), "2027-01-01");
});

console.log(`${n} passed`);
