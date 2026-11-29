// Real-browser end-to-end test of the tailored CV (build step 5, task T4).
//   node tests/e2e/cv.mjs off       (default server, no fixture: rewording is switched off)
//   node tests/e2e/cv.mjs fixture   (server started with ANALYZER_FIXTURE=1 AI_MONTHLY_LIMIT=3)
//
// Promises under test: nothing fabricated reaches a CV, and no user can touch another user's CV.
// Every step says, in a comment, which bug it would catch.
import { execSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const MODE = process.argv[2] ?? "off";
if (MODE !== "off" && MODE !== "fixture") throw new Error(`mode must be "off" or "fixture", got "${MODE}"`);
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
const deepEq = (a, b, what) => eq(JSON.stringify(a), JSON.stringify(b), what);
const has = (t, n, what) => { if (!t.includes(n)) throw new Error(`${what}: "${n}" not found in "${t.replace(/\s+/g, " ").slice(0, 300)}"`); };
const lacks = (t, n, what) => { if (t.includes(n)) throw new Error(`${what}: "${n}" must not be present in "${t.replace(/\s+/g, " ").slice(0, 300)}"`); };
const norm = (s) => s.replace(/\s+/g, " ").trim();
async function until(fn, what, ms = 10000) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < ms) {
    try { const v = await fn(); if (v) return v; } catch (e) { last = e; }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`timed out waiting for ${what}${last ? ": " + last.message : ""}`);
}

const TURKISH = "ğ Ğ ş Ş ı İ ö Ö ü Ü ç Ç";
const TURKISH_CHARS = [..."ğĞşŞıİöÖüÜçÇ"];
const NAME = "Ayşe Çağlar Öztürk";
const POSTING = `Backend Engineer at Acme. We build billing software.

Requirements:
- TypeScript and PostgreSQL experience
- Open source work

Nice to have:
- Data reporting
- Docker
`;

const browser = await chromium.launch();
const ts = Date.now();
const emailA = `cv.a.${ts}@example.com`, emailB = `cv.b.${ts}@example.com`;
const watch = (p, tag) => {
  p.on("pageerror", (e) => problems.push(`[${tag}] pageerror: ${e.message}`));
  p.on("console", (m) => { if (m.type() === "error") problems.push(`[${tag}] console.error: ${m.text().slice(0, 200)}`); });
};
const captured = { last: null };
const capture = (p) => p.on("request", (r) => {
  if (r.method() === "POST" && r.headers()["next-action"]) captured.last = { url: r.url(), headers: r.headers(), body: r.postDataBuffer() };
});
/** Takes the request the last UI action sent (and clears the slot). */
const take = async (cvId) => {
  const r = await until(() => captured.last, "a captured server action");
  captured.last = null;
  return { ...r, cvId };
};
/**
 * Focus a control, wait until the page is not busy with an earlier action (the editor ignores key presses
 * while pending, by design: the control is aria-disabled or disabled), then press the key.
 */
const pressWhenReady = async (loc, key) => {
  await loc.focus();
  await until(async () => (await loc.getAttribute("aria-disabled")) !== "true" && !(await loc.isDisabled()), "the control to be ready (no action pending)", 20000);
  await loc.focus();
  await page.keyboard.press(key);
};
/** A mouse click that waits until no earlier action is pending (pending controls ignore clicks by design). */
const clickReady = async (loc) => {
  await until(async () => (await loc.getAttribute("aria-disabled")) !== "true" && !(await loc.isDisabled()), "the control to be ready (no action pending)", 20000);
  await loc.click();
};
/** Replays a captured server action with another context's cookies, optionally against a different CV id. */
const replay = (ctx, req, swap) => {
  const h = { ...req.headers }; delete h.cookie; delete h["content-length"];
  let body = req.body;
  if (swap) body = Buffer.from(body.toString().split(swap.from).join(swap.to));
  return ctx.request.post(req.url, { headers: h, data: body, maxRedirects: 0 });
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
const addItem = (uid, { type, title, org = null, skills = [], desc = null, level = null, start = null, end = null, current = false }) =>
  sql(`insert into profile_item (user_id,type,title,organization,skills,description,level,start_date,end_date,is_current) values ('${uid}','${type}','${title}',${org ? `'${org}'` : "null"},'{${skills.join(",")}}',${desc ? `'${desc}'` : "null"},${level ? `'${level}'` : "null"},${start ? `'${start}'` : "null"},${end ? `'${end}'` : "null"},${current}) returning id`).split("\n")[0];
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
const appId = (company, email) => sql(`select id from application where company='${company}' and user_id='${userId(email)}'`);
const addAnalysis = (aid, reqs) =>
  sql(`insert into job_analysis (application_id,requirements,score,model,inputs_hash) values ('${aid}','${JSON.stringify(reqs)}','70','fixture','x')`);
const cvUrl = (aid, locale = "en") => `${BASE}/tracker/${aid}/cv?locale=${locale}`;
const cvRow = (aid, locale = "en") => sql(`select id from cv_version where application_id='${aid}' and locale='${locale}'`);
const cvItems = (cid) => JSON.parse(sql(`select items::text from cv_version where id='${cid}'`));
const cvSnapshot = (cid) => sql(`select coalesce((select id::text||status::text||items::text||header::text||updated_at::text||coalesce(approved_at::text,'') from cv_version where id='${cid}'),'(gone)')`);
const inSection = (cid, type) => cvItems(cid).filter((i) => i.type === type).sort((a, b) => a.order - b.order);
const usageRows = (email) => sql(`select count(*) from ai_usage where user_id='${userId(email)}' and kind='cv_rewrite'`);
const preview = (p) => p.locator('article[aria-label="CV preview"]');
const previewText = async (p) => await preview(p).innerText();
const rowChecked = (p, id) => p.locator(`#cv-include-${id}`).isChecked();
const createCv = async (p, aid, locale = "en") => {
  await p.goto(cvUrl(aid, locale));
  await p.getByRole("button", { name: "Create CV" }).click();
  await p.getByText("Draft, not approved yet").waitFor();
};
/** The preview updates after the server round trip, so poll it rather than read it once. */
const previewWait = (p, pred, what) => until(async () => pred(norm(await previewText(p))), what, 8000);
const label = (item) => (item.org ? `${item.title}, ${item.org}` : item.title);

// ---- the fixture data -------------------------------------------------------------------
const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light" });
const page = await ctxA.newPage();
watch(page, "A"); capture(page);
const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const pageB = await ctxB.newPage();
watch(pageB, "B");

console.log(`== Setup (${MODE})`);
await register(page, NAME, emailA);
const uidA = userId(emailA);
const E1 = { type: "experience", title: "Backend Engineer", org: "Çağdaş Yazılım" };
const E2 = { type: "experience", title: "Data Analyst", org: "Beta Analytics" };
const E3 = { type: "experience", title: "Barista", org: "Corner Cafe" };
const P1 = { type: "project", title: "Open Source Tool", org: null };
const ED = { type: "education", title: "BSc Computer Engineering", org: "Orta Doğu Teknik Üniversitesi" };
const ids = {
  e1: addItem(uidA, { ...E1, skills: ["TypeScript", "PostgreSQL"], desc: "Built the billing API. Reduced errors by 40%.", start: "2020-01-01", end: "2022-12-01" }),
  e2: addItem(uidA, { ...E2, desc: `Wrote weekly reports for ${TURKISH} readers.`, start: "2023-02-01", current: true }),
  e3: addItem(uidA, { ...E3, desc: "Served coffee.", start: "2015-01-01", end: "2017-01-01" }),
  p1: addItem(uidA, { ...P1, skills: ["Go"], desc: "A small CLI for log parsing." }),
  ed: addItem(uidA, { ...ED, start: "2012-09-01", end: "2016-06-01" }),
  l1: addItem(uidA, { type: "language", title: "English", level: "C1" }),
  l2: addItem(uidA, { type: "language", title: "Türkçe", level: "native" }),
  sTs: addItem(uidA, { type: "skill", title: "TypeScript", level: "advanced" }),
  sDocker: addItem(uidA, { type: "skill", title: "Docker", level: "intermediate" }),
  sCobol: addItem(uidA, { type: "skill", title: "Cobol", level: "beginner" }),
};
const REQS = [
  { text: "TypeScript and PostgreSQL experience", importance: "must", match: "met", profileItemIds: [ids.e1, ids.sTs] },
  { text: "Open source work", importance: "must", match: "met", profileItemIds: [ids.p1] },
  { text: "Data reporting", importance: "nice", match: "met", profileItemIds: [ids.e2] },
];
await step("setup: contact details on the profile page, applications logged, analysis inserted", async () => {
  await page.goto(`${BASE}/profile`);
  await page.getByLabel("Phone").fill("+90 555 123 45 67");
  await page.getByLabel("Location").fill("İstanbul, Türkiye");
  await page.getByLabel("GitHub").fill("https://github.com/ayse-cv");
  await clickReady(page.getByRole("button", { name: "Save basics" }));
  await page.getByRole("status").filter({ hasText: "Saved" }).waitFor();
  await logApp(page, { company: "Acme", posting: POSTING });
  await logApp(page, { company: "IsoCo" });
  addAnalysis(appId("Acme", emailA), REQS);
  if (MODE === "fixture") {
    await logApp(page, { company: "Reword1", posting: "Platform Engineer role.\n\nRequirements:\n- TypeScript\n- Open source work\n" });
    await logApp(page, { company: "Invent", posting: "Platform Engineer role [fixture:invent]\n\nRequirements:\n- TypeScript\n- Open source work\n" });
    for (const c of ["Reword1", "Invent"]) addAnalysis(appId(c, emailA), [
      { text: "TypeScript", importance: "must", match: "met", profileItemIds: [ids.e1] },
      { text: "Open source work", importance: "must", match: "met", profileItemIds: [ids.p1] },
      { text: "Reporting", importance: "nice", match: "met", profileItemIds: [ids.e2] },
    ]);
  }
});
const ACME = appId("Acme", emailA);
const ISO = appId("IsoCo", emailA);

// ---- 1. selection and ordering ------------------------------------------------------------
console.log("== Draft from an analysed application");
let CV;
await step("[1] the application page links to the CV page; a new EN draft is created from the button", async () => {
  // Catches: no entry point from the application page.
  await page.goto(`${BASE}/tracker/${ACME}`);
  await page.getByRole("link", { name: "Tailored CV" }).click();
  await page.waitForURL(/\/cv/);
  await page.getByRole("heading", { level: 1, name: "Tailored CV" }).waitFor();
  has(norm(await page.locator("#no-cv").innerText()), "No English CV", "heading");
  await page.getByRole("button", { name: "Create CV" }).click();
  await page.getByText("Draft, not approved yet").waitFor();
  CV = cvRow(ACME);
  eq(sql(`select count(*) from cv_version where application_id='${ACME}'`), "1", "rows");
});
await step("[1] included entries are exactly cited + education + languages + named or cited skills (DOM and DB)", async () => {
  // Catches: uncited experience or an unrelated skill leaking into the CV, or education/languages dropped.
  const items = cvItems(CV);
  eq(items.length, 10, "every profile entry appears once");
  const want = { e1: true, e2: true, e3: false, p1: true, ed: true, l1: true, l2: true, sTs: true, sDocker: true, sCobol: false };
  for (const [k, v] of Object.entries(want)) {
    eq(items.find((i) => i.profileItemId === ids[k])?.included, v, `db included ${k}`);
    eq(await rowChecked(page, ids[k]), v, `checkbox ${k}`);
  }
  const t = await previewText(page);
  for (const n of ["Backend Engineer", "Data Analyst", "Open Source Tool", "BSc Computer Engineering", "TypeScript", "Docker", "English", "Türkçe"]) has(t, n, "preview");
  for (const n of ["Barista", "Cobol", "Served coffee"]) lacks(t, n, "preview");
  await page.screenshot({ path: join(SHOTS, "c01-draft.png"), fullPage: true });
});
await step("[1] must-have evidence comes before nice-to-have within a section (even against the profile's own order)", async () => {
  // Catches: sorting by profile order. The profile lists Data Analyst (current job) first.
  deepEq(inSection(CV, "experience").map((i) => i.title), ["Backend Engineer", "Data Analyst", "Barista"], "db order");
  const rows = await page.locator('section[aria-labelledby="cv-section-experience"] li label').allInnerTexts();
  deepEq(rows.map((r) => r.split(" · ")[0].replace(/\s*\((not )?included\)/, "").trim()), ["Backend Engineer", "Data Analyst", "Barista"], "dom order");
  deepEq(inSection(CV, "skill").map((i) => i.title), ["TypeScript", "Docker", "Cobol"], "skills order");
  const t = norm(await previewText(page));
  if (t.indexOf("Backend Engineer") > t.indexOf("Data Analyst")) throw new Error("preview order");
  has(t, NAME, "name"); has(t, "+90 555 123 45 67", "phone"); has(t, "İstanbul, Türkiye", "location"); has(t, "github.com/ayse-cv", "github");
});

// ---- 2. editing -----------------------------------------------------------------------------
console.log("== Editing a draft");
let toggleReq, moveReq, editReq;
await step("[3] toggling an entry off removes it from the preview, persists in the DB and across a reload", async () => {
  // Catches: toggle not saved, or the preview not following the data.
  captured.last = null;
  await clickReady(page.locator(`#cv-include-${ids.e2}`));
  await until(() => !cvItems(CV).find((i) => i.profileItemId === ids.e2).included, "toggle saved");
  toggleReq = await take(CV);
  await previewWait(page, (t) => !t.includes("Data Analyst"), "Data Analyst to leave the preview");
  await page.reload();
  lacks(await previewText(page), "Data Analyst", "preview after reload");
  eq(await rowChecked(page, ids.e2), false, "checkbox after reload");
  has(norm(await page.locator(`#cv-include-${ids.e2}`).locator("xpath=ancestor::li").innerText()), "Left out", "badge");
  await clickReady(page.locator(`#cv-include-${ids.e2}`));
  await until(() => cvItems(CV).find((i) => i.profileItemId === ids.e2).included, "toggle back saved");
  await previewWait(page, (t) => t.includes("Data Analyst"), "Data Analyst back in the preview");
});
await step("[3] Move down / Move up change the order in the preview and the DB and survive a reload", async () => {
  // Catches: move acting on the wrong entry, or only visually.
  captured.last = null;
  await clickReady(page.getByRole("button", { name: "Move down: Backend Engineer, Çağdaş Yazılım", exact: true }));
  await until(() => inSection(CV, "experience")[0].title === "Data Analyst", "move saved");
  moveReq = await take(CV);
  await previewWait(page, (t) => t.indexOf("Data Analyst") < t.indexOf("Backend Engineer"), "the preview to reorder");
  await page.reload();
  deepEq(inSection(CV, "experience").map((i) => i.title), ["Data Analyst", "Backend Engineer", "Barista"], "db");
  const t2 = norm(await previewText(page));
  if (t2.indexOf("Data Analyst") > t2.indexOf("Backend Engineer")) throw new Error("order lost on reload");
  await clickReady(page.getByRole("button", { name: "Move up: Backend Engineer, Çağdaş Yazılım", exact: true }));
  await until(() => inSection(CV, "experience")[0].title === "Backend Engineer", "move up saved");
  eq(await page.getByRole("button", { name: "Move up: Backend Engineer, Çağdaş Yazılım", exact: true }).isDisabled(), true, "first entry cannot move up");
});
await step("[3] Edit text: preview shows it, badge 'Your edit', origin 'user'; 'Use my profile wording' resets; both survive a reload", async () => {
  // Catches: edit lost, origin not recorded (the model-safety rules depend on it), reset not restoring the profile text.
  const li = page.locator(`#cv-include-${ids.e1}`).locator("xpath=ancestor::li");
  await clickReady(page.getByRole("button", { name: "Edit text: Backend Engineer, Çağdaş Yazılım", exact: true }));
  await page.getByLabel("Text for Backend Engineer, Çağdaş Yazılım").fill("Built billing for my own customers.\nSecond line of my own.");
  captured.last = null;
  await clickReady(page.getByRole("button", { name: "Save", exact: true }));
  await until(() => cvItems(CV).find((i) => i.profileItemId === ids.e1).origin === "user", "edit saved");
  editReq = await take(CV);
  await previewWait(page, (t) => t.includes("Built billing for my own customers."), "the edit in the preview");
  await until(async () => norm(await li.innerText()).includes("Your edit"), "the Your edit badge");
  await page.reload();
  has(await previewText(page), "Second line of my own.", "preview after reload");
  eq(cvItems(CV).find((i) => i.profileItemId === ids.e1).text, "Built billing for my own customers.\nSecond line of my own.", "db text");
  await clickReady(page.getByRole("button", { name: "Edit text: Backend Engineer, Çağdaş Yazılım", exact: true }));
  await clickReady(page.getByRole("button", { name: "Use my profile wording" }));
  await until(() => cvItems(CV).find((i) => i.profileItemId === ids.e1).origin === "profile", "reset saved");
  await page.reload();
  const t = await previewText(page);
  has(t, "Built the billing API.", "reset text"); lacks(t, "my own customers", "edit gone");
  eq(await page.getByText("Your edit").count(), 0, "badge gone");
  eq(cvItems(CV).find((i) => i.profileItemId === ids.e1).text, "Built the billing API. Reduced errors by 40%.", "db text after reset");
  // leave a user edit with Turkish characters for the PDF checks
  await clickReady(page.getByRole("button", { name: "Edit text: Backend Engineer, Çağdaş Yazılım", exact: true }));
  await page.getByLabel("Text for Backend Engineer, Çağdaş Yazılım").fill(`Built the billing API for ${TURKISH} customers.\nReduced errors by 40%.`);
  await clickReady(page.getByRole("button", { name: "Save", exact: true }));
  await until(() => cvItems(CV).find((i) => i.profileItemId === ids.e1).origin === "user", "second edit saved");
  await previewWait(page, (t) => t.includes("customers."), "the second edit in the preview");
});
await step("an empty or oversized edit is handled: oversized is refused with a message, nothing saved", async () => {
  // Catches: unbounded text reaching the DB (the textarea stops typing at the limit, so a forged request is the oversized case).
  const before = cvSnapshot(CV);
  const res = await replay(ctxA, editReq, { from: "Built billing for my own customers.\\nSecond line of my own.", to: "x".repeat(2001) });
  has(await res.text(), "too long", "response");
  eq(cvSnapshot(CV), before, "row unchanged");
});

// ---- approval ---------------------------------------------------------------------------------
console.log("== Approval");
let approvedSnapshot;
await step("[3] Approve (with confirmation) freezes the CV: banner, no editing controls, status and approved_at set", async () => {
  // Catches: approve without confirm, editing controls left on an approved CV, approved_at missing.
  await clickReady(page.getByRole("button", { name: "Approve", exact: true }));
  await page.getByRole("group", { name: "Confirm approval" }).waitFor();
  eq(sql(`select status from cv_version where id='${CV}'`), "draft", "still draft before confirming");
  await clickReady(page.getByRole("button", { name: "Yes, approve" }));
  await page.getByText(/Approved on/).waitFor();
  eq(sql(`select status||'|'||(approved_at is not null) from cv_version where id='${CV}'`), "approved|true", "db");
  eq(await page.locator('input[type="checkbox"]').count(), 0, "checkboxes");
  eq(await page.getByRole("button", { name: /Move (up|down)|Edit text/ }).count(), 0, "move/edit buttons");
  eq(await page.getByRole("button", { name: "Approve", exact: true }).count(), 0, "approve button");
  eq(await page.getByRole("button", { name: "Reword for this job" }).count(), 0, "reword button");
  await page.getByRole("link", { name: "Download PDF" }).waitFor();
  await page.screenshot({ path: join(SHOTS, "c02-approved.png"), fullPage: true });
  approvedSnapshot = cvSnapshot(CV);
});
await step("[3] replayed toggle, move and edit on the approved CV (even by its owner) change nothing", async () => {
  // Catches: the server trusting the UI to hide the controls.
  for (const [name, req] of [["toggle", toggleReq], ["move", moveReq], ["edit", editReq]]) {
    const res = await replay(ctxA, req);
    if (res.status() >= 500) throw new Error(`${name} replay gave ${res.status()}`);
    has(await res.text(), "approved", `${name} response`);
    eq(cvSnapshot(CV), approvedSnapshot, `row after ${name}`);
  }
});
await step("[6] creating a second CV for the same language is refused: no second row, an error comes back, no 500", async () => {
  // Catches: the unique (application, locale) rule being enforced only by the button.
  await page.goto(cvUrl(ACME));
  const createReq = await (async () => {
    // make a create request from IsoCo's page, then point it at Acme
    const p2 = await ctxA.newPage(); watch(p2, "A");
    let got; p2.on("request", (r) => { if (r.method() === "POST" && r.headers()["next-action"]) got ??= { url: r.url(), headers: r.headers(), body: r.postDataBuffer() }; });
    await p2.goto(cvUrl(ISO));
    await p2.getByRole("button", { name: "Create CV" }).click();
    await p2.getByText("Draft, not approved yet").waitFor();
    await p2.getByRole("button", { name: "Delete", exact: true }).click();
    await p2.getByRole("button", { name: "Yes, delete" }).click();
    await p2.locator("#no-cv").waitFor();
    await p2.close();
    return got;
  })();
  const res = await replay(ctxA, createReq, { from: ISO, to: ACME });
  eq(res.status() < 500, true, "status " + res.status());
  has(await res.text(), "already exists", "error");
  eq(sql(`select count(*) from cv_version where application_id='${ACME}' and locale='en'`), "1", "rows");
  eq(cvSnapshot(CV), approvedSnapshot, "approved row untouched");
});

// ---- PDF ------------------------------------------------------------------------------------------
const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
async function pdfText(bytes) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false });
  const pdf = await task.promise;
  const out = { pages: [], text: "" };
  const parts = [];
  for (let p = 1; p <= pdf.numPages; p++) {
    const pg = await pdf.getPage(p);
    const [, , width, height] = pg.view;
    out.pages.push({ width, height });
    const c = await pg.getTextContent();
    for (const i of c.items) if ("str" in i) parts.push(i.str);
  }
  await task.destroy();
  out.text = norm(parts.join(" "));
  return out;
}
async function checkPdf(p, ctx, cvId, { turkish }) {
  const link = p.getByRole("link", { name: "Download PDF" });
  const href = await link.getAttribute("href");
  eq(href, `/api/cv/${cvId}/pdf`, "link target");
  // a real browser download through the link
  const [dl] = await Promise.all([p.waitForEvent("download"), link.click()]);
  eq(/\.pdf$/.test(dl.suggestedFilename()), true, "download file name " + dl.suggestedFilename());
  const res = await ctx.request.get(`${BASE}${href}`);
  eq(res.status(), 200, "status");
  has(res.headers()["content-type"], "application/pdf", "content-type");
  has(res.headers()["content-disposition"], "attachment", "disposition");
  eq(res.headers()["x-content-type-options"], "nosniff", "nosniff");
  const body = await res.body();
  eq(body.subarray(0, 5).toString("latin1"), "%PDF-", "magic");
  const { pages, text } = await pdfText(body);
  for (const pg of pages) if (Math.abs(pg.width - 595.28) > 0.5 || Math.abs(pg.height - 841.89) > 0.5) throw new Error(`not A4: ${pg.width} x ${pg.height}`);
  const shown = norm(await previewText(p));
  for (const ch of TURKISH_CHARS) has(text, ch, "turkish char");
  if (turkish) { has(text, "Deneyim", "heading"); has(text, "Halen", "present"); }
  const words = (t) => t.split(" ").sort().join(" ");
  if (words(text) !== words(shown)) throw new Error("PDF and preview do not even contain the same words");
  if (text !== shown) {
    let i = 0; while (i < text.length && text[i] === shown[i]) i++;
    throw new Error(`PDF text differs from the preview at char ${i}: pdf "...${text.slice(Math.max(0, i - 40), i + 60)}" vs preview "...${shown.slice(Math.max(0, i - 40), i + 60)}"`);
  }
  return text;
}
console.log("== PDF");
await step("[4] EN PDF: real PDF, A4, same text as the preview, Turkish characters intact", async () => {
  // Catches: text drift between preview and PDF, missing glyphs for ğ ş ı İ, wrong page size, wrong headers.
  await page.goto(cvUrl(ACME));
  await checkPdf(page, ctxA, CV, { turkish: false });
});
let CV_TR;
await step("[4] TR CV: Turkish headings and 'Halen', PDF text equals the preview", async () => {
  await createCv(page, ACME, "tr");
  CV_TR = cvRow(ACME, "tr");
  const t = await previewText(page);
  has(t, "Deneyim", "heading"); has(t, "Halen", "present"); has(t, "Eğitim", "education heading");
  await clickReady(page.getByRole("button", { name: "Approve", exact: true }));
  await clickReady(page.getByRole("button", { name: "Yes, approve" }));
  await page.getByText(/Approved on/).waitFor();
  await checkPdf(page, ctxA, CV_TR, { turkish: true });
  // the language switch marks the current one
  eq(await page.locator('nav[aria-label="CV language"] a[aria-current="page"]').count(), 1, "one current language link");
});
await step("[3] staleness: a profile change shows the out-of-date notice and leaves the approved CVs byte-identical", async () => {
  // Catches: approved CVs silently rewritten when the profile changes.
  const before = [cvSnapshot(CV), cvSnapshot(CV_TR)];
  eq(await page.getByText("changed since this CV was made").count(), 0, "no notice before");
  sql(`update profile_item set description='Rewritten after approval.' where id='${ids.e1}'`);
  try {
  await page.goto(cvUrl(ACME));
  await page.getByText("changed since this CV was made").waitFor();
  has(await previewText(page), "Built the billing API for", "approved text still the old one");
  lacks(await previewText(page), "Rewritten after approval", "profile change must not reach the CV");
  deepEq([cvSnapshot(CV), cvSnapshot(CV_TR)], before, "approved rows");
  } finally {
    sql(`update profile_item set description='Built the billing API. Reduced errors by 40%.' where id='${ids.e1}'`);
  }
});

// ---- accessibility + isolation fixtures (IsoCo, no analysis) ---------------------------------------------
console.log("== Keyboard use and captured requests (application IsoCo, no analysis)");
let isoCv, isoCreate, isoToggle, isoMove, isoEdit, isoApprove, isoDelete;
await step("a plain page load does not move focus away from the page", async () => {
  // Catches: autofocus on load (it would skip the header and scroll the page).
  await page.goto(cvUrl(ISO));
  eq(await page.evaluate(() => document.activeElement?.tagName), "BODY", "active element on the no-CV page");
  await page.goto(cvUrl(ACME));
  eq(await page.evaluate(() => document.activeElement?.tagName), "BODY", "active element on a CV page");
});
await step("with no analysis every entry starts included (the CV starts from the whole profile)", async () => {
  captured.last = null;
  await page.goto(cvUrl(ISO));
  await page.getByRole("button", { name: "Create CV" }).click();
  await page.getByText("Draft, not approved yet").waitFor();
  isoCreate = await take(null);
  isoCv = cvRow(ISO);
  eq(cvItems(isoCv).every((i) => i.included), true, "all included");
  eq(cvItems(isoCv).length, 10, "count");
});
await step("keyboard only: Move down on a section's first entry keeps focus on a Move button of that entry", async () => {
  // Catches: focus dropping to <body> when the list re-renders after a move (keyboard users lose their place).
  const first = inSection(isoCv, "experience")[0];
  const firstId = first.profileItemId;
  const firstLabel = label({ title: first.title, org: first.organization });
  captured.last = null;
  await pressWhenReady(page.locator(`#cv-down-${firstId}`), "Enter");
  await until(() => inSection(isoCv, "experience")[0].profileItemId !== firstId, "order changed");
  isoMove = await take(isoCv);
  await page.waitForFunction((id) => [`cv-up-${id}`, `cv-down-${id}`].includes(document.activeElement?.id), firstId, { timeout: 5000 })
    .catch(async () => { throw new Error(`focus is on ${await page.evaluate(() => document.activeElement?.tagName + "#" + document.activeElement?.id)} not a Move button of "${firstLabel}"`); });
});
await step("keyboard only: toggle with Space, edit with Enter/typing, both saved", async () => {
  const e = inSection(isoCv, "experience").find((i) => i.title === "Barista");
  captured.last = null;
  await pressWhenReady(page.locator(`#cv-include-${e.profileItemId}`), "Space");
  await until(() => !cvItems(isoCv).find((i) => i.profileItemId === e.profileItemId).included, "toggle saved");
  isoToggle = await take(isoCv);
  await until(async () => (await page.evaluate(() => document.activeElement?.id)) === `cv-include-${e.profileItemId}`, "focus stays on the checkbox");
  await pressWhenReady(page.locator(`#cv-include-${e.profileItemId}`), "Space");
  await until(() => cvItems(isoCv).find((i) => i.profileItemId === e.profileItemId).included, "toggle back saved");
  captured.last = null;
  await pressWhenReady(page.locator(`#cv-edit-${e.profileItemId}`), "Enter");
  await until(async () => (await page.evaluate(() => document.activeElement?.tagName)) === "TEXTAREA", "textarea focused");
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type("Typed by keyboard.");
  await pressWhenReady(page.getByRole("button", { name: "Save", exact: true }), "Enter");
  await until(() => cvItems(isoCv).find((i) => i.profileItemId === e.profileItemId).text === "Typed by keyboard.", "edit saved");
  isoEdit = await take(isoCv);
  await until(async () => (await page.evaluate(() => document.activeElement?.id)) === `cv-edit-${e.profileItemId}`, "focus back on Edit text");
});
await step("keyboard only: after Approve focus is on the 'Download PDF' link", async () => {
  // Catches: focus lost when the Approve button disappears.
  await pressWhenReady(page.getByRole("button", { name: "Approve", exact: true }), "Enter");
  await page.getByRole("group", { name: "Confirm approval" }).waitFor();
  captured.last = null;
  await pressWhenReady(page.getByRole("button", { name: "Yes, approve" }), "Enter");
  await until(() => sql(`select status from cv_version where id='${isoCv}'`) === "approved", "approved");
  isoApprove = await take(isoCv);
  await until(async () => (await page.evaluate(() => document.activeElement?.textContent?.trim() + "|" + document.activeElement?.tagName)) === "Download PDF|A", "focus on Download PDF");
});
await step("keyboard only: after Delete focus is on the 'No … CV' heading", async () => {
  // Catches: focus lost when the whole CV view is replaced.
  await pressWhenReady(page.getByRole("button", { name: "Delete", exact: true }), "Enter");
  await page.getByRole("group", { name: "Confirm delete" }).waitFor();
  captured.last = null;
  await pressWhenReady(page.getByRole("button", { name: "Yes, delete" }), "Enter");
  await until(() => sql(`select count(*) from cv_version where id='${isoCv}'`) === "0", "deleted");
  isoDelete = await take(isoCv);
  await until(async () => (await page.evaluate(() => document.activeElement?.id)) === "no-cv", "focus on the no-CV heading");
});

// ---- 5. isolation -------------------------------------------------------------------------------------
console.log("== Isolation");
const uidB = (await (async () => { await register(pageB, "Bob", emailB); return userId(emailB); })());
addItem(uidB, { type: "experience", title: "Bobs job", desc: "Does things." }); // so a leaked create could really succeed
const anon = await browser.newContext();
let draftIso;
await step("[5] B cannot create a CV on A's application (forged create): nothing inserted", async () => {
  // Catches: create trusting the application id from the client.
  const res = await replay(ctxB, isoCreate);
  eq(res.status() < 500, true, "status " + res.status());
  has(await res.text(), "Application not found", "response");
  eq(sql(`select count(*) from cv_version where application_id='${ISO}'`), "0", "rows on A's application");
  const r2 = await replay(anon, isoCreate);
  eq(r2.status() < 500, true, "anon status " + r2.status());
  eq(sql(`select count(*) from cv_version where application_id='${ISO}'`), "0", "rows after anonymous create");
});
await step("[5] A recreates the draft; B's and anonymous replays of A's toggle, move, edit, approve and delete change nothing", async () => {
  // Catches: any one of the actions not scoping by owner (CV ids are UUIDs, so the realistic attack is a leaked or logged id).
  for (const [n, r] of Object.entries({ isoCreate, isoToggle, isoMove, isoEdit, isoApprove, isoDelete })) {
    if (!r) throw new Error(`the ${n} request was never captured (an earlier keyboard step failed): cannot replay it`);
  }
  await page.goto(cvUrl(ISO));
  await page.getByRole("button", { name: "Create CV" }).click();
  await page.getByText("Draft, not approved yet").waitFor();
  draftIso = cvRow(ISO);
  const before = cvSnapshot(draftIso);
  const swap = { from: isoCv, to: draftIso };
  for (const [who, ctx] of [["B", ctxB], ["anonymous", anon]]) {
    for (const [name, req] of [["toggle", isoToggle], ["move", isoMove], ["edit", isoEdit], ["approve", isoApprove], ["delete", isoDelete]]) {
      const res = await replay(ctx, req, swap);
      if (res.status() >= 500) throw new Error(`${who} ${name} replay gave ${res.status()}`);
      eq(cvSnapshot(draftIso), before, `${who}: row after ${name}`);
    }
  }
  // the same requests from the owner would have worked (proves the replay is a valid request and the test can fail)
  const own = await replay(ctxA, isoToggle, swap);
  eq(own.status() < 500, true, "owner replay status");
  if (cvSnapshot(draftIso) === before) throw new Error("the owner's own replay changed nothing: the isolation checks above prove nothing");
});
await step("[5] B cannot open A's CV page (404) and sees none of A's data", async () => {
  await pageB.goto(cvUrl(ACME));
  await pageB.getByText(/could not be found|404/i).first().waitFor();
  const html = await pageB.content();
  for (const n of ["Backend Engineer", "Çağdaş", "Ayşe", "Barista"]) lacks(html, n, "leak to B");
});
await step("[5] B cannot download A's PDF: same 404 body as a non-UUID id and an unknown id; anonymous gets 401; a draft is 404", async () => {
  // Catches: PDF route skipping the owner check, telling "exists but not yours" from "missing", or serving drafts.
  const bad = await ctxB.request.get(`${BASE}/api/cv/not-a-uuid/pdf`);
  eq(bad.status(), 404, "non-uuid");
  const badBody = await bad.text();
  const other = await ctxB.request.get(`${BASE}/api/cv/${CV}/pdf`);
  eq(other.status(), 404, "A's approved CV as B");
  eq(await other.text(), badBody, "body identical to the non-UUID one");
  const unknown = await ctxB.request.get(`${BASE}/api/cv/00000000-0000-4000-8000-000000000000/pdf`);
  eq(unknown.status(), 404, "unknown id");
  eq(await unknown.text(), badBody, "unknown body");
  const draft = await ctxA.request.get(`${BASE}/api/cv/${draftIso}/pdf`);
  eq(draft.status(), 404, "draft as owner");
  eq(await draft.text(), badBody, "draft body");
  const a = await anon.request.get(`${BASE}/api/cv/${CV}/pdf`);
  eq(a.status(), 401, "anonymous");
  eq((await ctxA.request.get(`${BASE}/api/cv/${CV}/pdf`)).status(), 200, "the owner still gets it");
});
await step("[5] signed-out visitors are sent to the login page for the CV page", async () => {
  const p = await anon.newPage();
  await p.goto(cvUrl(ACME));
  await p.waitForURL(/\/login/);
  await p.close();
});
await step("[5] nothing in A's CVs changed during all the forged attempts", async () => {
  eq(cvSnapshot(CV), approvedSnapshot, "A's approved EN CV, byte for byte");
  eq(sql(`select count(*) from cv_version cv join application a on a.id=cv.application_id where a.user_id='${uidB}'`), "0", "B has no CV rows");
});

// ---- mode specific ---------------------------------------------------------------------------------------------
if (MODE === "off") {
  console.log("== Rewording switched off");
  await step("[6] 'Reword for this job' is disabled with a visible reason; no ai_usage rows exist", async () => {
    // Catches: a reword button that appears to work without a key, or usage charged for nothing.
    await page.goto(cvUrl(ISO));
    const btn = page.getByRole("button", { name: "Reword for this job" });
    eq(await btn.isDisabled(), true, "disabled");
    has(norm(await page.locator("#reword-reason").innerText()), "Rewording needs the AI key", "reason");
    eq(await btn.getAttribute("aria-describedby"), "reword-reason", "described by the reason");
    eq(sql(`select count(*) from ai_usage`), "0", "ai_usage rows in the whole database");
  });
} else {
  console.log("== Rewording (fixture rewriter, limit 3 per month)");
  let R1, rewordReq;
  await step("[2][6] reword: multi-sentence entry becomes one sentence per line ('Reworded'), single sentence stays 'profile', a user edit is untouched; one cv_rewrite usage row", async () => {
    // Catches: reword overwriting hand edits, marking unchanged text as model text, or not being counted.
    const aid = appId("Reword1", emailA);
    await createCv(page, aid);
    R1 = cvRow(aid);
    // user-edit e2 first
    await clickReady(page.getByRole("button", { name: "Edit text: Data Analyst, Beta Analytics", exact: true }));
    await page.getByLabel("Text for Data Analyst, Beta Analytics").fill("My own wording. Two sentences here.");
    await clickReady(page.getByRole("button", { name: "Save", exact: true }));
    await until(() => cvItems(R1).find((i) => i.profileItemId === ids.e2).origin === "user", "edit saved");
    captured.last = null;
    await clickReady(page.getByRole("button", { name: "Reword for this job" }));
    await until(() => usageRows(emailA) === "1", "usage row");
    rewordReq = await take(R1);
    await page.getByText("Rewording finished").waitFor();
    const it = (k) => cvItems(R1).find((i) => i.profileItemId === ids[k]);
    eq(it("e1").text, "Built the billing API.\nReduced errors by 40%.", "e1 text");
    eq(it("e1").origin, "model", "e1 origin");
    eq(it("p1").origin, "profile", "p1 origin");
    eq(it("p1").text, "A small CLI for log parsing.", "p1 text");
    eq(it("e2").origin, "user", "e2 origin"); eq(it("e2").text, "My own wording. Two sentences here.", "e2 text");
    const li = (k) => page.locator(`#cv-include-${ids[k]}`).locator("xpath=ancestor::li");
    has(norm(await li("e1").innerText()), "Reworded", "e1 badge");
    eq(norm(await li("p1").innerText()).includes("Reworded"), false, "p1 badge");
    has(norm(await li("e2").innerText()), "Your edit", "e2 badge");
    eq(sql(`select kind from ai_usage where user_id='${userId(emailA)}'`), "cv_rewrite", "usage kind");
    eq(await page.locator("p", { hasText: "Warning:" }).count(), 0, "no warnings for an honest rewrite");
  });
  await step("[2] rewording that invents '37%' and 'Kubernetes': originals kept, flagged, nothing invented in items, preview or the approved PDF", async () => {
    // Catches: the grounding check not guarding the model path (the product's core promise).
    const aid = appId("Invent", emailA);
    await createCv(page, aid);
    const cid = cvRow(aid);
    await clickReady(page.getByRole("button", { name: "Reword for this job" }));
    await until(() => usageRows(emailA) === "2", "usage row 2");
    await page.getByText("Rewording finished").waitFor();
    const items = cvItems(cid);
    for (const i of items) {
      eq(/Kubernetes|37/.test(i.text), false, `text of ${i.title}`);
      eq(i.origin === "model", false, `origin of ${i.title}`);
    }
    const e1 = items.find((i) => i.profileItemId === ids.e1);
    eq(e1.text, e1.sourceText, "original wording kept");
    eq(e1.flagged.length > 0, true, "flagged");
    const warn = norm((await page.locator("p", { hasText: "Warning:" }).first().innerText()));
    has(warn, "37", "warning names the number"); has(warn, "Kubernetes", "warning names the technology");
    lacks(await previewText(page), "Kubernetes", "preview");
    await page.screenshot({ path: join(SHOTS, "c03-flagged.png"), fullPage: true });
    await clickReady(page.getByRole("button", { name: "Approve", exact: true }));
    await clickReady(page.getByRole("button", { name: "Yes, approve" }));
    await page.getByText(/Approved on/).waitFor();
    const res = await ctxA.request.get(`${BASE}/api/cv/${cid}/pdf`);
    eq(res.status(), 200, "pdf");
    const { text } = await pdfText(await res.body());
    lacks(text, "Kubernetes", "pdf"); lacks(text, "37%", "pdf");
    eq(sql(`select count(*) from cv_version cv, jsonb_array_elements(cv.items) i where i->>'text' like '%Kubernetes%' or i->>'sourceText' like '%Kubernetes%'`), "0", "Kubernetes in any CV entry text");
  });
  await step("[10] the monthly limit: a 4th reword (after 3 usage rows) shows the limit error and writes no row", async () => {
    // Catches: unlimited spend on rewrites.
    const aid = appId("Reword1", emailA);
    await page.goto(cvUrl(aid));
    await clickReady(page.getByRole("button", { name: "Reword for this job" }));
    await until(() => usageRows(emailA) === "3", "third usage row");
    await page.getByText("Rewording finished").waitFor();
    await clickReady(page.getByRole("button", { name: "Reword for this job" }));
    await page.getByRole("alert").filter({ hasText: "used this month's 3 AI requests" }).waitFor();
    eq(usageRows(emailA), "3", "usage unchanged");
    const res = await replay(ctxA, rewordReq);
    has(await res.text(), "used this month", "forged repeat");
    eq(usageRows(emailA), "3", "usage unchanged after replay");
  });
  await step("[5] B replaying A's reword request is refused: no usage row for B, A's CV untouched", async () => {
    const before = cvSnapshot(R1);
    const res = await replay(ctxB, rewordReq);
    eq(res.status() < 500, true, "status");
    eq(cvSnapshot(R1), before, "row");
    eq(sql(`select count(*) from ai_usage where user_id='${uidB}'`), "0", "B usage");
    await replay(anon, rewordReq);
    eq(cvSnapshot(R1), before, "row after anonymous");
  });
  await step("[8] shared limit race: with 2 of 3 requests used, an analysis and a reword fired together: exactly one succeeds and ai_usage ends at exactly 3", async () => {
    // Catches: a check-then-insert race letting the monthly AI limit be exceeded when two different paid actions overlap.
    await page.goto(`${BASE}/tracker`);
    await logApp(page, { company: "Race", posting: POSTING });
    const raceId = appId("Race", emailA);
    await page.goto(`${BASE}/tracker/${raceId}`);
    captured.last = null;
    await page.locator('section[aria-labelledby="fit-title"]').getByRole("button", { name: "Analyze fit" }).click(); // at the limit: only to capture the request
    const analyzeReq = await until(() => captured.last, "the analyze request");
    for (let round = 1; round <= 3; round++) {
      sql(`delete from ai_usage where user_id='${userId(emailA)}'`);
      sql(`delete from job_analysis where application_id='${raceId}'`);
      sql(`insert into ai_usage (user_id,kind,application_id) select '${userId(emailA)}', k, '${raceId}' from unnest(array['analysis','cv_rewrite']) k`);
      const [a, r] = await Promise.all([replay(ctxA, analyzeReq), replay(ctxA, rewordReq)]);
      const limited = [await a.text(), await r.text()].filter((t) => t.includes("used this month")).length;
      eq(limited, 1, `round ${round}: responses that hit the limit`);
      eq(sql(`select count(*) from ai_usage where user_id='${userId(emailA)}'`), "3", `round ${round}: ai_usage rows`);
    }
  });
}

// ---- unprintable characters ---------------------------------------------------------------------------------
console.log("== Characters the PDF cannot print");
const emailG = `cv.g.${ts}@example.com`;
const ctxG = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
const pageG = await ctxG.newPage(); watch(pageG, "A");
await step("[7] an entry with a star and an emoji shows the notice with chips naming U+2605 and U+1F600", async () => {
  // Catches: characters silently printed as "?" in the PDF without telling the user.
  await register(pageG, "Gus Glyph", emailG);
  const uid = userId(emailG);
  const item = addItem(uid, { type: "experience", title: "Glyph Tester", org: "Acme", desc: "Rated \u2605 and \u{1F600} highly." });
  await logApp(pageG, { company: "GlyphCo" });
  await createCv(pageG, appId("GlyphCo", emailG));
  const note = pageG.locator('section[aria-labelledby="unsupported-title"]');
  await note.waitFor();
  const chips = (await note.locator("kbd").allTextContents()).map(norm);
  eq(chips.some((c) => c.includes("U+2605")), true, "star chip: " + chips.join(" / "));
  eq(chips.some((c) => c.includes("U+1F600")), true, "emoji chip: " + chips.join(" / "));
  has(norm(await note.innerText()), "can't be printed", "title");
  await pageG.screenshot({ path: join(SHOTS, "c07-unsupported.png"), fullPage: true });
  sql(`update profile_item set description='Checked \u2714\uFE0F and done.' where id='${item}'`);
});
await step("[7] a heavy check mark with its emoji selector alone shows no notice and the PDF has no '?'", async () => {
  // Catches: the variation selector U+FE0F (invisible) being reported or printed as "?".
  await pageG.goto(`${BASE}/tracker`);
  await logApp(pageG, { company: "CheckCo" });
  const aid = appId("CheckCo", emailG);
  await createCv(pageG, aid);
  eq(await pageG.locator('section[aria-labelledby="unsupported-title"]').count(), 0, "notice");
  await clickReady(pageG.getByRole("button", { name: "Approve", exact: true }));
  await clickReady(pageG.getByRole("button", { name: "Yes, approve" }));
  await pageG.getByText(/Approved on/).waitFor();
  eq(await pageG.locator('section[aria-labelledby="unsupported-title"]').count(), 0, "notice after approval");
  const res = await ctxG.request.get(`${BASE}/api/cv/${cvRow(aid)}/pdf`);
  eq(res.status(), 200, "pdf status");
  const { text } = await pdfText(await res.body());
  has(text, "Checked", "text present");
  lacks(text, "?", "a '?' stands for an unprintable character");
});

// ---- look and feel -----------------------------------------------------------------------------------------
console.log("== Look and feel");
await step("dark mode: the CV sheet stays white (it is paper); phone width 390 has no sideways scrolling", async () => {
  // Catches: dark theme turning the preview's background dark (black text on dark), and layout overflow on small screens.
  const dark = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "dark", storageState: await ctxA.storageState() });
  const p = await dark.newPage(); watch(p, "dark");
  await p.goto(cvUrl(ACME));
  await preview(p).waitFor();
  eq(await preview(p).evaluate((el) => getComputedStyle(el).backgroundColor), "rgb(255, 255, 255)", "sheet background (approved)");
  await p.screenshot({ path: join(SHOTS, "c04-dark.png"), fullPage: true });
  await p.goto(cvUrl(ISO));
  await preview(p).waitFor();
  eq(await preview(p).evaluate((el) => getComputedStyle(el).backgroundColor), "rgb(255, 255, 255)", "sheet background (draft)");
  eq(await preview(p).evaluate((el) => getComputedStyle(el).color), "rgb(0, 0, 0)", "sheet text colour");
  await dark.close();
  const m = await browser.newContext({ viewport: { width: 390, height: 800 }, storageState: await ctxA.storageState() });
  const mp = await m.newPage(); watch(mp, "mobile");
  for (const [aid, shot] of [[ISO, "c05-mobile-draft.png"], [ACME, "c06-mobile-approved.png"]]) {
    await mp.goto(cvUrl(aid));
    await preview(mp).waitFor();
    await mp.screenshot({ path: join(SHOTS, shot), fullPage: true });
    const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (overflow > 1) throw new Error(`${shot}: page overflows by ${overflow}px`);
  }
  await m.close();
});
await step("no page errors or console errors on A's CV pages", async () => {
  const mine = [...new Set(problems.filter((x) => /^\[(A|dark|mobile)\]/.test(x)))];
  eq(mine.join(" || "), "", "browser problems");
});

console.log("== Cleanup");
await anon.close();
sql(`delete from "user" where email in ('${emailA}','${emailB}','${emailG}')`);
eq(sql(`select (select count(*) from "user")||'|'||(select count(*) from application)||'|'||(select count(*) from job_analysis)||'|'||(select count(*) from ai_usage)||'|'||(select count(*) from profile_item)||'|'||(select count(*) from cv_version)`), "0|0|0|0|0|0", "leftovers");
console.log("  PASS  test data removed");
await browser.close();
console.log(`\nbrowser console/page errors (all pages, B's 404 visits included): ${problems.length}`);
for (const c of [...new Set(problems)].slice(0, 10)) console.log("  - " + c);
console.log(`RESULT (${MODE}): ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
