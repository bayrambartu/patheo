// Real-browser end-to-end test of reminders (plan-v1 B1/F1). Default server (no fixture).
//   node tests/e2e/reminders.mjs
import { execSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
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
const lacks = (t, n, what) => { if (t.includes(n)) throw new Error(`${what}: "${n}" must not be present`); };
const norm = (s) => s.replace(/\s+/g, " ").trim();
async function until(fn, what, ms = 10000) {
  const t0 = Date.now(); let last;
  while (Date.now() - t0 < ms) {
    try { const v = await fn(); if (v) return v; } catch (e) { last = e; }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`timed out waiting for ${what}${last ? ": " + last.message : ""}`);
}

const browser = await chromium.launch();
const ts = Date.now();
const PW = "correct horse battery", NEWPW = "an even better passphrase";
const email = (tag) => `acct.${tag}.${ts}@example.com`;
const watch = (p, tag) => {
  p.on("pageerror", (e) => problems.push(`[${tag}] pageerror: ${e.message}`));
  p.on("console", (m) => { if (m.type() === "error") problems.push(`[${tag}] console.error: ${m.text().slice(0, 200)}`); });
};
const captured = { last: null };
const capture = (p) => p.on("request", (r) => {
  if (r.method() === "POST" && r.headers()["next-action"]) captured.last = { url: r.url(), headers: r.headers(), body: r.postDataBuffer() };
});
const replay = (ctx, req, swaps = []) => {
  const h = { ...req.headers }; delete h.cookie; delete h["content-length"];
  let body = req.body.toString();
  for (const [from, to] of swaps) body = body.split(from).join(to);
  return ctx.request.post(req.url, { headers: h, data: Buffer.from(body), maxRedirects: 0 });
};
async function register(page, name, mail, pw = PW) {
  await page.goto(`${BASE}/register`);
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(mail);
  await page.getByLabel("Password").fill(pw);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/tracker");
}
async function login(page, mail, pw) {
  await page.goto(`${BASE}/login`);
  await page.getByLabel("Email").fill(mail);
  await page.getByLabel("Password").fill(pw);
  await page.getByRole("button", { name: "Sign in" }).click();
}
const signedIn = async (page, mail, pw) => { await login(page, mail, pw); await page.waitForURL("**/tracker", { timeout: 8000 }); };
const userId = (mail) => sql(`select id from "user" where email='${mail}'`);
async function logApp(page, company) {
  if (!/\/tracker$/.test(page.url())) await page.goto(`${BASE}/tracker`);
  await page.getByRole("button", { name: "Log application" }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Company", { exact: true }).fill(company);
  await dlg.getByLabel("Role", { exact: true }).fill("Engineer");
  await dlg.getByRole("button", { name: "Log application" }).click();
  await dlg.waitFor({ state: "hidden" });
  await page.getByRole("table", { name: "Your applications" }).getByRole("link", { name: company, exact: true }).waitFor();
}
const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: "UTC" });
const pageA = await ctxA.newPage(); watch(pageA, "A"); capture(pageA);
const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: "UTC" });
const pageB = await ctxB.newPage(); watch(pageB, "B");
const anon = await browser.newContext();
const A = email("a"), B = email("b");
// Pinned to UTC above (timezoneId): the app now uses the browser's day, and these expectations are UTC days.
const today = new Date().toISOString().slice(0, 10);
const plusDays = (n) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
await register(pageA, "Rita Reminder", A);
await logApp(pageA, "RemCo");
await register(pageB, "Bob Reminder", B);
await logApp(pageB, "BobCo");
const uidA = userId(A), uidB = userId(B);
const APP = sql(`select id from application where user_id='${uidA}' and company='RemCo'`);
const addSql = (uid, app, offsetDays, note, done = false) =>
  sql(`insert into reminder (user_id,application_id,due_at,note,done_at) values ('${uid}','${app}',date_trunc('day', now() at time zone 'utc') + interval '12 hours' + interval '${offsetDays} days','${note}',${done ? "now()" : "null"}) returning id`).split("\n")[0];
const card = (p) => p.locator('section[aria-labelledby="reminders-title"]');
const due = (p) => p.locator('section[aria-labelledby="due-title"]');
const row = (p, note) => card(p).locator("li").filter({ hasText: note });
const rowCount = (app = APP) => sql(`select count(*) from reminder where application_id='${app}'`);
const openApp = async (p) => { await p.goto(`${BASE}/tracker/${APP}`); await card(p).waitFor(); };

console.log("== Adding");
let addReq, addDay = plusDays(7);
await step("the day defaults to today (UTC) + 7; adding shows an Upcoming reminder and stores the day at 12:00 UTC", async () => {
  // Catches: a wrong default day (local vs UTC), a reminder stored at the wrong time, a missing list entry.
  await openApp(pageA);
  eq(await card(pageA).getByLabel("Remind me on").inputValue(), addDay, "default day");
  await pageA.locator("#reminder-note").fill("Follow up with the recruiter");
  captured.last = null;
  await card(pageA).getByRole("button", { name: "Add reminder" }).click();
  await card(pageA).getByText("Reminder added").waitFor();
  addReq = await until(() => captured.last, "the add request");
  const r = row(pageA, "Follow up with the recruiter");
  has(norm(await r.innerText()), "Upcoming", "status");
  eq(sql(`select to_char(due_at,'YYYY-MM-DD HH24:MI') from reminder where application_id='${APP}'`), `${addDay} 12:00`, "stored");
  eq(await pageA.locator("#reminder-note").inputValue(), "", "form reset");
  eq(await card(pageA).getByLabel("Remind me on").inputValue(), addDay, "day back to default");
});
await step("statuses Overdue, Today and Upcoming, overdue first; the tracker's Due panel lists only overdue and today", async () => {
  // Catches: statuses computed in the wrong time zone, upcoming reminders nagging, wrong order.
  addSql(uidA, APP, -3, "overdue note"); addSql(uidA, APP, 0, "today note");
  await openApp(pageA);
  has(norm(await row(pageA, "overdue note").innerText()), "Overdue", "overdue");
  has(norm(await row(pageA, "today note").innerText()), "Today", "today");
  const notes = await card(pageA).locator("li p").allInnerTexts();
  eq(notes.join("|"), "overdue note|today note|Follow up with the recruiter", "order");
  await pageA.screenshot({ path: join(SHOTS, "rm01-list.png"), fullPage: true });
  await pageA.goto(`${BASE}/tracker`);
  const t = norm(await due(pageA).innerText());
  has(t, "overdue note", "due overdue"); has(t, "today note", "due today"); has(t, "RemCo", "company"); lacks(t, "Follow up with the recruiter", "upcoming must not be listed");
  await due(pageA).getByRole("link", { name: /RemCo/ }).first().click();
  await pageA.waitForURL(new RegExp(`/tracker/${APP}$`));
});
let doneReq;
await step("Mark done: shows Done and leaves the Due panel; Reopen brings it back", async () => {
  // Catches: done not persisted, or the Due panel not following it.
  const r = row(pageA, "overdue note");
  captured.last = null;
  await r.getByRole("button", { name: /^Mark done/ }).click();
  await until(async () => norm(await row(pageA, "overdue note").innerText()).includes("Done"), "Done badge");
  doneReq = await until(() => captured.last, "the done request");
  eq(sql(`select done_at is not null from reminder where note='overdue note'`), "t", "done_at");
  const last = (await card(pageA).locator("li p").allInnerTexts()).pop();
  eq(last, "overdue note", "done reminders sort last");
  await pageA.goto(`${BASE}/tracker`);
  lacks(norm(await due(pageA).innerText()), "overdue note", "done leaves the Due panel");
  await openApp(pageA);
  await row(pageA, "overdue note").getByRole("button", { name: /^Reopen/ }).click();
  await until(async () => norm(await row(pageA, "overdue note").innerText()).includes("Overdue"), "Overdue again");
  eq(sql(`select done_at is null from reminder where note='overdue note'`), "t", "reopened");
  await pageA.goto(`${BASE}/tracker`);
  has(norm(await due(pageA).innerText()), "overdue note", "back in the Due panel");
  await due(pageA).getByRole("button", { name: /Mark done/ }).first().click();
  await until(() => sql(`select done_at is not null from reminder where note='overdue note'`) === "t", "done from the Due panel");
});
let deleteReq;
await step("Delete removes the reminder", async () => {
  await openApp(pageA);
  const id = sql(`select id from reminder where note='today note'`);
  captured.last = null;
  await row(pageA, "today note").getByRole("button", { name: /^Delete reminder/ }).click();
  await until(() => rowCount() === "2", "row deleted");
  await row(pageA, "today note").waitFor({ state: "detached" });
  deleteReq = await until(() => captured.last, "the delete request");
  sql(`insert into reminder (id,user_id,application_id,due_at,note) values ('${id}','${uidA}','${APP}',date_trunc('day', now() at time zone 'utc') + interval '12 hours','today note')`);
});

console.log("== Validation");
await step("an impossible date, a date beyond two years and a 301-character note are refused by the server; nothing is stored", async () => {
  // Catches: validation living only in the date input and textarea attributes.
  const before = rowCount();
  for (const [what, swaps, msg] of [
    ["impossible date", [[addDay, "2026-02-31"]], "valid date"],
    ["too far ahead", [[addDay, plusDays(900)]], "next two years"],
    ["not a date", [[addDay, "tomorrow"]], "valid date"],
    ["long note", [["Follow up with the recruiter", "n".repeat(301)]], "at most 300"],
  ]) {
    const res = await replay(ctxA, addReq, swaps);
    eq(res.status() < 500, true, `${what} status ${res.status()}`);
    has(await res.text(), msg, what);
    eq(rowCount(), before, `${what}: rows`);
  }
  const ok = await replay(ctxA, addReq, [["Follow up with the recruiter", "n".repeat(300)]]);
  eq(rowCount(), String(Number(before) + 1), "a 300-character note is accepted (the boundary)");
  void ok;
});
await step("a day before the year 2000 is refused by the server with a message (no 500)", async () => {
  // Catches: absurd dates reaching the database (and its date formatting).
  const before = rowCount();
  for (const day of ["1999-12-31", "0001-01-01"]) {
    const res = await replay(ctxA, addReq, [[addDay, day]]);
    eq(res.status() < 500, true, `${day} status ${res.status()}`);
    has(await res.text(), "year 2000", day);
  }
  eq(rowCount(), before, "rows");
  const ok = await replay(ctxA, addReq, [[addDay, "2000-01-01"]]);
  eq(rowCount(), String(Number(before) + 1), "2000-01-01 is the first allowed day");
  void ok;
});
await step("at most 20 open reminders per application; a done one frees a slot", async () => {
  // Catches: unbounded reminder rows per application.
  sql(`delete from reminder where application_id='${APP}'`);
  for (let i = 0; i < 20; i++) addSql(uidA, APP, i + 1, `bulk ${i}`);
  await openApp(pageA);
  await pageA.locator("#reminder-note").fill("one too many");
  await card(pageA).getByRole("button", { name: "Add reminder" }).click();
  await pageA.getByText(/up to 20 open reminders/).waitFor();
  eq(rowCount(), "20", "rows");
  sql(`update reminder set done_at=now() where note='bulk 0'`);
  await openApp(pageA);
  await pageA.locator("#reminder-note").fill("fits now");
  await card(pageA).getByRole("button", { name: "Add reminder" }).click();
  await card(pageA).getByText("Reminder added").waitFor();
  eq(rowCount(), "21", "rows");
});

await step("re-opening a done reminder at 20 open shows the limit error in the card and changes nothing", async () => {
  // Catches: the open limit being bypassed through Reopen (and the error being invisible).
  sql(`delete from reminder where application_id='${APP}'`);
  for (let i = 0; i < 20; i++) addSql(uidA, APP, i + 1, `open ${i}`);
  addSql(uidA, APP, -2, "finished one", true);
  await openApp(pageA);
  const before = sql(`select string_agg(id::text||coalesce(done_at::text,'-'), ',' order by id) from reminder where application_id='${APP}'`);
  await row(pageA, "finished one").getByRole("button", { name: /^Reopen/ }).click();
  await card(pageA).getByRole("alert").filter({ hasText: "up to 20 open reminders" }).waitFor();
  eq(sql(`select string_agg(id::text||coalesce(done_at::text,'-'), ',' order by id) from reminder where application_id='${APP}'`), before, "rows");
  await pageA.screenshot({ path: join(SHOTS, "rm05-reopen-limit.png"), fullPage: true });
});
await step("at most 100 reminders per application in total, done ones included", async () => {
  // Catches: unbounded growth through done reminders that no longer count as open.
  sql(`delete from reminder where application_id='${APP}'`);
  sql(`insert into reminder (user_id,application_id,due_at,note,done_at) select '${uidA}','${APP}', now() at time zone 'utc', 'old '||g, now() from generate_series(1,100) g`);
  await openApp(pageA);
  await pageA.locator("#reminder-note").fill("number 101");
  await card(pageA).getByRole("button", { name: "Add reminder" }).click();
  await card(pageA).getByText(/up to 100 reminders/).waitFor();
  eq(rowCount(), "100", "rows");
  const res = await replay(ctxA, addReq);
  has(await res.text(), "up to 100 reminders", "forged add");
  eq(rowCount(), "100", "rows after the forged add");
});
await step("the Due panel shows at most 10 reminders and says how many more are due", async () => {
  // Catches: an unbounded panel on the tracker page.
  sql(`delete from reminder where application_id='${APP}'`);
  for (let i = 0; i < 12; i++) addSql(uidA, APP, -1 - i, `due ${i}`);
  await pageA.goto(`${BASE}/tracker`);
  await due(pageA).waitFor();
  eq(await due(pageA).locator("li").count(), 10, "listed");
  has(norm(await due(pageA).innerText()), "and 2 more due", "overflow note");
  sql(`delete from reminder where application_id='${APP}'`);
});

console.log("== Isolation");
await step("B's forged add on A's application, B's and anonymous done/delete of A's reminders change nothing", async () => {
  // Catches: actions trusting an application or reminder id from the client.
  sql(`delete from reminder where application_id='${APP}'`);
  const open = addSql(uidA, APP, 5, "target");
  const snap = () => sql(`select string_agg(id::text||coalesce(done_at::text,'-')||note, ',' order by id) from reminder where user_id='${uidA}'`);
  const before = snap();
  const doneBody = Buffer.from(doneReq.body.toString().replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, open));
  const delBody = Buffer.from(deleteReq.body.toString().replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, open));
  for (const [who, ctx] of [["B", ctxB], ["anonymous", anon]]) {
    const add = await replay(ctx, addReq);
    eq(add.status() < 500, true, `${who} add status ${add.status()}`);
    if (who === "B") has(await add.text(), "Application not found", "B add");
    for (const [name, req, b] of [["done", doneReq, doneBody], ["delete", deleteReq, delBody]]) {
      const h = { ...req.headers }; delete h.cookie; delete h["content-length"];
      const res = await ctx.request.post(req.url, { headers: h, data: b, maxRedirects: 0 });
      eq(res.status() < 500, true, `${who} ${name} status ${res.status()}`);
    }
    eq(snap(), before, `${who}: A's reminders`);
    eq(sql(`select count(*) from reminder where user_id='${uidB}'`), "0", `${who}: B got no reminder`);
  }
  // the same forged "done" from the owner works: the replay is a valid request, so the checks above can fail
  const h = { ...doneReq.headers }; delete h.cookie; delete h["content-length"];
  await ctxA.request.post(doneReq.url, { headers: h, data: doneBody, maxRedirects: 0 });
  eq(sql(`select done_at is not null from reminder where id='${open}'`), "t", "the owner's own replay marks it done");
});
await step("B cannot see A's reminders on the tracker or A's application page", async () => {
  await pageB.goto(`${BASE}/tracker`);
  lacks(await pageB.content(), "RemCo", "leak");
  await pageB.goto(`${BASE}/tracker/${APP}`);
  await pageB.getByText(/could not be found|404/i).first().waitFor();
});

console.log("== Look and feel");
await step("dark mode and a 390px phone: no sideways scrolling, Due panel readable", async () => {
  addSql(uidA, APP, -1, "dark overdue note with a fairly long text so that it has to wrap on a small phone screen properly");
  const dark = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "dark", storageState: await ctxA.storageState(), timezoneId: "UTC" });
  const p = await dark.newPage(); watch(p, "dark");
  await p.goto(`${BASE}/tracker`); await due(p).waitFor();
  await p.screenshot({ path: join(SHOTS, "rm02-due-dark.png"), fullPage: true });
  await dark.close();
  const m = await browser.newContext({ viewport: { width: 390, height: 800 }, storageState: await ctxA.storageState(), timezoneId: "UTC" });
  const mp = await m.newPage(); watch(mp, "mobile");
  for (const [url, shot] of [[`${BASE}/tracker`, "rm03-due-mobile.png"], [`${BASE}/tracker/${APP}`, "rm04-card-mobile.png"]]) {
    await mp.goto(url); await mp.waitForTimeout(300);
    await mp.screenshot({ path: join(SHOTS, shot), fullPage: true });
    const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (overflow > 1) throw new Error(`${shot}: page overflows by ${overflow}px`);
  }
  await m.close();
});
await step("no browser errors for the signed-in user's pages", async () => {
  eq([...new Set(problems.filter((x) => /^\[(A|dark|mobile)\]/.test(x)))].join(" || "), "", "problems");
});

console.log("== Cleanup");
await anon.close();
sql(`delete from "user" where email in ('${A}','${B}')`);
eq(sql(`select (select count(*) from "user")||'|'||(select count(*) from application)||'|'||(select count(*) from reminder)||'|'||(select count(*) from ai_usage)`), "0|0|0|0", "leftovers");
console.log("  PASS  test data removed");
await browser.close();
console.log(`\nbrowser console/page errors: ${problems.length}`);
for (const c of [...new Set(problems)].slice(0, 10)) console.log("  - " + c);
console.log(`RESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
