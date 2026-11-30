import assert from "node:assert/strict";
import {
  computeMetrics, weeklyApplications, mondayOf, niceAxisMax, matchesFilter, isValidDay,
  parseApplicationDetails, parseStatusChange, parseNote, formatDay, type MetricApplication, type MetricEvent,
} from "../../src/lib/tracker";

let n = 0;
const t = (name: string, fn: () => void) => { fn(); n++; console.log("  PASS ", name); };
const A = (id: string, status: MetricApplication["status"], appliedAt: string | null = "2026-11-10"): MetricApplication => ({ id, status, appliedAt });
const E = (applicationId: string, toStatus: MetricEvent["toStatus"]): MetricEvent => ({ applicationId, toStatus });

console.log("== metrics");
t("empty input gives zeros and null percentages", () => {
  const m = computeMetrics([], []);
  assert.equal(m.applications, 0); assert.equal(m.responseRate.pct, null); assert.equal(m.offerRate.pct, null);
});
t("saved apps are not applications", () => {
  assert.equal(computeMetrics([A("1", "saved", null), A("2", "applied")], []).applications, 1);
});
t("withdrawn before ever applying is excluded, withdrawn after applying is kept", () => {
  assert.equal(computeMetrics([A("1", "withdrawn", null), A("2", "withdrawn", "2026-11-01")], []).applications, 1);
});
t("rejected after an interview still counts as screened AND interviewed", () => {
  const m = computeMetrics([A("1", "rejected")], [E("1", "applied"), E("1", "screening"), E("1", "interview"), E("1", "rejected")]);
  assert.equal(m.responseRate.num, 1); assert.equal(m.interviewRate.num, 1); assert.equal(m.offerRate.den, 1); assert.equal(m.offerRate.num, 0);
});
t("rejected straight after applying counts for none of the rates", () => {
  const m = computeMetrics([A("1", "rejected")], [E("1", "applied"), E("1", "rejected")]);
  assert.equal(m.responseRate.num, 0); assert.equal(m.interviewRate.num, 0);
});
t("an app created directly at 'offer' (no history) counts as screened and interviewed", () => {
  const m = computeMetrics([A("1", "offer")], []);
  assert.deepEqual([m.responseRate.num, m.interviewRate.num, m.offerRate.num, m.offerRate.den], [1, 1, 1, 1]);
});
t("pipeline buckets always sum to applications (the mockup's bug)", () => {
  const apps = [A("1","applied"),A("2","screening"),A("3","interview"),A("4","offer"),A("5","rejected"),A("6","no_response"),A("7","withdrawn","2026-11-02"),A("8","saved",null),A("9","withdrawn",null)];
  const m = computeMetrics(apps, []);
  const sum = Object.values(m.pipeline).reduce((a, b) => a + b, 0);
  assert.equal(m.applications, 7); assert.equal(sum, m.applications);
  assert.equal(m.inPlay, 4); assert.equal(m.pipeline.closed, 2);
});
t("the mockup's numbers: 26 logged, 4 saved -> 22 applications, rates use 22", () => {
  const apps: MetricApplication[] = [];
  const events: MetricEvent[] = [];
  for (let i = 0; i < 4; i++) apps.push(A(`s${i}`, "saved", null));
  const mk = (id: string, status: MetricApplication["status"], path: MetricEvent["toStatus"][]) => { apps.push(A(id, status)); path.forEach((p) => events.push(E(id, p))); };
  for (let i = 0; i < 7; i++) mk(`a${i}`, "applied", ["applied"]);
  for (let i = 0; i < 4; i++) mk(`c${i}`, "screening", ["applied", "screening"]);
  for (let i = 0; i < 3; i++) mk(`i${i}`, "interview", ["applied", "screening", "interview"]);
  mk("o1", "offer", ["applied", "screening", "interview", "offer"]);
  for (let i = 0; i < 6; i++) mk(`r${i}`, "rejected", ["applied", "rejected"]);
  mk("x1", "no_response", ["applied"]);
  const m = computeMetrics(apps, events);
  assert.equal(apps.length, 26); assert.equal(m.applications, 22);
  assert.equal(Object.values(m.pipeline).reduce((a, b) => a + b, 0), 22);
  assert.equal(m.responseRate.den, 22);
});

console.log("== weeks");
t("mondayOf", () => {
  assert.equal(mondayOf("2026-11-29"), "2026-11-23"); // Sunday -> previous Monday
  assert.equal(mondayOf("2026-11-23"), "2026-11-23");
  assert.equal(mondayOf("2026-11-24"), "2026-11-23");
  assert.equal(mondayOf("2026-01-01"), "2025-12-29"); // across a year boundary
});
t("8 buckets, oldest first, current week last, counts by applied date", () => {
  const w = weeklyApplications([A("1","applied","2026-11-29"),A("2","applied","2026-11-23"),A("3","applied","2026-11-20"),A("4","saved","2026-11-24"),A("5","applied","2026-01-01"),A("6","applied",null)], "2026-11-29");
  assert.equal(w.length, 8); assert.equal(w[7].start, "2026-11-23"); assert.equal(w[0].start, "2026-10-05");
  assert.equal(w[7].count, 2); assert.equal(w[6].count, 1); // 11-20 is in the week of 11-16
  assert.equal(w.reduce((a, b) => a + b.count, 0), 3); // saved, too-old and undated are left out
});
t("the week follows the user's day: Mon Nov 30 counts in the last bucket when today is Nov 30", () => {
  const apps = [A("1", "applied", "2026-11-30")];
  const mine = weeklyApplications(apps, "2026-11-30");
  assert.equal(mine[7].start, "2026-11-30"); assert.equal(mine[7].count, 1);
  const utc = weeklyApplications(apps, "2026-11-29"); // the old UTC-day behaviour at 23:45 UTC
  assert.equal(utc[7].start, "2026-11-23"); assert.equal(utc.reduce((a, b) => a + b.count, 0), 0);
});
t("niceAxisMax gives integer midpoints", () => {
  for (const m of [0, 1, 4, 5, 7, 9, 13, 37, 90, 250, 2500]) { const v = niceAxisMax(m); assert.ok(v >= m); assert.equal(v % 2, 0); }
  assert.equal(niceAxisMax(0), 4); assert.equal(niceAxisMax(5), 6);
});

console.log("== filters & dates");
t("filters", () => {
  assert.ok(matchesFilter({ status: "interview", favorite: false }, "active"));
  assert.ok(!matchesFilter({ status: "saved", favorite: false }, "active"));
  assert.ok(matchesFilter({ status: "withdrawn", favorite: false }, "closed"));
  assert.ok(matchesFilter({ status: "saved", favorite: true }, "favorites"));
});
t("isValidDay rejects impossible dates", () => {
  assert.ok(isValidDay("2024-02-29")); assert.ok(!isValidDay("2025-02-29")); assert.ok(!isValidDay("2026-13-01")); assert.ok(!isValidDay("2026-1-1")); assert.ok(!isValidDay("tomorrow"));
});
t("formatDay hides the year only for the current year", () => {
  const now = new Date("2026-11-29T00:00:00Z");
  assert.equal(formatDay("2026-11-19", now), "Nov 19"); assert.equal(formatDay("2025-03-02", now), "Mar 2, 2025"); assert.equal(formatDay(null, now), "—");
});

console.log("== form parsing");
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };
t("application: valid and normalised", () => {
  const r = parseApplicationDetails(fd({ company: " Acme ", role: "Engineer", jobUrl: "https://acme.com/j/1", source: "", appliedAt: "2026-11-01", postingText: "  text " }));
  assert.ok(r.ok); if (r.ok) { assert.equal(r.data.company, "Acme"); assert.equal(r.data.source, "Other"); assert.equal(r.data.postingText, "text"); }
});
t("application: rejects missing company, bad url, bad date, huge posting", () => {
  assert.ok(!parseApplicationDetails(fd({ company: "", role: "x" })).ok);
  assert.ok(!parseApplicationDetails(fd({ company: "a", role: "x", jobUrl: "javascript:alert(1)" })).ok);
  assert.ok(!parseApplicationDetails(fd({ company: "a", role: "x", appliedAt: "2026-02-30" })).ok);
  assert.ok(!parseApplicationDetails(fd({ company: "a", role: "x", postingText: "a".repeat(20_001) })).ok);
});
t("status change and note parsing", () => {
  assert.ok(parseStatusChange(fd({ status: "interview", date: "", note: "" })).ok);
  assert.ok(!parseStatusChange(fd({ status: "hired" })).ok);
  assert.ok(!parseStatusChange(fd({ status: "offer", date: "nope" })).ok);
  assert.ok(parseNote(fd({ type: "feedback", note: "Too junior", date: "" })).ok);
  assert.ok(!parseNote(fd({ type: "status_change", note: "x" })).ok);
  assert.ok(!parseNote(fd({ type: "note", note: "   " })).ok);
});
console.log(`\nALL ${n} CHECKS PASSED`);
