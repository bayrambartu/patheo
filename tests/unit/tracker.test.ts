import assert from "node:assert/strict";
import {
  computeMetrics, weeklyApplications, dailyApplications, dayAxisLabels, CHART_DAYS, mondayOf, niceAxisMax, matchesFilter, isValidDay,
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
t("dailyApplications: 14 consecutive days, oldest first, today last, exact-day counts", () => {
  const d = dailyApplications([
    A("1","applied","2026-11-29"),A("2","applied","2026-11-29"),A("3","applied","2026-11-16"),
    A("4","saved","2026-11-29"),A("5","applied",null),
    A("6","applied","2026-11-15"),  // one day before the window
    A("7","applied","2026-11-30"),  // after today
    A("8","withdrawn",null),
  ], "2026-11-29");
  assert.equal(CHART_DAYS, 14); assert.equal(d.length, 14);
  assert.equal(d[13].start, "2026-11-29"); assert.equal(d[0].start, "2026-11-16");
  for (let i = 1; i < d.length; i++) assert.equal(new Date(`${d[i].start}T00:00:00Z`).getTime() - new Date(`${d[i - 1].start}T00:00:00Z`).getTime(), 86_400_000);
  assert.equal(d[13].count, 2); assert.equal(d[0].count, 1);
  assert.equal(d.reduce((a, b) => a + b.count, 0), 3); // saved, undated, too old, future left out
});
t("dailyApplications counts what weeklyApplications counts", () => {
  const apps = [A("1","applied","2026-11-29"),A("2","rejected","2026-11-25"),A("3","withdrawn","2026-11-24"),A("4","withdrawn",null),A("5","saved","2026-11-26")];
  const sum = (b: { count: number }[]) => b.reduce((a, x) => a + x.count, 0);
  assert.equal(sum(dailyApplications(apps, "2026-11-29")), sum(weeklyApplications(apps, "2026-11-29")));
  assert.equal(sum(dailyApplications(apps, "2026-11-29")), 3);
});
t("dailyApplications on an empty list is all zeros", () => {
  const d = dailyApplications([], "2026-11-29");
  assert.equal(d.length, 14); assert.ok(d.every((b) => b.count === 0));
});
t("dailyApplications crosses month, year and leap-day boundaries", () => {
  const m = dailyApplications([], "2026-03-01"); assert.equal(m[0].start, "2026-02-16"); assert.equal(m[13].start, "2026-03-01");
  const y = dailyApplications([A("1","applied","2026-12-31"),A("2","applied","2027-01-01")], "2027-01-05");
  assert.equal(y[0].start, "2026-12-23"); assert.equal(y[13].start, "2027-01-05");
  assert.equal(y.find((b) => b.start === "2026-12-31")!.count, 1); assert.equal(y.find((b) => b.start === "2027-01-01")!.count, 1);
  const l = dailyApplications([A("1","applied","2028-02-29")], "2028-03-01").map((b) => b.start);
  assert.ok(l.includes("2028-02-29")); assert.ok(!l.includes("2027-02-29")); assert.equal(l[l.indexOf("2028-02-29") + 1], "2028-03-01");
});
t("dailyApplications honours a custom number of days", () => {
  const d = dailyApplications([A("1","applied","2026-11-29"),A("2","applied","2026-11-27")], "2026-11-29", 3);
  assert.deepEqual(d, [{ start: "2026-11-27", count: 1 }, { start: "2026-11-28", count: 0 }, { start: "2026-11-29", count: 1 }]);
  assert.equal(dailyApplications([], "2026-11-29", 1).length, 1);
});
t("dayAxisLabels: Dec to Jan window, month shown on first label and where the month changes", () => {
  const starts = dailyApplications([], "2027-01-05").map((b) => b.start);
  assert.deepEqual(dayAxisLabels(starts), [null, "Dec 24", null, "26", null, "28", null, "30", null, "Jan 1", null, "3", null, "5"]);
});
t("dayAxisLabels: mid-window month change", () => {
  const starts = dailyApplications([], "2026-12-03").map((b) => b.start);
  assert.deepEqual(dayAxisLabels(starts), [null, "Nov 21", null, "23", null, "25", null, "27", null, "29", null, "Dec 1", null, "3"]);
});
t("dayAxisLabels: window ending on the 1st labels it with its month", () => {
  const l = dayAxisLabels(dailyApplications([], "2026-03-01").map((b) => b.start));
  assert.equal(l[13], "Mar 1"); assert.equal(l[1], "Feb 17"); assert.equal(l[11], "27");
});
t("dayAxisLabels: odd length, length 1, empty, same month across years", () => {
  assert.deepEqual(dayAxisLabels(["2026-11-01", "2026-11-02", "2026-11-03"]), ["Nov 1", null, "3"]);
  assert.deepEqual(dayAxisLabels(["2026-11-05"]), ["Nov 5"]);
  assert.deepEqual(dayAxisLabels([]), []);
  assert.deepEqual(dayAxisLabels(["2025-01-01", "2025-01-02", "2026-01-03"]), ["Jan 1", null, "Jan 3"]); // year differs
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
