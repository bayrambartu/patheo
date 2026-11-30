// Real-browser end-to-end test of "today is the user's day" (v1 polish P-T). Default server (no fixture).
//   node tests/e2e/timezone.mjs
// Zones far from UTC (+14 and -11) so the local day differs from the UTC day for a large part of every
// day. Expected values are computed here with Intl for the same zone, so the suite is correct whatever
// the real time is when it runs.
import { execSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const SHOTS = join(here, "../../test-results");
mkdirSync(SHOTS, { recursive: true });
const DB = process.env.TEST_DB ?? "patheo_test";
if (!/^patheo_test/.test(DB)) throw new Error(`Refusing to run against "${DB}": the test database name must start with patheo_test`);
const sql = (q) => execSync(`psql -d ${DB} -Atc ` + JSON.stringify(q)).toString().trim();
let pass = 0, fail = 0;
const problems = [];
async function step(name, fn) {
  try { await fn(); console.log(`  PASS  ${name}`); pass++; }
  catch (e) { console.log(`  FAIL  ${name}\n        ${String(e.message).split("\n")[0].slice(0, 400)}`); fail++; }
}
const eq = (a, b, what) => { if (a !== b) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const has = (t, n, what) => { if (!t.includes(n)) throw new Error(`${what}: "${n}" not found in "${t.replace(/\s+/g, " ").slice(0, 300)}"`); };
const norm = (s) => s.replace(/\s+/g, " ").trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch();
const ts = Date.now();
const PW = "correct horse battery";
const emails = [];
const email = (tag) => { const e = `tz.${tag}.${ts}@example.com`; emails.push(e); return e; };
const watch = (p, tag) => {
  p.on("pageerror", (e) => problems.push(`[${tag}] pageerror: ${e.message}`));
  p.on("console", (m) => { if (m.type() === "error") problems.push(`[${tag}] console.error: ${m.text().slice(0, 200)}`); });
};
/** The calendar day in `zone`, and a day shifted by n days. */
const dayIn = (zone, now = new Date()) => now.toLocaleDateString("sv-SE", { timeZone: zone });
const shift = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const mondayOf = (day) => { const dow = new Date(`${day}T00:00:00Z`).getUTCDay(); return shift(day, -((dow + 6) % 7)); };
/** "Nov 30" style, as the chart labels weeks (the year is added when it is not the current one). */
const shortDay = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const userId = (mail) => sql(`select id from "user" where email='${mail}'`);
// The app stores the zone URL-encoded ("Pacific%2FKiritimati").
const tzCookie = async (ctx) => { const v = (await ctx.cookies()).find((c) => c.name === "tz")?.value; try { return v === undefined ? v : decodeURIComponent(v); } catch { return v; } };

/** Counts the router.refresh() style requests: real RSC fetches for `path` that are not link prefetches. */
function countRefreshes(page, path) {
  const box = { n: 0, urls: [] };
  page.on("request", (r) => {
    const h = r.headers();
    if (!h["rsc"] || h["next-router-prefetch"]) return;
    if (new URL(r.url()).pathname !== path) return;
    box.n++; box.urls.push(r.url());
  });
  return box;
}
async function register(page, name, mail) {
  await page.goto(`${BASE}/register`);
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(mail);
  await page.getByLabel("Password").fill(PW);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/tracker");
}
const table = (p) => p.getByRole("table", { name: "Your applications" });

const ZONES = ["Pacific/Kiritimati", "Pacific/Pago_Pago"];
for (const zone of ZONES) {
  console.log(`== ${zone}`);
  const mail = email(zone.split("/")[1].toLowerCase());
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: zone });
  const page = await ctx.newPage(); watch(page, zone);
  await register(page, "Zoe Zone", mail);
  const uid = userId(mail);

  await step("the browser's zone is what Intl reports, and the tz cookie equals it after the first load", async () => {
    // Catches: the client component not running, or writing the wrong zone.
    eq(await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone), zone, "browser zone");
    await page.goto(`${BASE}/tracker`);
    await until(async () => (await tzCookie(ctx)) === zone, "tz cookie");
    eq(await tzCookie(ctx), zone, "tz cookie");
  });

  await step("a first visit (no cookie) refreshes at most once; a visit with the cookie refreshes never (no loop)", async () => {
    // Catches: a refresh loop (cookie rewritten on every render) or a refresh on every navigation.
    const fresh = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: zone });
    const p = await fresh.newPage(); watch(p, zone + "-fresh");
    const box = countRefreshes(p, "/tracker");
    await p.goto(`${BASE}/login`);
    await p.getByLabel("Email").fill(mail);
    await p.getByLabel("Password").fill(PW);
    await p.getByRole("button", { name: "Sign in" }).click();
    await p.waitForURL("**/tracker");
    await until(async () => (await tzCookie(fresh)) === zone, "tz cookie on the fresh context");
    await sleep(4000);
    if (box.n !== 1) throw new Error(`expected exactly one refresh in 4s, saw ${box.n}: ${box.urls.join(", ")}`);
    const again = countRefreshes(p, "/tracker");
    await p.goto(`${BASE}/tracker`); await sleep(3000);
    eq(again.n, 0, "refreshes on a visit that already has the cookie");
    await p.reload(); await sleep(2000);
    eq(again.n, 0, "refreshes after a reload");
    await fresh.close();
  });

  await step("a new application with the default date gets the browser's local day (dialog default and stored value)", async () => {
    // Catches: the date default using the UTC day (wrong by a day for a large part of every day in these zones).
    await page.goto(`${BASE}/tracker`);
    await page.getByRole("button", { name: "Log application" }).first().click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Company", { exact: true }).fill("LocalDay");
    await dlg.getByLabel("Role", { exact: true }).fill("Engineer");
    const shown = await dlg.getByLabel("Date applied").inputValue();
    const lo = dayIn(zone);
    eq(shown, lo, "default in the dialog");
    await dlg.getByRole("button", { name: "Log application" }).click();
    await dlg.waitFor({ state: "hidden" });
    await table(page).getByRole("link", { name: "LocalDay", exact: true }).waitFor();
    const stored = sql(`select applied_at::text from application where user_id='${uid}' and company='LocalDay'`);
    if (stored !== lo && stored !== dayIn(zone)) throw new Error(`stored ${stored}, local day ${lo}`);
  });

  await step("the SERVER default is the local day too: an empty date field is stored as the local day", async () => {
    // Catches: the server action falling back to the UTC day when the form sends no date.
    await page.getByRole("button", { name: "Log application" }).first().click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Company", { exact: true }).fill("EmptyDate");
    await dlg.getByLabel("Role", { exact: true }).fill("Engineer");
    await dlg.getByLabel("Date applied").fill("");
    await dlg.getByRole("button", { name: "Log application" }).click();
    await dlg.waitFor({ state: "hidden" });
    await table(page).getByRole("link", { name: "EmptyDate", exact: true }).waitFor();
    const stored = sql(`select applied_at::text from application where user_id='${uid}' and company='EmptyDate'`);
    const lo = dayIn(zone);
    if (stored !== lo && stored !== shift(lo, -1)) throw new Error(`stored ${stored}, local day ${lo}`);
    if (stored !== lo) throw new Error(`stored ${stored} but the local day is ${lo} (the server used another zone's day)`);
  });

  await step("the weekly chart counts an application dated the local day in the 'this week' bucket", async () => {
    // Catches: "this week" computed from the UTC day, which drops an application dated on the local day when
    // that day is already (or still) in another week in UTC.
    sql(`delete from application where user_id='${uid}'`);
    const lo = dayIn(zone);
    sql(`insert into application (user_id,company,role,status,applied_at) values ('${uid}','TodayCo','Engineer','applied','${lo}')`);
    await page.goto(`${BASE}/tracker`);
    const weekly = page.locator('section[aria-labelledby="weekly-title"]');
    await weekly.getByText(/^This week 1\b/).waitFor();
    const labels = await weekly.locator('[aria-label^="Week of"]').evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
    const last = labels[labels.length - 1];
    has(last, `Week of ${shortDay(mondayOf(lo))}`, "last bucket starts on the local Monday");
    has(last, ": 1 application", "last bucket count");
    eq(labels.slice(0, -1).every((l) => l.includes(": 0 ")), true, "all earlier weeks are empty");
    await page.screenshot({ path: join(SHOTS, `tz-${zone.split("/")[1]}-weekly.png`), fullPage: true });
  });

  await step("a reminder due on the local day shows as Today, the day before as Overdue, the day after is not due", async () => {
    // Catches: due / overdue decided on the UTC day (a reminder shown a day early or late).
    const lo = dayIn(zone);
    const appId = sql(`select id from application where user_id='${uid}' and company='TodayCo'`);
    const add = (day, note) => sql(`insert into reminder (user_id,application_id,due_at,note) values ('${uid}','${appId}','${day} 12:00:00','${note}')`);
    add(lo, "due-local-today"); add(shift(lo, -1), "due-local-yesterday"); add(shift(lo, 1), "due-local-tomorrow");
    await page.goto(`${BASE}/tracker`);
    const due = page.locator('section[aria-labelledby="due-title"]');
    await due.waitFor();
    const rowOf = (note) => due.locator("li").filter({ hasText: note });
    has(norm(await rowOf("due-local-today").innerText()), "Today", "today badge");
    has(norm(await rowOf("due-local-yesterday").innerText()), "Overdue", "overdue badge");
    eq(await rowOf("due-local-tomorrow").count(), 0, "tomorrow's reminder in the Due panel");
    await page.goto(`${BASE}/tracker/${appId}`);
    const card = page.locator('section[aria-labelledby="reminders-title"]');
    await card.waitFor();
    eq(await card.getByLabel("Remind me on").inputValue(), shift(lo, 7), "the add-reminder default is local today + 7");
    const tomorrowRow = card.locator("li").filter({ hasText: "due-local-tomorrow" });
    has(norm(await tomorrowRow.innerText()), "Upcoming", "tomorrow badge");
  });

  await step("adding a reminder with an empty-ish default uses the local day (server side)", async () => {
    // Catches: parseReminderForm validating "not in the past" against the UTC day (Pago_Pago: rejects a valid local today).
    const lo = dayIn(zone);
    const card = page.locator('section[aria-labelledby="reminders-title"]');
    await card.getByLabel("Remind me on").fill(lo);
    await card.locator("#reminder-note").fill("added-for-local-today");
    await card.getByRole("button", { name: "Add reminder" }).click();
    await card.getByText("Reminder added").waitFor();
    eq(sql(`select to_char(due_at,'YYYY-MM-DD') from reminder where note='added-for-local-today' and user_id='${uid}'`), lo, "stored day");
  });

  await ctx.close();
}

console.log("== Forged or odd cookie values never crash a page");
{
  const mail = email("forged");
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: "Pacific/Kiritimati" });
  const page = await ctx.newPage(); watch(page, "forged");
  await register(page, "Fay Forged", mail);
  const url = new URL(BASE);
  const FORGED = {
    "not a zone": "Not/AZone",
    "300 chars": "A".repeat(300),
    "markup": "<script>alert(1)</script>",
    "empty": "",
    "percent junk": "%E0%A4%A",
    "a real zone, odd case": "europe/istanbul",
    "a long valid-looking path": "America/" + "Argentina/".repeat(20) + "Buenos_Aires",
  };
  for (const [label, value] of Object.entries(FORGED)) {
    await step(`tz=${label}: the server renders every page (HTTP 200, no 500) and the app still works`, async () => {
      // Catches: an unvalidated cookie reaching Intl.DateTimeFormat (RangeError, a 500 on every page).
      const auth = (await ctx.cookies()).filter((c) => c.name !== "tz").map((c) => `${c.name}=${c.value}`).join("; ");
      for (const path of ["/tracker", "/skills", "/profile", "/settings"]) {
        const res = await ctx.request.get(`${BASE}${path}`, { headers: { cookie: `${auth}; tz=${value}` }, maxRedirects: 0 });
        eq(res.status(), 200, `GET ${path} with tz=${label}`);
        const html = await res.text();
        if (/Application error|Internal Server Error|RangeError/.test(html)) throw new Error(`${path} rendered an error page`);
      }
      // and in a real browser: the page loads, and the client repairs the cookie to the browser's real zone
      await ctx.addCookies([{ name: "tz", value, domain: url.hostname, path: "/" }]);
      await page.goto(`${BASE}/tracker`);
      await page.getByRole("heading", { name: "Job Tracker" }).waitFor();
      await until(async () => (await tzCookie(ctx)) === "Pacific/Kiritimati", "the cookie repaired to the real zone");
    });
  }
  await step("a forged tz still lets an application be created, using a valid day (falls back to UTC, never an invalid date)", async () => {
    // Catches: the date default becoming "Invalid Date" / a database error when the zone is garbage.
    const auth = (await ctx.cookies()).filter((c) => c.name !== "tz").map((c) => `${c.name}=${c.value}`).join("; ");
    await ctx.clearCookies({ name: "tz" });
    await ctx.addCookies([{ name: "tz", value: "Not/AZone", domain: url.hostname, path: "/" }]);
    await page.goto(`${BASE}/tracker`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Log application" }).first().click();
    const dlg = page.getByRole("dialog");
    await dlg.getByLabel("Company", { exact: true }).fill("Forged");
    await dlg.getByLabel("Role", { exact: true }).fill("Engineer");
    await dlg.getByLabel("Date applied").fill("");
    await dlg.getByRole("button", { name: "Log application" }).click();
    await dlg.waitFor({ state: "hidden" });
    await table(page).getByRole("link", { name: "Forged", exact: true }).waitFor();
    const stored = sql(`select applied_at::text from application where user_id='${userId(mail)}' and company='Forged'`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(stored)) throw new Error(`bad stored date ${stored}`);
    void auth;
  });
  await step("anonymous visitors with a forged tz get the login page, not an error", async () => {
    const res = await browser.newContext().then((c) => c.request.get(`${BASE}/login`, { headers: { cookie: "tz=Not/AZone" } }));
    eq(res.status(), 200, "GET /login");
  });
  await ctx.close();
}

console.log("== Browser errors");
await step("no browser errors in any zone", async () => {
  eq([...new Set(problems)].join(" || "), "", "problems");
});

console.log("== Cleanup");
sql(`delete from "user" where email in (${emails.map((e) => `'${e}'`).join(",")})`);
eq(sql(`select (select count(*) from "user")||'|'||(select count(*) from application)||'|'||(select count(*) from reminder)`), "0|0|0", "leftovers");
console.log("  PASS  test data removed");
await browser.close();
console.log(`\nbrowser console/page errors: ${problems.length}`);
for (const c of [...new Set(problems)].slice(0, 10)) console.log("  - " + c);
console.log(`RESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

async function until(fn, what, ms = 10000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { if (await fn()) return; } catch {} await sleep(150); }
  throw new Error(`timed out waiting for ${what}`);
}
