// Real-browser end-to-end test of the Skills Gap page (plan-v1 B1/F1). Default server (no fixture):
// analyses are seeded by SQL with the model the default server runs ("keywords-v1"): a row from another
// analyser counts as out of date there, which would trip the "no stale notice at baseline" check.
//   node tests/e2e/skills.mjs
import { createHash } from "node:crypto";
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
const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light" });
const pageA = await ctxA.newPage(); watch(pageA, "A");
const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const pageB = await ctxB.newPage(); watch(pageB, "B");
const A = email("a"), B = email("b");
await register(pageA, "Sam Skills", A);
await register(pageB, "Bob Skills", B);
const uidA = userId(A), uidB = userId(B);
const itemA = sql(`insert into profile_item (user_id,type,title) values ('${uidA}','skill','Seeded Skill') returning id`).split("\n")[0];
const itemB = sql(`insert into profile_item (user_id,type,title) values ('${uidB}','skill','Seeded Skill B') returning id`).split("\n")[0];
/** The same fingerprint the app stores in job_analysis.inputs_hash (src/lib/analysis.ts hashInputs), for one bare skill entry. */
const hashFor = (posting, id, type, title) =>
  createHash("sha256").update(JSON.stringify({ postingText: posting.trim(), stable: [[id, type, title, null, null, null, false, null, [], null]] })).digest("hex");
const req = (text, importance, match) => ({ text, importance, match, profileItemIds: [] });
const addApp = (uid, company, posting, reqs, itemId, title) => {
  const id = sql(`insert into application (user_id,company,role,posting_text) values ('${uid}','${company}','Backend Engineer','${posting}') returning id`).split("\n")[0];
  sql(`insert into job_analysis (application_id,requirements,score,model,inputs_hash) values ('${id}','${JSON.stringify(reqs)}','40','keywords-v1','${hashFor(posting, itemId, "skill", title)}')`);
  return id;
};
const skills = (p) => p.goto(`${BASE}/skills`);
const body_ = async (p) => norm(await p.locator("main, body").first().innerText());

console.log("== Empty state");
await step("with no analyses the page explains itself and links to the tracker", async () => {
  // Catches: an empty chart or a crash with no data.
  await skills(pageA);
  await pageA.getByRole("heading", { name: "Nothing to compare yet" }).waitFor();
  await pageA.getByRole("link", { name: "Go to the Job Tracker" }).waitFor();
  eq(await pageA.locator("table").count(), 0, "tables");
  await pageA.screenshot({ path: join(SHOTS, "sk01-empty.png"), fullPage: true });
});

console.log("== Computed gaps");
const a1 = addApp(uidA, "SkillCo1", "Posting one, we want TypeScript", [req("TypeScript", "must", "missing"), req("Kubernetes", "nice", "missing"), req("Docker", "must", "met")], itemA, "Seeded Skill");
const a2 = addApp(uidA, "SkillCo2", "Posting two", [req("typescript.", "nice", "partial"), req("Kubernetes", "must", "missing")], itemA, "Seeded Skill");
const a3 = addApp(uidA, "SkillCo3", "Posting three", [req("  TypeScript ", "nice", "missing"), req("Terraform", "nice", "met")], itemA, "Seeded Skill");
addApp(uidB, "BobSkillCo", "Bob posting", [req("Haskell", "must", "missing"), req("TypeScript", "must", "missing")], itemB, "Seeded Skill B");
const table = (p) => p.getByRole("table");
const rowOf = (p, name) => table(p).locator("tbody tr").filter({ has: p.getByRole("rowheader", { name, exact: true }) });
const cells = async (r) => (await r.locator("td").allInnerTexts()).map(norm);
await step("'TypeScript' and 'typescript.' form one group: must weighs over nice, met requirements are absent, most wanted first", async () => {
  // Catches: grouping that is case or punctuation sensitive, met requirements counted as gaps, wrong weighting or order.
  await skills(pageA);
  await table(pageA).waitFor();
  const names = await table(pageA).locator("tbody th").allInnerTexts();
  eq(names.map(norm).join("|"), "TypeScript|Kubernetes", "groups, in weight order (4.5 before 4)");
  const ts = await cells(rowOf(pageA, "TypeScript"));
  eq(ts.slice(0, 4).join("|"), "1|2|2|1", "TypeScript Must|Nice|Missing|Partial");
  const k = await cells(rowOf(pageA, "Kubernetes"));
  eq(k.slice(0, 4).join("|"), "1|1|2|0", "Kubernetes Must|Nice|Missing|Partial");
  const t = await body_(pageA);
  for (const met of ["Docker", "Terraform"]) lacks(t, met, "met requirement");
  eq(await pageA.getByText(/analysed applications|analysed application/).count() > 0, true, "count sentence");
  has(t, "Based on 3 analysed applications", "count");
  lacks(t, "out of date", "no stale notice at baseline");
});
await step("table rows link to the applications that ask for each requirement", async () => {
  // Catches: links to the wrong application, or an application listed twice.
  const links = (name) => rowOf(pageA, name).locator("td").last().getByRole("link");
  const ts = await links("TypeScript").evaluateAll((as) => as.map((a) => [a.getAttribute("href"), a.textContent.trim()]));
  eq(JSON.stringify(ts.map((x) => x[0]).sort()), JSON.stringify([`/tracker/${a1}`, `/tracker/${a2}`, `/tracker/${a3}`].sort()), "TypeScript links");
  eq(ts[0][0], `/tracker/${a1}`, "the must-have application comes first");
  has(ts[0][1], "SkillCo1", "link text");
  const ks = await links("Kubernetes").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  eq(JSON.stringify(ks.sort()), JSON.stringify([`/tracker/${a1}`, `/tracker/${a2}`].sort()), "Kubernetes links");
  await links("Kubernetes").first().click();
  await pageA.waitForURL(/\/tracker\/[0-9a-f-]{36}$/);
});
await step("the chart has a text alternative: every bar row names the requirement and its numbers, and the table carries every value", async () => {
  // Catches: information available only as bar length or colour.
  await skills(pageA);
  const fig = pageA.locator("figure");
  const cap = norm(await fig.locator("figcaption").innerText());
  has(cap, "gaps by weight", "caption");
  const rows = (await fig.locator("li").allInnerTexts()).map(norm);
  eq(rows.length, 2, "chart rows");
  has(rows[0], "TypeScript", "row 1"); has(rows[0], "1 must", "row 1 must"); has(rows[0], "2 nice", "row 1 nice"); has(rows[0], "weight 4.5", "row 1 weight");
  has(rows[1], "Kubernetes", "row 2"); has(rows[1], "weight 4", "row 2 weight");
  eq(await fig.locator("[aria-hidden] [style*='width']").count() > 0 || (await fig.locator("[aria-hidden]").count()) > 0, true, "bars are decorative (aria-hidden)");
  eq(await pageA.locator("details[open] table").count(), 1, "the table is open and visible by default");
});
await step("only the user's own analyses are counted: B's 'Haskell' never appears for A, and B's TypeScript is not added to A's counts", async () => {
  // Catches: a missing user filter in the aggregation (cross-user leak).
  await skills(pageA);
  await table(pageA).waitFor();
  const html = await pageA.content();
  lacks(html, "Haskell", "B's requirement"); lacks(html, "BobSkillCo", "B's application");
  eq((await cells(rowOf(pageA, "TypeScript")))[0], "1", "TypeScript must count");
  await skills(pageB);
  await table(pageB).waitFor();
  const tb = await body_(pageB);
  has(tb, "Haskell", "B sees their own"); lacks(tb, "SkillCo1", "A's application"); has(tb, "Based on 1 analysed application", "B count");
});
await step("a profile change shows the out-of-date notice with the right count", async () => {
  // Catches: gaps silently shown as current after the profile changed.
  sql(`update profile_item set title='Seeded Skill renamed' where id='${itemA}'`);
  await skills(pageA);
  await pageA.getByRole("status").filter({ hasText: "out of date" }).waitFor();
  has(norm(await pageA.getByRole("status").filter({ hasText: "out of date" }).innerText()), "3 analyses are out of date", "count");
  sql(`update profile_item set title='Seeded Skill' where id='${itemA}'`);
});
await step("when the profile meets everything, a 'No gaps' message replaces the chart", async () => {
  const c = await browser.newContext(); const p = await c.newPage();
  const mail = email("c"); await register(p, "Cleo Complete", mail);
  const uid = userId(mail);
  const it = sql(`insert into profile_item (user_id,type,title) values ('${uid}','skill','Seeded Skill C') returning id`).split("\n")[0];
  addApp(uid, "AllMet", "All met posting", [req("TypeScript", "must", "met")], it, "Seeded Skill C");
  await skills(p);
  await p.getByText("No gaps").waitFor();
  eq(await p.locator("table").count(), 0, "no table");
  await c.close();
  sql(`delete from "user" where email='${mail}'`);
});

console.log("== Look and feel");
await step("dark mode and a 390px phone: the page does not scroll sideways (the table may scroll inside its box)", async () => {
  // Catches: a wide table pushing the whole page sideways on phones; unreadable dark styling.
  const dark = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "dark", storageState: await ctxA.storageState() });
  const p = await dark.newPage(); watch(p, "dark");
  await skills(p); await table(p).waitFor();
  await p.screenshot({ path: join(SHOTS, "sk02-dark.png"), fullPage: true });
  await dark.close();
  const m = await browser.newContext({ viewport: { width: 390, height: 800 }, storageState: await ctxA.storageState() });
  const mp = await m.newPage(); watch(mp, "mobile");
  await skills(mp); await table(mp).waitFor();
  await mp.screenshot({ path: join(SHOTS, "sk03-mobile.png"), fullPage: true });
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (overflow > 1) throw new Error(`page overflows by ${overflow}px`);
  await m.close();
});
await step("signed-out visitors are sent to /login", async () => {
  const c = await browser.newContext(); const p = await c.newPage();
  await p.goto(`${BASE}/skills`); await p.waitForURL(/\/login/); await c.close();
});
await step("no browser errors on the Skills Gap page", async () => {
  eq([...new Set(problems.filter((x) => /^\[(A|dark|mobile)\]/.test(x)))].join(" || "), "", "problems");
});

console.log("== Cleanup");
sql(`delete from "user" where email in ('${A}','${B}')`);
eq(sql(`select (select count(*) from "user")||'|'||(select count(*) from application)||'|'||(select count(*) from job_analysis)||'|'||(select count(*) from profile_item)`), "0|0|0|0", "leftovers");
console.log("  PASS  test data removed");
await browser.close();
console.log(`\nbrowser console/page errors: ${problems.length}`);
for (const c of [...new Set(problems)].slice(0, 10)) console.log("  - " + c);
console.log(`RESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
