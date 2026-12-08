// Real-browser end-to-end test of the Job Tracker. Run with Node 22 against :3100.
import { execSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const SHOTS = join(here, "../../test-results");
mkdirSync(SHOTS, { recursive: true });

// A dedicated database: the suites assert it is empty afterwards, so never point this at development data.
const DB = process.env.TEST_DB ?? "patheo_test";
if (!/^patheo_test/.test(DB)) throw new Error(`Refusing to run against "${DB}": the test database name must start with patheo_test`);
const sql = (q) => execSync(`psql -d ${DB} -Atc ` + JSON.stringify(q)).toString().trim();
let pass = 0, fail = 0;
const problems = [];
async function step(name, fn) {
  try { await fn(); console.log(`  PASS  ${name}`); pass++; }
  catch (e) { console.log(`  FAIL  ${name}\n        ${String(e.message).split("\n")[0].slice(0, 260)}`); fail++; }
}
const eq = (a, b, what) => { if (a !== b) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const has = (text, needle, what) => { if (!text.includes(needle)) throw new Error(`${what}: "${needle}" not found in "${text.replace(/\s+/g, " ").slice(0, 200)}"`); };
const norm = (s) => s.replace(/\s+/g, " ").trim();
const appsTable = (p = page) => p.getByRole("table", { name: "Your applications" });
const ready = () => page.getByText(/^Showing \d+ of \d+/).waitFor();

const LABEL = { saved: "Saved", applied: "Applied", screening: "Screening", interview: "Interview", offer: "Offer", rejected: "Rejected", withdrawn: "Withdrawn", no_response: "No response" };
const day = (d) => d.toISOString().slice(0, 10);
// The browser contexts below are pinned to UTC, so "today" must be the UTC date too
// (the machine's own zone differs from UTC for a few hours every night).
const todayLocal = new Date().toISOString().slice(0, 10);
const mondayOf = (s) => { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return day(d); };
const shift = (s, n) => day(new Date(new Date(s + "T00:00:00Z").getTime() + n * 86400000));
const oldDay = shift(todayLocal, -10);

const browser = await chromium.launch();
const ts = Date.now();
const emailA = `trk.a.${ts}@example.com`, emailB = `trk.b.${ts}@example.com`;
const watch = (p, tag) => {
  p.on("pageerror", (e) => problems.push(`[${tag}] pageerror: ${e.message}`));
  p.on("console", (m) => { if (m.type() === "error") problems.push(`[${tag}] console.error: ${m.text().slice(0, 200)}`); });
};
const captured = { last: null };
const capture = (p) => p.on("request", (r) => {
  if (r.method() === "POST" && r.headers()["next-action"]) captured.last = { url: r.url(), headers: r.headers(), body: r.postDataBuffer() };
});
const replay = async (ctx, req, bodyEdit = (b) => b) => {
  const h = { ...req.headers }; delete h.cookie; delete h["content-length"];
  return ctx.request.post(req.url, { headers: h, data: Buffer.from(bodyEdit(req.body.toString("latin1")), "latin1"), maxRedirects: 0 });
};

async function register(page, name, email) {
  await page.goto(`${BASE}/register`);
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/tracker");
}
async function logApp(page, { company, role = "Backend Engineer", status, date, url, source, posting }) {
  await page.getByRole("button", { name: "Log application" }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Company", { exact: true }).fill(company);
  await dlg.getByLabel("Role", { exact: true }).fill(role);
  if (status) await dlg.getByLabel("Status", { exact: true }).selectOption(status);
  if (date) await dlg.getByLabel("Date applied").fill(date);
  if (url) await dlg.getByLabel("Job link (optional)").fill(url);
  if (source) await dlg.getByLabel("Where did you find it?").fill(source);
  if (posting) await dlg.getByLabel("Job posting (optional)").fill(posting);
  await dlg.getByRole("button", { name: "Log application" }).click();
  await dlg.waitFor({ state: "hidden" });
  await appsTable(page).getByRole("link", { name: company, exact: true }).waitFor();
}
async function openApp(page, company) {
  await page.goto(`${BASE}/tracker`);
  await appsTable(page).getByRole("link", { name: company, exact: true }).click();
  await page.getByRole("heading", { level: 1, name: company }).waitFor();
}
async function setStatus(page, status, note) {
  await page.getByLabel("New status").selectOption(status);
  if (note) await page.getByLabel("Note (optional)", { exact: true }).fill(note);
  await page.getByRole("button", { name: "Update status" }).click();
  await page.locator("header").getByText(LABEL[status], { exact: true }).waitFor();
  // the form remounts on success; wait until the new status is the pre-selected one
  await page.waitForFunction((s) => document.querySelector("#status")?.value === s, status);
}
const appId = (company, email) => sql(`select a.id from application a join "user" u on u.id=a.user_id where a.company='${company}' and u.email='${email}'`);

const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light", timezoneId: "UTC" });
const page = await ctxA.newPage();
watch(page, "A"); capture(page);

console.log("== Empty state");
await step("sign up lands on an empty tracker", async () => {
  await register(page, "Ada Lovelace", emailA);
  await page.getByRole("heading", { name: "No applications yet" }).waitFor();
  eq(await page.getByText("Pipeline", { exact: true }).count(), 0, "metrics hidden when empty");
  await page.screenshot({ path: join(SHOTS, "t01-empty.png") });
});

console.log("== Logging applications");
await step("log Acme (applied) with link, source and posting text", async () => {
  await logApp(page, { company: "Acme", role: "Senior Backend Engineer", url: "https://acme.example/jobs/1", source: "LinkedIn", posting: "We need a TypeScript backend engineer." });
  const r = sql(`select status||'|'||source||'|'||job_url||'|'||applied_at::text from application where company='Acme' and user_id=(select id from "user" where email='${emailA}')`);
  eq(r, `applied|LinkedIn|https://acme.example/jobs/1|${todayLocal}`, "stored row");
  eq(sql(`select count(*) from application_event where application_id='${appId("Acme", emailA)}' and type='status_change' and from_status is null and to_status='applied'`), "1", "creation event");
});
await step("saved status hides the date field and stores no applied date", async () => {
  await page.getByRole("button", { name: "Log application" }).first().click();
  const dlg = page.getByRole("dialog");
  eq(await dlg.getByLabel("Date applied").count(), 1, "date visible for applied");
  await dlg.getByLabel("Status", { exact: true }).selectOption("saved");
  eq(await dlg.getByLabel("Date applied").count(), 0, "date hidden for saved");
  await page.keyboard.press("Escape");
  await dlg.waitFor({ state: "hidden" });
  await logApp(page, { company: "Delta", status: "saved" });
  eq(sql(`select coalesce(applied_at::text,'null') from application where company='Delta' and user_id=(select id from "user" where email='${emailA}')`), "null", "applied_at");
});
await step("validation errors keep the dialog open", async () => {
  await page.getByRole("button", { name: "Log application" }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Company", { exact: true }).fill("Bad");
  await dlg.getByLabel("Role", { exact: true }).fill("Dev");
  const link = dlg.getByLabel("Job link (optional)");
  await link.evaluate((el) => { el.type = "text"; });
  await link.fill("javascript:alert(1)");
  await dlg.getByRole("button", { name: "Log application" }).click();
  await dlg.getByRole("alert").filter({ hasText: "http" }).waitFor();
  await page.keyboard.press("Escape");
  await dlg.waitFor({ state: "hidden" });
  eq(sql(`select count(*) from application where company='Bad'`), "0", "rows");
});
for (const [company, status] of [["Beta", "screening"], ["Gamma", "applied"], ["Echo", "applied"], ["Foxtrot", "applied"]]) {
  await step(`log ${company} as ${status}`, async () => { await logApp(page, { company, status }); });
}
await step("log Old (no response) applied 10 days ago", async () => {
  await logApp(page, { company: "Old", status: "no_response", date: oldDay });
  eq(sql(`select applied_at::text from application where company='Old' and user_id=(select id from "user" where email='${emailA}')`), oldDay, "applied_at");
});

console.log("== Status changes build the history");
await step("Acme: screening -> interview -> rejected (with a note)", async () => {
  await openApp(page, "Acme");
  await setStatus(page, "screening");
  await setStatus(page, "interview");
  await setStatus(page, "rejected", "Failed the system design round");
  const path = sql(`select string_agg(coalesce(from_status::text,'-')||'>'||to_status::text, ',' order by created_at) from application_event where application_id='${appId("Acme", emailA)}' and type='status_change'`);
  eq(path, "->applied,applied>screening,screening>interview,interview>rejected", "history");
});
await step("Echo: applied -> rejected", async () => { await openApp(page, "Echo"); await setStatus(page, "rejected"); });
await step("Foxtrot: screening -> interview -> offer", async () => {
  await openApp(page, "Foxtrot");
  await setStatus(page, "screening"); await setStatus(page, "interview"); await setStatus(page, "offer");
});

console.log("== Metrics (6 applications; Delta is only saved)");
await page.goto(`${BASE}/tracker`);
const pipeline = page.locator('section[aria-labelledby="pipeline-title"]');
await pipeline.waitFor();
await page.screenshot({ path: join(SHOTS, "t02-tracker-light.png"), fullPage: true });
await step("headline: 6 applications, 3 still in play", async () => {
  has(norm(await pipeline.innerText()), "6 applications · 3 still in play", "headline");
});
await step("pipeline rows show current status and sum to the total", async () => {
  const expected = { Applied: [1, "17%"], Screening: [1, "17%"], Interview: [0, "0%"], Offer: [1, "17%"], Rejected: [2, "33%"], Closed: [1, "17%"] };
  let total = 0;
  for (const [label, [n, share]] of Object.entries(expected)) {
    const t = norm(await pipeline.locator("li").filter({ hasText: label }).first().innerText());
    has(t, `${n} ${share}`, `row ${label}`); total += n;
  }
  eq(total, 6, "sum of rows");
});
await step("rates use the whole history (rejected-after-interview still counts)", async () => {
  const stat = async (label) => norm(await pipeline.getByText(label, { exact: true }).locator("..").innerText());
  const r = await stat("Response rate"), i = await stat("Interview rate"), o = await stat("Offer rate");
  has(r, "50%", "response"); has(r, "3 of 6 reached screening", "response caption");
  has(i, "33.3%", "interview"); has(i, "2 of 6 reached interviews", "interview caption");
  has(o, "50%", "offer"); has(o, "1 of 2 interviewed", "offer caption");
});
await step("pipeline bars: <= 24px thick, squared at the baseline, rounded at the data end, none for zero", async () => {
  const bars = await pipeline.locator("li").evaluateAll((lis) => lis.map((li) => {
    const bar = li.querySelector("span[aria-hidden] > span");
    if (!bar) return null;
    const cs = getComputedStyle(bar);
    return { h: bar.getBoundingClientRect().height, tl: cs.borderTopLeftRadius, tr: cs.borderTopRightRadius, w: bar.getBoundingClientRect().width };
  }));
  eq(bars.filter(Boolean).length, 5, "rows with a bar (Interview=0 draws none)");
  for (const b of bars.filter(Boolean)) {
    if (b.h > 24) throw new Error(`bar too thick: ${b.h}`);
    eq(b.tl, "0px", "baseline corner"); eq(b.tr, "4px", "data-end corner");
  }
  const widest = Math.max(...bars.filter(Boolean).map((b) => b.w)), rejected = bars[4];
  if (Math.abs(rejected.w - widest) > 1) throw new Error("the largest bucket should fill the track");
});
const weekly = page.locator('section[aria-labelledby="weekly-title"]');
await step("weekly: this week = 5, trend matches last week, table sums to 6", async () => {
  const lastWeek = mondayOf(oldDay) === shift(mondayOf(todayLocal), -7) ? 1 : 0;
  const expectTrend = `+${5 - lastWeek} vs last week`;
  has(norm(await weekly.innerText()), `This week 5 · ${expectTrend}`, "subtitle");
  await weekly.getByText("View as table").click();
  const counts = await weekly.locator("tbody tr td:nth-child(2)").allInnerTexts();
  eq(counts.length, 8, "rows"); eq(counts.map(Number).reduce((a, b) => a + b, 0), 6, "sum");
  eq(counts[0], "5", "newest week first in the table");
});
await step("weekly: hover and keyboard focus show a tooltip; bars <= 24px with 4px rounded caps", async () => {
  const bars = weekly.getByRole("group", { name: /^Applications per / }).getByRole("button");
  eq(await bars.count(), 8, "bars");
  await bars.last().hover();
  const tip = weekly.getByRole("status");
  await tip.waitFor();
  has(norm(await tip.innerText()), "5", "tooltip value"); has(norm(await tip.innerText()), "week of", "tooltip label");
  await page.screenshot({ path: join(SHOTS, "t03-tooltip.png"), clip: { x: 640, y: 150, width: 640, height: 330 } });
  await page.mouse.move(5, 5);
  eq(await weekly.getByRole("status").count(), 0, "tooltip hides on leave");
  await bars.first().focus();
  has(norm(await weekly.getByRole("status").innerText()), "0", "focus tooltip");
  await bars.first().blur();
  const m = await bars.last().locator("span").first().evaluate((el) => { const cs = getComputedStyle(el); return { w: el.getBoundingClientRect().width, tl: cs.borderTopLeftRadius, bl: cs.borderBottomLeftRadius }; });
  if (m.w > 24.5) throw new Error(`bar wider than 24px: ${m.w}`);
  eq(m.tl, "4px", "cap radius"); eq(m.bl, "0px", "baseline radius");
});
await step("weekly: only the current week is labelled with a value", async () => {
  const labelled = await weekly.locator("button > span.font-semibold").allInnerTexts();
  eq(JSON.stringify(labelled), JSON.stringify(["5"]), "value labels (current week is also the peak)");
});

// ---- Day / Week switch ----
const fullDay = (s) => new Date(s + "T00:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const plot = () => weekly.getByRole("group", { name: /^Applications per / });
const dayBtn = () => weekly.getByRole("button", { name: "Day", exact: true });
const weekBtn = () => weekly.getByRole("button", { name: "Week", exact: true });
const pressed = async (b) => b.getAttribute("aria-pressed");
const weekSnapshot = async () => ({ title: norm(await weekly.getByRole("heading").innerText()), sub: norm(await weekly.locator("p").first().innerText()), bars: await plot().getByRole("button").evaluateAll((e) => e.map((x) => x.getAttribute("aria-label"))) });
let weekStart = null;
console.log("== Day / Week switch");
await step("default is Week: heading, pressed state, 8 bars", async () => {
  weekStart = await weekSnapshot();
  eq(weekStart.title, "Applications per week", "heading");
  eq(await pressed(weekBtn()), "true", "Week pressed"); eq(await pressed(dayBtn()), "false", "Day not pressed");
  eq(weekStart.bars.length, 8, "bars");
  eq(await plot().getAttribute("aria-label"), "Applications per week, last 8 weeks", "plot label");
  const order = await weekly.getByRole("group", { name: "Chart period" }).getByRole("button").allInnerTexts();
  eq(order.join(","), "Day,Week", "switch order");
});
await step("Day view: heading, 14 bars, today is last with today's count, subtitle matches the data", async () => {
  await dayBtn().click();
  eq(norm(await weekly.getByRole("heading").innerText()), "Applications per day", "heading");
  eq(await pressed(dayBtn()), "true", "Day pressed"); eq(await pressed(weekBtn()), "false", "Week not pressed");
  eq(await plot().getAttribute("aria-label"), "Applications per day, last 14 days", "plot label");
  const labels = await plot().getByRole("button").evaluateAll((e) => e.map((x) => x.getAttribute("aria-label")));
  eq(labels.length, 14, "bars");
  eq(labels[13], `${fullDay(todayLocal)}: 5 applications`, "today's bar");
  eq(labels[12], `${fullDay(shift(todayLocal, -1))}: 0 applications`, "yesterday's bar");
  eq(labels[3], `${fullDay(oldDay)}: 1 application`, "Old's bar (singular)");
  has(norm(await weekly.innerText()), "Today 5 · +5 vs yesterday", "subtitle");
});
await step("Day table: 14 rows newest first, sums to the last 14 days (6)", async () => {
  if (!(await weekly.locator("details").evaluate((d) => d.open))) await weekly.getByText("View as table").click();
  eq(norm(await weekly.locator("thead th").first().innerText()), "Day", "header");
  const rowsT = await weekly.locator("tbody tr").evaluateAll((r) => r.map((x) => [...x.children].map((c) => c.textContent.trim())));
  eq(rowsT.length, 14, "rows");
  eq(rowsT[0][0], fullDay(todayLocal), "newest first"); eq(rowsT[13][0], fullDay(shift(todayLocal, -13)), "oldest last");
  eq(rowsT.reduce((a, r) => a + Number(r[1]), 0), 6, "sum");
});
await step("an application dated 20 days ago is in the week view but not in the day view", async () => {
  const ancient = shift(todayLocal, -20);
  await logApp(page, { company: "Ancient", status: "no_response", date: ancient });
  try {
    await page.goto(`${BASE}/tracker`);
    await weekly.waitFor();
    if (!(await weekly.locator("details").evaluate((d) => d.open))) await weekly.getByText("View as table").click();
    const sum = async () => (await weekly.locator("tbody tr td:nth-child(2)").allInnerTexts()).map(Number).reduce((a, b) => a + b, 0);
    eq(await sum(), 7, "week table sum (7 dated within 8 weeks; Delta is only saved)");
    await dayBtn().click();
    eq(await sum(), 6, "day table sum excludes the 20-day-old application");
    await weekBtn().click();
  } finally {
    sql(`delete from application where company='Ancient' and user_id=(select id from "user" where email='${emailA}')`);
    await page.goto(`${BASE}/tracker`);
    await weekly.waitFor();
  }
});
await step("Day view value labels: only today (also the peak)", async () => {
  await dayBtn().click();
  eq(JSON.stringify(await weekly.locator("button > span.font-semibold").allInnerTexts()), JSON.stringify(["5"]), "labels");
});
await step("Day view tooltip on hover and on focus: N · full date", async () => {
  const bars = plot().getByRole("button");
  await bars.last().hover();
  eq(norm(await weekly.getByRole("status").innerText()), `5 · ${fullDay(todayLocal)}`, "hover tooltip");
  await page.mouse.move(5, 5);
  eq(await weekly.getByRole("status").count(), 0, "tooltip hides");
  await bars.nth(3).focus();
  eq(norm(await weekly.getByRole("status").innerText()), `1 · ${fullDay(oldDay)}`, "focus tooltip");
  await bars.nth(3).blur();
});
await step("Day x-axis: 7 labels, today's present, none overlap at 360px", async () => {
  await page.setViewportSize({ width: 360, height: 800 });
  try {
    const boxes = await plot().locator("xpath=following-sibling::div[@aria-hidden]").locator("span.absolute").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return { t: e.textContent.trim(), l: r.left, r: r.right }; }));
    eq(boxes.length, 7, "labels");
    if (!boxes.every((b) => b.t)) throw new Error("empty label");
    eq(boxes[6].t.includes(String(Number(todayLocal.slice(8))) ), true, `today's label "${boxes[6].t}" has today's day number`);
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      if (boxes[i].l < boxes[j].r && boxes[j].l < boxes[i].r) throw new Error(`labels overlap: "${boxes[i].t}" and "${boxes[j].t}"`);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    if (overflow > 0) throw new Error(`horizontal overflow ${overflow}px`);
  } finally { await page.setViewportSize({ width: 1280, height: 900 }); }
});
await step("tooltips stay inside the card at 360px for every bar, in Day and Week view", async () => {
  await page.setViewportSize({ width: 360, height: 800 });
  try {
    for (const [name, btn, n] of [["Day", dayBtn, 14], ["Week", weekBtn, 8]]) {
      await btn().click();
      const bars = plot().getByRole("button");
      eq(await bars.count(), n, `${name} bars`);
      for (let i = 0; i < n; i++) {
        await bars.nth(i).focus();
        const tip = weekly.getByRole("status");
        await tip.waitFor();
        const m = await page.evaluate(() => {
          const t = document.querySelector('section[aria-labelledby="weekly-title"] [role=status]').getBoundingClientRect();
          const c = document.querySelector('section[aria-labelledby="weekly-title"]').getBoundingClientRect();
          return { tl: t.left, tr: t.right, cl: c.left, cr: c.right, over: document.documentElement.scrollWidth - window.innerWidth };
        });
        if (m.tl < m.cl - 0.5 || m.tr > m.cr + 0.5) throw new Error(`${name} bar ${i}: tooltip [${m.tl.toFixed(0)},${m.tr.toFixed(0)}] outside card [${m.cl.toFixed(0)},${m.cr.toFixed(0)}]`);
        if (m.over > 0) throw new Error(`${name} bar ${i}: page overflows by ${m.over}px`);
      }
      await page.evaluate(() => document.activeElement?.blur());
    }
  } finally { await page.setViewportSize({ width: 1280, height: 900 }); await weekBtn().click(); }
});
await step("keyboard: Tab reaches the switch, Space and Enter switch views, focus ring visible", async () => {
  await weekBtn().click();
  await dayBtn().focus();
  await page.keyboard.press("Tab");
  eq(await weekBtn().evaluate((b) => document.activeElement === b), true, "Tab moves to Week");
  const ring = await weekBtn().evaluate((b) => { const cs = getComputedStyle(b); return { s: cs.boxShadow, o: cs.outlineStyle }; });
  if (ring.s === "none" && ring.o === "none") throw new Error("no visible focus indicator on the switch");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Space");
  eq(await pressed(dayBtn()), "true", "Space selects Day");
  eq(norm(await weekly.getByRole("heading").innerText()), "Applications per day", "heading after Space");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  eq(await pressed(weekBtn()), "true", "Enter selects Week");
  eq(norm(await weekly.getByRole("heading").innerText()), "Applications per week", "heading after Enter");
});
await step("switching back to Week restores the original view", async () => {
  await dayBtn().click(); await weekBtn().click();
  eq(JSON.stringify(await weekSnapshot()), JSON.stringify(weekStart), "week view identical to the start");
  if (!(await weekly.locator("details").evaluate((d) => d.open))) await weekly.getByText("View as table").click();
  eq(norm(await weekly.locator("thead th").first().innerText()), "Week starting", "table header");
  eq(await weekly.locator("tbody tr").count(), 8, "rows");
});

console.log("== Filters and search");
const tabs = page.getByRole("navigation", { name: "Filter applications" });
const rows = () => appsTable().locator("tbody tr");
await step("tab counts", async () => {
  const want = { All: 7, Active: 3, Favorites: 0, Saved: 1, Applied: 1, Screening: 1, Interview: 0, Offer: 1, Rejected: 2, Closed: 1 };
  for (const [name, n] of Object.entries(want)) {
    const t = norm(await tabs.getByRole("link", { name: new RegExp(`^${name}\\s*\\d+$`) }).innerText());
    eq(t, `${name} ${n}`, `tab ${name}`);
  }
});
await step("Active tab lists only in-play applications", async () => {
  await tabs.getByRole("link", { name: /^Active/ }).click();
  await page.waitForURL("**status=active");
  await ready();
  eq(await rows().count(), 3, "rows");
  const text = await appsTable().innerText();
  for (const c of ["Beta", "Gamma", "Foxtrot"]) has(text, c, "active");
  for (const c of ["Acme", "Delta", "Echo", "Old"]) if (text.includes(c)) throw new Error(c + " should not be active");
});
await step("Rejected tab", async () => {
  await tabs.getByRole("link", { name: /^Rejected/ }).click();
  await page.waitForURL("**status=rejected");
  await ready();
  const text = await appsTable().innerText();
  has(text, "Acme", "rejected"); has(text, "Echo", "rejected"); eq(await rows().count(), 2, "rows");
});
await step("search keeps the tab, matches company or role, is case-insensitive", async () => {
  await page.goto(`${BASE}/tracker`);
  await page.getByRole("searchbox").fill("OXT");
  await page.keyboard.press("Enter");
  await page.waitForURL("**q=OXT");
  await ready();
  eq(await rows().count(), 1, "rows"); has(await rows().first().innerText(), "Foxtrot", "match");
  await page.goto(`${BASE}/tracker?status=active&q=senior`);
  await ready();
  eq(await rows().count(), 0, "senior is Acme's role but Acme is not active");
  has(await page.locator("main").innerText(), "No applications match “senior”", "empty message");
  await page.goto(`${BASE}/tracker?q=senior`);
  await ready();
  eq(await rows().count(), 1, "role search");
});
await step("junk filter values fall back to All; the query is trimmed and capped", async () => {
  await page.goto(`${BASE}/tracker?status=%3Cscript%3E&q=${"x".repeat(500)}`);
  await ready();
  has(await page.locator("main").innerText(), "Showing 0 of 7", "junk q matches nothing, no crash");
  await page.goto(`${BASE}/tracker?status=banana`);
  await ready();
  eq(await rows().count(), 7, "all rows");
});
await step("favorites: star a row, tab count follows, filter works", async () => {
  await page.goto(`${BASE}/tracker`);
  const star = page.getByRole("button", { name: "Add Acme to favorites" });
  await star.click();
  await page.getByRole("button", { name: "Remove Acme from favorites" }).waitFor();
  eq(norm(await tabs.getByRole("link", { name: /^Favorites/ }).innerText()), "Favorites 1", "tab");
  await tabs.getByRole("link", { name: /^Favorites/ }).click();
  await page.waitForURL("**status=favorites");
  eq(await rows().count(), 1, "rows"); has(await rows().first().innerText(), "Acme", "row");
});

console.log("== Application detail");
await step("timeline lists the history newest first, with the note", async () => {
  await openApp(page, "Acme");
  const first = norm(await page.locator("ol > li").first().innerText());
  has(first, "Interview", "previous status"); has(first, "Rejected", "new status"); has(first, "Failed the system design round", "note");
  eq(await page.locator("ol > li").count(), 4, "events");
  await page.screenshot({ path: join(SHOTS, "t04-detail.png"), fullPage: true });
});
await step("details card and job posting", async () => {
  const aside = page.locator("main aside");
  has(norm(await aside.innerText()), "LinkedIn", "source");
  has(norm(await aside.innerText()), "Not analysed yet", "fit");
  await aside.getByText("Job posting").click();
  has(await aside.innerText(), "We need a TypeScript backend engineer.", "posting text");
});
await step("same status is refused", async () => {
  await page.getByLabel("New status").selectOption("rejected");
  await page.getByRole("button", { name: "Update status" }).click();
  await page.getByRole("alert").filter({ hasText: "already has that status" }).waitFor();
});
await step("add feedback and a contact note; delete the feedback", async () => {
  const note = page.locator("#note-text");
  await page.getByLabel("What are you adding?").selectOption("feedback");
  await note.fill("Wanted more depth in distributed systems");
  await page.getByRole("button", { name: "Add to timeline" }).click();
  await page.locator("ol > li").filter({ hasText: "Wanted more depth" }).waitFor();
  eq(await note.inputValue(), "", "form cleared after adding");
  await page.getByLabel("What are you adding?").selectOption("contact");
  await note.fill("Spoke with Dana from recruiting");
  await page.getByRole("button", { name: "Add to timeline" }).click();
  await page.locator("ol > li").filter({ hasText: "Spoke with Dana" }).waitFor();
  const li = page.locator("ol > li").filter({ hasText: "Wanted more depth" });
  has(norm(await li.innerText()), "Company feedback", "label");
  await li.getByRole("button", { name: /Delete this company feedback/ }).click();
  await li.waitFor({ state: "detached" });
  eq(await page.locator("ol > li").filter({ hasText: "Spoke with Dana" }).count(), 1, "contact kept");
  eq(await page.locator("ol > li").filter({ hasText: "Rejected" }).getByRole("button").count(), 0, "status changes have no delete button");
});
await step("an empty note is refused", async () => {
  await page.locator("#note-text").evaluate((el) => el.removeAttribute("required"));
  await page.getByRole("button", { name: "Add to timeline" }).click();
  await page.getByRole("alert").filter({ hasText: "write something" }).waitFor();
});
await step("edit the application", async () => {
  await page.getByRole("button", { name: "Edit" }).click();
  const dlg = page.getByRole("dialog");
  eq(await dlg.getByLabel("Role", { exact: true }).inputValue(), "Senior Backend Engineer", "prefilled");
  eq(await dlg.getByLabel("Date applied").inputValue(), todayLocal, "date prefilled");
  eq(await dlg.getByLabel("Status", { exact: true }).count(), 0, "no status field when editing");
  await dlg.getByLabel("Role", { exact: true }).fill("Staff Backend Engineer");
  await dlg.getByRole("button", { name: "Save changes" }).click();
  await dlg.waitFor({ state: "hidden" });
  await page.getByText("Staff Backend Engineer").first().waitFor();
});

console.log("== Isolation (user B, forged and anonymous requests)");
const acmeId = appId("Acme", emailA);
const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const pageB = await ctxB.newPage();
watch(pageB, "B");
await step("user B signs up and sees an empty tracker", async () => {
  await register(pageB, "Bob", emailB);
  await pageB.getByRole("heading", { name: "No applications yet" }).waitFor();
  const html = await pageB.content();
  for (const n of ["Acme", "Foxtrot", "LinkedIn"]) if (html.includes(n)) throw new Error("leaked " + n);
});
await step("B opening A's application gets a 404 page with none of A's data", async () => {
  await pageB.goto(`${BASE}/tracker/${acmeId}`);
  await pageB.getByText(/could not be found|404/i).first().waitFor();
  const html = await pageB.content();
  for (const n of ["Acme", "Staff Backend Engineer", "Failed the system design"]) if (html.includes(n)) throw new Error("leaked " + n);
});
await step("a malformed id is also a 404", async () => {
  await pageB.goto(`${BASE}/tracker/not-a-uuid`);
  await pageB.getByText(/could not be found|404/i).first().waitFor();
});
await step("B replaying A's status change is refused", async () => {
  await openApp(page, "Foxtrot");
  captured.last = null;
  await page.getByLabel("New status").selectOption("withdrawn");
  await page.getByRole("button", { name: "Update status" }).click();
  await page.locator("header").getByText("Withdrawn", { exact: true }).waitFor();
  const foxId = appId("Foxtrot", emailA);
  const before = sql(`select count(*) from application_event where application_id='${foxId}'`);
  const res = await replay(ctxB, captured.last, (b) => b.replace("withdrawn", "withdrawn"));
  has(await res.text(), "Application not found", "response");
  eq(sql(`select count(*) from application_event where application_id='${foxId}'`), before, "events");
  // put it back so the later steps see the same data
  await page.getByLabel("New status").selectOption("offer");
  await page.getByRole("button", { name: "Update status" }).click();
  await page.locator("header").getByText("Offer", { exact: true }).waitFor();
});
await step("B cannot toggle A's favorite or delete A's notes", async () => {
  await page.goto(`${BASE}/tracker`);
  captured.last = null;
  await page.getByRole("button", { name: "Add Beta to favorites" }).click();
  await page.getByRole("button", { name: "Remove Beta from favorites" }).waitFor();
  const betaId = appId("Beta", emailA);
  const fav = captured.last;
  const state = () => sql(`select favorite from application where id='${betaId}'`);
  eq(state(), "t", "starred by A");
  await replay(ctxB, fav);
  eq(state(), "t", "B's toggle must not flip it");
  const anon0 = await browser.newContext();
  await replay(anon0, fav); // anonymous
  await anon0.close();
  eq(state(), "t", "anonymous toggle must not flip it");

  const dana = sql(`select id from application_event where note like 'Spoke with Dana%'`);
  await openApp(page, "Acme");
  captured.last = null;
  await page.getByLabel("What are you adding?").selectOption("note");
  await page.locator("#note-text").fill("throwaway");
  await page.getByRole("button", { name: "Add to timeline" }).click();
  const throwaway = page.locator("ol > li").filter({ hasText: "throwaway" });
  await throwaway.waitFor();
  const tid = sql(`select id from application_event where note='throwaway'`);
  captured.last = null;
  await throwaway.getByRole("button", { name: /Delete this note/ }).click();
  await throwaway.waitFor({ state: "detached" });
  const delReq = captured.last;
  await replay(ctxB, delReq, (b) => b.replace(tid, dana));
  eq(sql(`select count(*) from application_event where id='${dana}'`), "1", "B must not delete A's contact note");
});
await step("B cannot delete A's application with a forged request; A's delete cascades", async () => {
  const echoId = appId("Echo", emailA);
  await openApp(page, "Echo");
  captured.last = null;
  await page.getByRole("button", { name: "Delete" }).first().click();
  await page.getByRole("button", { name: "Yes, delete" }).click();
  await page.waitForURL(/\/tracker$/);
  const delReq = captured.last;
  if (!delReq) throw new Error("delete request not captured");
  eq(sql(`select count(*) from application where id='${echoId}'`), "0", "Echo deleted");
  eq(sql(`select count(*) from application_event where application_id='${echoId}'`), "0", "events cascade");
  await replay(ctxB, delReq, (b) => b.replace(echoId, acmeId));
  eq(sql(`select count(*) from application where id='${acmeId}'`), "1", "Acme survives B's forged delete");
  const anon = await browser.newContext();
  await replay(anon, delReq, (b) => b.replace(echoId, acmeId));
  eq(sql(`select count(*) from application where id='${acmeId}'`), "1", "Acme survives an anonymous forged delete");
  await anon.close();
});

console.log("== Look and feel");
await step("dark mode", async () => {
  const dark = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "dark", storageState: await ctxA.storageState(), timezoneId: "UTC" });
  const p = await dark.newPage(); watch(p, "dark");
  await p.goto(`${BASE}/tracker`);
  await p.locator('section[aria-labelledby="pipeline-title"]').waitFor();
  await p.screenshot({ path: join(SHOTS, "t05-tracker-dark.png"), fullPage: true });
  const bar = await p.locator("li span[aria-hidden] > span").first().evaluate((el) => getComputedStyle(el).backgroundColor);
  eq(bar, "rgb(217, 119, 6)", "bar colour (validated #d97706)");
  await dark.close();
});
await step("mobile: no horizontal overflow, the top-bar menu navigates, sign-out is reachable", async () => {
  const m = await browser.newContext({ viewport: { width: 390, height: 800 }, storageState: await ctxA.storageState(), timezoneId: "UTC" });
  const p = await m.newPage();
  await p.goto(`${BASE}/tracker`);
  await p.locator('section[aria-labelledby="pipeline-title"]').waitFor();
  await p.screenshot({ path: join(SHOTS, "t06-tracker-mobile.png"), fullPage: true });
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (overflow > 1) throw new Error(`page overflows by ${overflow}px`);
  const nav = p.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Profile" }).click();
  await p.waitForURL("**/profile");
  await p.getByRole("button", { name: "Sign out" }).waitFor();
  await m.close();
});

console.log("== Cleanup");
sql(`delete from "user" where email in ('${emailA}','${emailB}')`);
eq(sql(`select (select count(*) from "user")||'|'||(select count(*) from application)||'|'||(select count(*) from application_event)||'|'||(select count(*) from profile)`), "0|0|0|0", "leftovers");
console.log("  PASS  test data removed");
await browser.close();
console.log(`\nbrowser console/page errors: ${problems.length}`);
for (const c of [...new Set(problems)].slice(0, 10)) console.log("  - " + c);
console.log(`RESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
