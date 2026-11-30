// Real-browser end-to-end test of fit analysis.
//   node analysis.mjs fixture   (server started with ANALYZER_FIXTURE=1 AI_MONTHLY_LIMIT=3)
//   node analysis.mjs keywords     (default server, no flag, no API key: the free keyword matcher)
import { execSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const MODE = process.argv[2] ?? "fixture";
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
  catch (e) { console.log(`  FAIL  ${name}\n        ${String(e.message).split("\n")[0].slice(0, 280)}`); fail++; }
}
const eq = (a, b, what) => { if (a !== b) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const has = (t, n, what) => { if (!t.includes(n)) throw new Error(`${what}: "${n}" not found in "${t.replace(/\s+/g, " ").slice(0, 260)}"`); };
const norm = (s) => s.replace(/\s+/g, " ").trim();
async function until(fn, what, ms = 10000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { try { if (await fn()) return; } catch {} await new Promise((r) => setTimeout(r, 150)); }
  throw new Error(`timed out waiting for ${what}`);
}

const POSTING = `Senior Backend Engineer at Acme. We build billing software for small businesses.

Requirements:
- TypeScript and Node.js experience
- PostgreSQL
- Kubernetes
- Docker (nice to have)

Nice to have:
- Rust
`;

const browser = await chromium.launch();
const ts = Date.now();
const emailA = `an.a.${ts}@example.com`, emailB = `an.b.${ts}@example.com`;
const watch = (p, tag) => {
  p.on("pageerror", (e) => problems.push(`[${tag}] pageerror: ${e.message}`));
  p.on("console", (m) => { if (m.type() === "error") problems.push(`[${tag}] console.error: ${m.text().slice(0, 200)}`); });
};
const captured = { last: null };
const capture = (p) => p.on("request", (r) => {
  if (r.method() === "POST" && r.headers()["next-action"]) captured.last = { url: r.url(), headers: r.headers(), body: r.postDataBuffer() };
});
const replay = (ctx, req) => {
  const h = { ...req.headers }; delete h.cookie; delete h["content-length"];
  return ctx.request.post(req.url, { headers: h, data: req.body, maxRedirects: 0 });
};
async function register(page, name, email) {
  await page.goto(`${BASE}/register`);
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/tracker");
}
const userId = (email) => sql(`select id from "user" where email='${email}'`);
const addItem = (uid, { type, title, org = null, skills = [], desc = null, level = null }) =>
  sql(`insert into profile_item (user_id,type,title,organization,skills,description,level) values ('${uid}','${type}','${title}',${org ? `'${org}'` : "null"},'{${skills.join(",")}}',${desc ? `'${desc}'` : "null"},${level ? `'${level}'` : "null"}) returning id`).split("\n")[0];
async function logApp(page, { company, role = "Backend Engineer", posting }) {
  if (!/\/tracker$/.test(page.url())) await page.goto(`${BASE}/tracker`);
  await page.getByRole("button", { name: "Log application" }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Company", { exact: true }).fill(company);
  await dlg.getByLabel("Role", { exact: true }).fill(role);
  if (posting) await dlg.getByLabel("Job posting (optional)").fill(posting);
  await dlg.getByRole("button", { name: "Log application" }).click();
  await dlg.waitFor({ state: "hidden" });
  await page.getByRole("table", { name: "Your applications" }).getByRole("link", { name: company, exact: true }).waitFor();
}
async function openApp(page, company) {
  await page.goto(`${BASE}/tracker`);
  await page.getByRole("table", { name: "Your applications" }).getByRole("link", { name: company, exact: true }).click();
  await page.getByRole("heading", { level: 1, name: company }).waitFor();
}
const card = (page) => page.locator('section[aria-labelledby="fit-title"]');
const usage = (email) => sql(`select count(*) from ai_usage where user_id='${userId(email)}'`);
const appId = (company, email) => sql(`select id from application where company='${company}' and user_id='${userId(email)}'`);

const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light" });
const page = await ctxA.newPage();
watch(page, "A"); capture(page);

if (MODE === "keywords") {
  console.log("== Fit analysis (keyword matcher, no API key, free)");
  const KW_POSTING = `Backend Engineer at Acme. We build billing software for small businesses.

Requirements:
- Go
- PostgreSQL
- Docker
- Kubernetes

Nice to have:
- RabbitMQ
`;
  const uidA0 = (await (async () => { await register(page, "Ada Lovelace", emailA); return userId(emailA); })());
  const goItem = addItem(uidA0, { type: "skill", title: "Go", level: "advanced" });
  const beItem = addItem(uidA0, { type: "experience", title: "Backend Engineer", org: "Acme", skills: ["PostgreSQL"], desc: "Built the billing API." });
  const dkItem = addItem(uidA0, { type: "skill", title: "Docker", level: "beginner" });

  await step("log applications: a technical posting, a data-entry posting, a one-technology posting, a too-short posting", async () => {
    await logApp(page, { company: "Acme", posting: KW_POSTING });
    await logApp(page, { company: "DataEntry", role: "Data Entry Clerk", posting: "We need a careful person for data entry. Requirements:\n- Attention to detail\n- Good communication\n- Fast typing\n- Reliable and punctual\nYou will enter customer records all day and check them for mistakes before they are filed." });
    await logApp(page, { company: "OneTech", posting: "Support engineer. Requirements:\n- Excellent written English\n- Customer empathy\n- Some SQL knowledge\n- Willingness to work shifts and learn our internal tools quickly." });
    await logApp(page, { company: "Short", posting: "Looking for a developer. Apply now." });
  });
  await step("before analysing: the keyword invitation and a 'Check fit' button (not 'Analyze fit')", async () => {
    // Catches: the old AI wording or a missing button on a key-free server.
    await openApp(page, "Acme");
    const t = norm(await card(page).innerText());
    has(t, "Compares the technologies named in the posting with your profile", "invitation");
    await card(page).getByRole("button", { name: "Check fit", exact: true }).waitFor();
    eq(await card(page).getByRole("button", { name: "Analyze fit" }).count(), 0, "Analyze fit button");
    eq(t.includes("isn't switched on"), false, "must not claim to be switched off");
  });
  await step("Check fit: score, 'Keyword match' label, explanation line, Re-check button", async () => {
    // Catches: the free analyser not running at all without an API key, or not labelled.
    captured.last = null;
    await card(page).getByRole("button", { name: "Check fit" }).click();
    await card(page).getByText(/\d+%/).first().waitFor();
    const t = norm(await card(page).innerText());
    has(t, "Keyword match · Analysed", "label");
    has(t, "Years of experience, degrees and spoken languages aren't checked", "explanation");
    await card(page).getByRole("button", { name: "Re-check", exact: true }).waitFor();
    eq(await card(page).getByRole("button", { name: "Re-analyze" }).count(), 0, "Re-analyze button");
    has(t, "2 of 5 covered", "Go and PostgreSQL met"); has(t, "1 partly", "Docker is beginner"); has(t, "2 missing (1 must-have)", "missing");
  });
  const checkReq = captured.last;
  await step("Covered / Partly covered / Missing hold the right technologies, must-haves before nice-to-haves", async () => {
    // Catches: wrong grouping, wrong importance, a profile entry matched to the wrong technology.
    const sec = async (title) => norm(await card(page).locator("h3", { hasText: new RegExp("^" + title) }).locator("xpath=..").innerText());
    const covered = await sec("Covered");
    has(covered, "Go Must-have", "go"); has(covered, "PostgreSQL Must-have", "postgres");
    has(covered, "Backend Engineer", "evidence chip for PostgreSQL");
    eq(covered.includes("Docker"), false, "a beginner skill is only partial");
    const partial = await sec("Partly covered");
    has(partial, "Docker Must-have", "docker partial");
    const missing = await sec("Missing");
    has(missing, "Kubernetes Must-have", "kubernetes"); has(missing, "RabbitMQ Nice to have", "rabbitmq");
    if (missing.indexOf("Kubernetes") > missing.indexOf("RabbitMQ")) throw new Error("must-have should come before nice-to-have");
    has(missing, "Only add something to your profile if it's true", "honesty hint");
    eq(missing.includes("Go Must"), false, "Go must not be missing");
    await page.screenshot({ path: join(SHOTS, "a05-keywords.png"), fullPage: true });
  });
  await step("stored: model keywords-v1, a 64-char hash, the application's fit_score, evidence ids are real, NO ai_usage row", async () => {
    // Catches: a free analysis being billed against the monthly AI limit, evidence pointing at foreign ids.
    const id = appId("Acme", emailA);
    const row = sql(`select score||'|'||model||'|'||length(inputs_hash) from job_analysis where application_id='${id}'`);
    has(row, "|keywords-v1|64", "analysis row");
    const score = row.split("|")[0];
    eq(sql(`select fit_score from application where id='${id}'`), score, "fit_score");
    eq((await card(page).innerText()).includes(score + "%"), true, "score shown");
    eq(usage(emailA), "0", "ai_usage rows");
    const reqs = JSON.parse(sql(`select requirements::text from job_analysis where application_id='${id}'`));
    eq(reqs.map((r) => r.text).sort().join(","), "Docker,Go,Kubernetes,PostgreSQL,RabbitMQ", "requirements");
    const ids = new Set([goItem, beItem, dkItem]);
    for (const r of reqs) for (const pid of r.profileItemIds) if (!ids.has(pid)) throw new Error("evidence id is not a real profile entry");
    eq(reqs.filter((r) => r.match === "missing").every((r) => r.profileItemIds.length === 0), true, "missing has no evidence");
  });
  await step("the tracker list shows the fit", async () => {
    await page.goto(`${BASE}/tracker`);
    const row = page.getByRole("table", { name: "Your applications" }).locator("tbody tr").filter({ hasText: "Acme" });
    has(norm(await row.innerText()), "%", "fit column");
  });
  await step("Re-check with nothing changed reports 'Already up to date' and changes nothing", async () => {
    // Catches: re-running (and re-writing) an analysis whose inputs did not change.
    await openApp(page, "Acme");
    const before = sql(`select created_at::text from job_analysis where application_id='${appId("Acme", emailA)}'`);
    await card(page).getByRole("button", { name: "Re-check" }).click();
    await card(page).getByText("Already up to date").waitFor();
    eq(sql(`select created_at::text from job_analysis where application_id='${appId("Acme", emailA)}'`), before, "analysis rewritten");
    eq(usage(emailA), "0", "usage");
  });
  await step("changing the profile marks it out of date; Re-check says 'Re-check to refresh it' and then improves the score", async () => {
    // Catches: a stale analysis shown as current, or a re-check that does not pick up new profile entries.
    const id = appId("Acme", emailA);
    const oldScore = Number(sql(`select score from job_analysis where application_id='${id}'`));
    addItem(userId(emailA), { type: "skill", title: "Kubernetes", level: "advanced" });
    await page.reload();
    const note = card(page).getByRole("status").filter({ hasText: "may be out of date" });
    await note.waitFor();
    has(norm(await note.innerText()), "Re-check to refresh it", "stale hint");
    await card(page).getByRole("button", { name: "Re-check" }).click();
    await card(page).getByText("may be out of date").waitFor({ state: "detached" });
    await until(() => Number(sql(`select score from job_analysis where application_id='${id}'`)) > oldScore, "a higher score");
    eq(sql(`select (select count(*) from job_analysis where application_id='${id}')`), "1", "one analysis row per application");
    eq(usage(emailA), "0", "usage");
    has(norm(await card(page).locator("h3", { hasText: /^Covered/ }).locator("xpath=..").innerText()), "Kubernetes", "now covered");
  });
  await step("a posting naming fewer than 3 technologies: the 'Not enough technical requirements' error with the count, no score, nothing stored", async () => {
    // Catches: scoring a posting from one or two keywords (a misleading 100% or 0%).
    await openApp(page, "DataEntry");
    await card(page).getByRole("button", { name: "Check fit" }).click();
    const alert = card(page).getByRole("alert").filter({ hasText: "Not enough technical requirements in this posting to score it (found 0)" });
    await alert.waitFor();
    has(norm(await alert.innerText()), "Keyword matching only recognises named technologies.", "explanation");
    eq(await card(page).getByText(/\d+%/).count(), 0, "no score");
    const id = appId("DataEntry", emailA);
    eq(sql(`select count(*) from job_analysis where application_id='${id}'`), "0", "nothing stored");
    eq(sql(`select coalesce(fit_score::text,'none') from application where id='${id}'`), "none", "fit_score untouched");
    await openApp(page, "OneTech");
    await card(page).getByRole("button", { name: "Check fit" }).click();
    await card(page).getByRole("alert").filter({ hasText: "(found 1)" }).waitFor();
    eq(sql(`select count(*) from job_analysis where application_id='${appId("OneTech", emailA)}'`), "0", "nothing stored");
    eq(usage(emailA), "0", "usage");
  });
  await step("a too-short posting is still refused", async () => {
    await openApp(page, "Short");
    await card(page).getByRole("button", { name: "Check fit" }).click();
    await card(page).getByRole("alert").first().waitFor();
    eq(sql(`select count(*) from job_analysis where application_id='${appId("Short", emailA)}'`), "0", "nothing stored");
  });
  await step("double-clicking Check fit makes one analysis row and no usage", async () => {
    // Catches: a race that stores two rows for one application.
    await logApp(page, { company: "Twice", posting: KW_POSTING });
    await openApp(page, "Twice");
    await card(page).getByRole("button", { name: "Check fit" }).dblclick();
    await card(page).getByText(/\d+%/).first().waitFor();
    eq(sql(`select count(*) from job_analysis where application_id='${appId("Twice", emailA)}'`), "1", "rows");
    eq(usage(emailA), "0", "usage");
  });
  await step("the Skills Gap page counts a missing technology from a keyword analysis", async () => {
    // Catches: keyword analyses not feeding /skills.
    await page.goto(`${BASE}/skills`);
    await page.getByRole("table").waitFor();
    const t = norm(await page.locator("main, body").first().innerText());
    has(t, "RabbitMQ", "missing technology on /skills");
    has(t, "Based on 2 analysed applications", "count");
  });

  console.log("== Isolation (keywords)");
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pageB = await ctxB.newPage();
  watch(pageB, "B");
  await step("user B, with an empty profile, is told to add entries; no usage, nothing stored", async () => {
    await register(pageB, "Bob", emailB);
    await logApp(pageB, { company: "Bobco", posting: KW_POSTING });
    await openApp(pageB, "Bobco");
    await card(pageB).getByRole("button", { name: "Check fit" }).click();
    await card(pageB).getByRole("alert").filter({ hasText: "Add some entries to your profile" }).waitFor();
    eq(usage(emailB), "0", "usage");
    eq(sql(`select count(*) from job_analysis where application_id='${appId("Bobco", emailB)}'`), "0", "analysis");
  });
  await step("B replaying A's check request is refused: A's analysis and B's data are untouched", async () => {
    const before = sql(`select score||'|'||created_at::text from job_analysis where application_id='${appId("Acme", emailA)}'`);
    const res = await replay(ctxB, checkReq);
    has(await res.text(), "Application not found", "response");
    eq(sql(`select score||'|'||created_at::text from job_analysis where application_id='${appId("Acme", emailA)}'`), before, "A's analysis");
    eq(sql(`select count(*) from job_analysis j join application a on a.id=j.application_id where a.user_id='${userId(emailB)}'`), "0", "B analyses");
  });
  await step("an anonymous replay changes nothing", async () => {
    const anon = await browser.newContext();
    const before = sql(`select count(*) from job_analysis`);
    await replay(anon, checkReq);
    eq(sql(`select count(*) from job_analysis`), before, "analyses"); await anon.close();
  });
  await step("B cannot open A's application page and sees none of its analysis", async () => {
    await pageB.goto(`${BASE}/tracker/${appId("Acme", emailA)}`);
    await pageB.getByText(/could not be found|404/i).first().waitFor();
    const html = await pageB.content();
    for (const n of ["Kubernetes", "Fit analysis", "Keyword match", "RabbitMQ"]) if (html.includes(n)) throw new Error("leaked " + n);
  });
  await step("B's own export holds none of A's application or analysis", async () => {
    const res = await ctxB.request.get(`${BASE}/api/export`);
    const txt = await res.text();
    eq(res.status(), 200, "export status");
    for (const n of ["Ada Lovelace", "keywords-v1", "Kubernetes Must", "DataEntry"]) if (txt.includes(n)) throw new Error("export leaks " + n);
    has(txt, "Bobco", "B's own application");
  });
  await ctxB.close();

  console.log("== Look and feel");
  await step("dark mode and a phone screen", async () => {
    const dark = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "dark", storageState: await ctxA.storageState() });
    const p = await dark.newPage(); watch(p, "dark");
    await openApp(p, "Acme");
    await card(p).getByText(/\d+%/).first().waitFor();
    await p.screenshot({ path: join(SHOTS, "a06-keywords-dark.png"), fullPage: true });
    await dark.close();
    const m = await browser.newContext({ viewport: { width: 390, height: 800 }, storageState: await ctxA.storageState() });
    const mp = await m.newPage(); watch(mp, "mobile");
    await openApp(mp, "Acme");
    await card(mp).getByText(/\d+%/).first().waitFor();
    const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (overflow > 1) throw new Error(`page overflows by ${overflow}px`);
    await m.close();
  });
} else {
  console.log("== Fit analysis (fixture analyser, limit 3 per month)");
  const uidA0 = (await (async () => { await register(page, "Ada Lovelace", emailA); return userId(emailA); })());
  const be = addItem(uidA0, { type: "experience", title: "Backend Engineer", org: "Acme", skills: ["TypeScript", "Node.js", "PostgreSQL"], desc: "Built the billing API." });
  const dk = addItem(uidA0, { type: "skill", title: "Docker", level: "intermediate" });

  await step("log applications: one with a posting, one without, one with a too-short posting", async () => {
    await logApp(page, { company: "Acme", posting: POSTING });
    await logApp(page, { company: "NoPost" });
    await logApp(page, { company: "Short", posting: "Looking for a developer. Apply now." });
  });
  await step("no posting: the card says so and offers no button", async () => {
    await openApp(page, "NoPost");
    has(norm(await card(page).innerText()), "Add the job posting", "hint");
    eq(await card(page).getByRole("button").count(), 0, "buttons");
  });
  await step("a too-short posting is refused with a clear message (and costs nothing)", async () => {
    await openApp(page, "Short");
    await card(page).getByRole("button", { name: "Analyze fit" }).click();
    await card(page).getByRole("alert").filter({ hasText: "full job posting" }).waitFor();
    eq(usage(emailA), "0", "usage");
  });

  await openApp(page, "Acme");
  await step("before analysing: the invitation and an enabled button", async () => {
    has(norm(await card(page).innerText()), "Compare this posting with your profile", "invitation");
    await page.screenshot({ path: join(SHOTS, "a01-before.png"), fullPage: true });
  });
  await step("analyse: 64%, moderate fit, the right counts", async () => {
    captured.last = null;
    await card(page).getByRole("button", { name: "Analyze fit" }).click();
    await card(page).getByText("64%").waitFor();
    const t = norm(await card(page).innerText());
    has(t, "Moderate fit", "band"); has(t, "3 of 5 covered", "covered"); has(t, "2 missing (1 must-have)", "missing");
    has(t, "Re-analyze", "button label");
  });
  const analyzeReq = captured.last;
  await step("requirements are grouped Missing / Covered, must-haves first, with the matching profile entries", async () => {
    const missing = card(page).locator("h3", { hasText: "Missing" }).locator("xpath=..");
    const mt = norm(await missing.innerText());
    has(mt, "Kubernetes Must-have", "kubernetes"); has(mt, "Rust Nice to have", "rust");
    if (mt.indexOf("Kubernetes") > mt.indexOf("Rust")) throw new Error("must-have should come before nice-to-have");
    has(mt, "Only add something to your profile if it's true", "honesty hint");
    const covered = norm(await card(page).locator("h3", { hasText: "Covered" }).locator("xpath=..").innerText());
    has(covered, "TypeScript and Node.js experience", "ts"); has(covered, "Backend Engineer", "evidence chip"); has(covered, "Docker", "docker");
    await card(page).getByRole("link", { name: "Backend Engineer" }).first().waitFor();
    await page.screenshot({ path: join(SHOTS, "a02-analysed-light.png"), fullPage: true });
  });
  await step("stored: score, model, a 64-char input hash, the application's fit, one usage row", async () => {
    const id = appId("Acme", emailA);
    eq(sql(`select score||'|'||model||'|'||length(inputs_hash) from job_analysis where application_id='${id}'`), "64|fixture|64", "analysis row");
    eq(sql(`select fit_score from application where id='${id}'`), "64", "fit_score");
    eq(usage(emailA), "1", "usage");
    const reqs = JSON.parse(sql(`select requirements::text from job_analysis where application_id='${id}'`));
    const ids = new Set([be, dk]);
    for (const r of reqs) for (const pid of r.profileItemIds) if (!ids.has(pid)) throw new Error("evidence id is not a real profile entry");
    eq(reqs.filter((r) => r.match === "missing").every((r) => r.profileItemIds.length === 0), true, "missing has no evidence");
  });
  await step("the tracker list shows the fit", async () => {
    await page.goto(`${BASE}/tracker`);
    const row = page.getByRole("table", { name: "Your applications" }).locator("tbody tr").filter({ hasText: "Acme" });
    has(norm(await row.innerText()), "64%", "fit column");
  });
  await step("re-analysing unchanged inputs reuses the result and costs nothing", async () => {
    await openApp(page, "Acme");
    await card(page).getByRole("button", { name: "Re-analyze" }).click();
    await card(page).getByText("Already up to date").waitFor();
    eq(usage(emailA), "1", "usage");
  });
  await step("changing the profile marks the analysis as out of date", async () => {
    addItem(userId(emailA), { type: "skill", title: "Kubernetes", level: "beginner" });
    await page.reload();
    await card(page).getByText("may be out of date").waitFor();
  });
  await step("re-analyse after the change: 91%, strong fit, stale notice gone, usage 2", async () => {
    await card(page).getByRole("button", { name: "Re-analyze" }).click();
    await card(page).getByText("91%").waitFor();
    has(norm(await card(page).innerText()), "Strong fit", "band");
    eq(await card(page).getByText("may be out of date").count(), 0, "stale notice");
    eq(usage(emailA), "2", "usage");
    eq(sql(`select fit_score from application where id='${appId("Acme", emailA)}'`), "91", "fit_score");
  });
  await step("a posting with no requirement bullets is refused and costs nothing (usage stays 2)", async () => {
    await logApp(page, { company: "Prose", posting: "We are a friendly company looking for a great person to join our team and build amazing things together with us every day." });
    await openApp(page, "Prose");
    await card(page).getByRole("button", { name: "Analyze fit" }).click();
    await card(page).getByRole("alert").filter({ hasText: "Couldn't find any requirements" }).waitFor();
    eq(usage(emailA), "2", "usage unchanged");
  });
  await step("editing the posting marks it out of date; re-analysing counts as use 3", async () => {
    await openApp(page, "Acme");
    await page.getByRole("button", { name: "Edit" }).click();
    const dlg = page.getByRole("dialog");
    const area = dlg.getByLabel("Job posting (optional)");
    await area.fill(POSTING + "- Go\n");
    await dlg.getByRole("button", { name: "Save changes" }).click();
    await dlg.waitFor({ state: "hidden" });
    await card(page).getByText("may be out of date").waitFor();
    await card(page).getByRole("button", { name: "Re-analyze" }).click();
    await page.waitForFunction(() => document.body.innerText.includes("covered") && !document.body.innerText.includes("may be out of date"));
    eq(usage(emailA), "3", "usage");
  });
  await step("the monthly limit stops a 4th analysis and says when it resets", async () => {
    await logApp(page, { company: "Limit", posting: POSTING });
    await openApp(page, "Limit");
    await card(page).getByRole("button", { name: "Analyze fit" }).click();
    await card(page).getByRole("alert").filter({ hasText: "used this month's 3 analyses" }).waitFor();
    eq(usage(emailA), "3", "usage unchanged");
    eq(sql(`select count(*) from job_analysis where application_id='${appId("Limit", emailA)}'`), "0", "no analysis saved");
  });
  await step("an analysis from earlier is still readable after the limit is reached", async () => {
    await openApp(page, "Acme");
    await card(page).getByText(/\d+%/).first().waitFor();
  });

  console.log("== Isolation");
  const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pageB = await ctxB.newPage();
  watch(pageB, "B");
  await step("user B, with an empty profile, cannot analyse and is told to add entries", async () => {
    await register(pageB, "Bob", emailB);
    await logApp(pageB, { company: "Bobco", posting: POSTING });
    await openApp(pageB, "Bobco");
    await card(pageB).getByRole("button", { name: "Analyze fit" }).click();
    await card(pageB).getByRole("alert").filter({ hasText: "Add some entries to your profile" }).waitFor();
    eq(usage(emailB), "0", "usage");
  });
  await step("B replaying A's analyze request is refused: A's data and B's usage are untouched", async () => {
    const before = sql(`select score||'|'||created_at::text from job_analysis where application_id='${appId("Acme", emailA)}'`);
    const res = await replay(ctxB, analyzeReq);
    has(await res.text(), "Application not found", "response");
    eq(sql(`select score||'|'||created_at::text from job_analysis where application_id='${appId("Acme", emailA)}'`), before, "A's analysis");
    eq(usage(emailB), "0", "B usage");
  });
  await step("an anonymous replay changes nothing", async () => {
    const anon = await browser.newContext();
    const before = usage(emailA);
    await replay(anon, analyzeReq);
    eq(usage(emailA), before, "usage"); await anon.close();
  });
  await step("B cannot open A's application page and sees none of its analysis", async () => {
    await pageB.goto(`${BASE}/tracker/${appId("Acme", emailA)}`);
    await pageB.getByText(/could not be found|404/i).first().waitFor();
    const html = await pageB.content();
    for (const n of ["Kubernetes", "Fit analysis", "91%"]) if (html.includes(n)) throw new Error("leaked " + n);
  });

  console.log("== Timestamps are all UTC");
  await step("DB defaults and app-written dates agree: updated_at is never before created_at, and everything is within minutes of real UTC", async () => {
    const uid = userId(emailA);
    eq(sql(`select count(*) from application where user_id='${uid}' and updated_at < created_at`), "0", "updated before created");
    eq(sql(`select count(*) from application where user_id='${uid}' and abs(extract(epoch from (created_at - (now() at time zone 'utc')))) > 600`), "0", "created_at (DB default) far from UTC");
    eq(sql(`select count(*) from job_analysis j join application a on a.id=j.application_id where a.user_id='${uid}' and abs(extract(epoch from (j.created_at - (now() at time zone 'utc')))) > 600`), "0", "analysis created_at far from UTC");
  });

  console.log("== Look and feel");
  await step("dark mode and a phone screen", async () => {
    const dark = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "dark", storageState: await ctxA.storageState() });
    const p = await dark.newPage(); watch(p, "dark");
    await openApp(p, "Acme");
    await card(p).getByText(/\d+%/).first().waitFor();
    await p.screenshot({ path: join(SHOTS, "a03-analysed-dark.png"), fullPage: true });
    await dark.close();
    const m = await browser.newContext({ viewport: { width: 390, height: 800 }, storageState: await ctxA.storageState() });
    const mp = await m.newPage(); watch(mp, "mobile");
    await openApp(mp, "Acme");
    await card(mp).getByText(/\d+%/).first().waitFor();
    await mp.screenshot({ path: join(SHOTS, "a04-analysed-mobile.png"), fullPage: true });
    const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (overflow > 1) throw new Error(`page overflows by ${overflow}px`);
    await m.close();
  });
}

console.log("== Cleanup");
sql(`delete from "user" where email in ('${emailA}','${emailB}')`);
eq(sql(`select (select count(*) from "user")||'|'||(select count(*) from application)||'|'||(select count(*) from job_analysis)||'|'||(select count(*) from ai_usage)||'|'||(select count(*) from profile_item)`), "0|0|0|0|0", "leftovers");
console.log("  PASS  test data removed");
await browser.close();
console.log(`\nbrowser console/page errors: ${problems.length}`);
for (const c of [...new Set(problems)].slice(0, 10)) console.log("  - " + c);
console.log(`RESULT (${MODE}): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
