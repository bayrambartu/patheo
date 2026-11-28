// Real-browser end-to-end test of sign-up -> profile. Run with Node 22 against :3100.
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
const sql = (q) =>
  execSync(`psql -d ${DB} -Atc ` + JSON.stringify(q)).toString().trim();

let pass = 0, fail = 0;
const consoleProblems = [];
async function step(name, fn) {
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    pass++;
  } catch (e) {
    console.log(`  FAIL  ${name}\n        ${String(e.message).split("\n")[0].slice(0, 220)}`);
    fail++;
  }
}
const eq = (a, b, what) => {
  if (a !== b) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`);
};

const browser = await chromium.launch();
const ts = Date.now();
const emailA = `ui.a.${ts}@example.com`;
const emailB = `ui.b.${ts}@example.com`;

function watch(page, tag) {
  page.on("pageerror", (e) => consoleProblems.push(`[${tag}] pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error") consoleProblems.push(`[${tag}] console.error: ${m.text().slice(0, 200)}`);
  });
}

const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light" });
const page = await ctxA.newPage();
watch(page, "A");

console.log("== Sign up");
await step("register page renders", async () => {
  await page.goto(`${BASE}/register`);
  await page.getByRole("heading", { name: "Create your account" }).waitFor();
  await page.screenshot({ path: join(SHOTS, "01-register.png") });
});
await step("register and land on /tracker", async () => {
  await page.getByLabel("Name").fill("Ada Lovelace");
  await page.getByLabel("Email").fill(emailA);
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/tracker");
  await page.getByRole("heading", { name: "Job Tracker" }).waitFor();
  await page.screenshot({ path: join(SHOTS, "02-tracker.png") });
});

console.log("== Basics");
await step("open profile, fill basics, save", async () => {
  await page.getByRole("link", { name: "Profile" }).click();
  await page.waitForURL("**/profile");
  await page.getByRole("heading", { name: "Basics" }).waitFor();
  await page.getByLabel("Target role").fill("Backend Developer");
  await page.getByLabel("Level").selectOption("junior");
  await page.getByLabel("Years of experience").fill("2");
  await page.getByRole("button", { name: "Save basics" }).click();
  await page.getByRole("status").filter({ hasText: "Saved" }).waitFor();
});
await step("basics persisted in DB + onboarding marked", async () => {
  const r = sql(
    `select p.target_role||'|'||p.seniority||'|'||p.years_of_experience||'|'||(p.onboarding_completed_at is not null) from profile p join "user" u on u.id=p.user_id where u.email='${emailA}'`,
  );
  eq(r, "Backend Developer|junior|2|true", "profile row");
});
await step("basics survive a reload", async () => {
  await page.reload();
  eq(await page.getByLabel("Target role").inputValue(), "Backend Developer", "target role");
  eq(await page.getByLabel("Years of experience").inputValue(), "2", "years");
});
await step("years above 60 are rejected with a message", async () => {
  await page.getByLabel("Years of experience").evaluate((el) => el.removeAttribute("max"));
  await page.getByLabel("Years of experience").fill("99");
  await page.getByRole("button", { name: "Save basics" }).click();
  await page.getByRole("alert").filter({ hasText: "can't exceed 60" }).waitFor();
  await page.getByLabel("Years of experience").fill("2");
  await page.getByRole("button", { name: "Save basics" }).click();
  await page.getByRole("status").filter({ hasText: "Saved" }).waitFor();
});

console.log("== Add / edit / delete");
const expSection = page.locator('section[aria-labelledby="section-experience"]');
let capturedSave = null;
page.on("request", (req) => {
  if (req.method() === "POST" && req.headers()["next-action"] && req.postData()?.includes("Backend Engineer")) {
    capturedSave = { url: req.url(), headers: req.headers(), body: req.postDataBuffer() };
  }
});
await step("add an experience through the dialog", async () => {
  await expSection.getByRole("button", { name: "Add" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("heading", { name: "Add experience" }).waitFor();
  await page.screenshot({ path: join(SHOTS, "03-add-dialog.png") });
  await dlg.getByLabel("Job title").fill("Backend Engineer");
  await dlg.getByLabel("Company").fill("Acme");
  await dlg.getByLabel("Start").fill("2024-05");
  await dlg.getByLabel("I currently work here").check();
  await dlg.getByLabel("Description").fill("Built the billing API.");
  await dlg.getByLabel("Technologies and skills used").fill("TypeScript, postgresql, typescript, Docker");
  await dlg.getByLabel("Link (optional)").fill("https://example.com/work");
  await dlg.getByRole("button", { name: "Add", exact: true }).click();
  await dlg.waitFor({ state: "hidden" });
  await expSection.getByText("Backend Engineer").waitFor();
});
await step("card shows range with Present, badges and deduped skills", async () => {
  const text = await expSection.innerText();
  if (!/May 2024 – Present/.test(text)) throw new Error("range missing: " + text.slice(0, 200));
  if (!/Acme/.test(text)) throw new Error("company missing");
  const row = sql(
    `select source||'|'||is_current||'|'||start_date||'|'||array_to_string(skills,',') from profile_item where title='Backend Engineer' and user_id=(select id from "user" where email='${emailA}')`,
  );
  eq(row, "manual|true|2024-05-01|TypeScript,postgresql,Docker", "stored row");
});
await step("end-before-start shows an error and keeps the dialog open", async () => {
  await expSection.getByRole("button", { name: "Add" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Job title").fill("Temp");
  await dlg.getByLabel("Start").fill("2024-06");
  await dlg.getByLabel("End").fill("2024-01");
  await dlg.getByRole("button", { name: "Add", exact: true }).click();
  await dlg.getByRole("alert").filter({ hasText: "before the start date" }).waitFor();
  await page.keyboard.press("Escape");
  await dlg.waitFor({ state: "hidden" });
});
await step("dialog resets after cancel (no leftover error)", async () => {
  await expSection.getByRole("button", { name: "Add" }).click();
  const dlg = page.getByRole("dialog");
  eq(await dlg.getByLabel("Job title").inputValue(), "", "title");
  eq(await dlg.getByRole("alert").count(), 0, "alerts");
  await page.keyboard.press("Escape");
});
await step("javascript: link is rejected", async () => {
  const projSection = page.locator('section[aria-labelledby="section-project"]');
  await projSection.getByRole("button", { name: "Add" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Project name").fill("Evil");
  // type=url blocks it in the browser; bypass to prove the server check too
  await dlg.getByLabel("Repository or demo link").evaluate((el) => { el.type = "text"; });
  await dlg.getByLabel("Repository or demo link").fill("javascript:alert(1)");
  await dlg.getByRole("button", { name: "Add", exact: true }).click();
  await dlg.getByRole("alert").filter({ hasText: "http" }).waitFor();
  await page.keyboard.press("Escape");
  eq(sql(`select count(*) from profile_item where title='Evil'`), "0", "rows");
});
await step("edit: title change clears cached translations, skills-only edit keeps them", async () => {
  const id = sql(`select id from profile_item where title='Backend Engineer' and user_id=(select id from "user" where email='${emailA}')`);
  sql(`update profile_item set translations='{"tr":{"title":"Eski"}}' where id='${id}'`);
  await page.reload();
  await expSection.getByRole("button", { name: "Edit Backend Engineer" }).click();
  let dlg = page.getByRole("dialog");
  eq(await dlg.getByLabel("Job title").inputValue(), "Backend Engineer", "prefilled title");
  eq(await dlg.getByLabel("Start").inputValue(), "2024-05", "prefilled start");
  await dlg.getByLabel("Technologies and skills used").fill("Go");
  await dlg.getByRole("button", { name: "Save changes" }).click();
  await dlg.waitFor({ state: "hidden" });
  eq(sql(`select translations::text from profile_item where id='${id}'`), '{"tr": {"title": "Eski"}}', "kept");

  await expSection.getByRole("button", { name: "Edit Backend Engineer" }).click();
  dlg = page.getByRole("dialog");
  await dlg.getByLabel("Job title").fill("Senior Backend Engineer");
  await dlg.getByRole("button", { name: "Save changes" }).click();
  await dlg.waitFor({ state: "hidden" });
  eq(sql(`select translations::text from profile_item where id='${id}'`), "{}", "cleared");
});
await step("skills and languages render as chips", async () => {
  const skillSection = page.locator('section[aria-labelledby="section-skill"]');
  await skillSection.getByRole("button", { name: "Add" }).click();
  let dlg = page.getByRole("dialog");
  await dlg.getByLabel("Skill", { exact: true }).fill("TypeScript");
  await dlg.getByLabel("Level").selectOption("advanced");
  await dlg.getByRole("button", { name: "Add", exact: true }).click();
  await dlg.waitFor({ state: "hidden" });
  const langSection = page.locator('section[aria-labelledby="section-language"]');
  await langSection.getByRole("button", { name: "Add" }).click();
  dlg = page.getByRole("dialog");
  await dlg.getByLabel("Language", { exact: true }).fill("German");
  await dlg.getByLabel("Level").selectOption("B1");
  await dlg.getByRole("button", { name: "Add", exact: true }).click();
  await dlg.waitFor({ state: "hidden" });
  await skillSection.getByRole("button", { name: /TypeScript.*Advanced/ }).waitFor();
  await langSection.getByRole("button", { name: /German.*B1/ }).waitFor();
});
await page.screenshot({ path: join(SHOTS, "04-profile-light.png"), fullPage: true });

console.log("== Isolation (replaying A's real requests as B / anonymous)");
const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const pageB = await ctxB.newPage();
watch(pageB, "B");
await step("user B registers", async () => {
  await pageB.goto(`${BASE}/register`);
  await pageB.getByLabel("Name").fill("Bob");
  await pageB.getByLabel("Email").fill(emailB);
  await pageB.getByLabel("Password").fill("correct horse battery");
  await pageB.getByRole("button", { name: "Create account" }).click();
  await pageB.waitForURL("**/tracker");
});
await step("B's profile shows none of A's data", async () => {
  await pageB.goto(`${BASE}/profile`);
  await pageB.getByRole("heading", { name: "Basics" }).waitFor();
  const html = await pageB.content();
  for (const needle of ["Senior Backend Engineer", "Acme", "German", "Built the billing API"]) {
    if (html.includes(needle)) throw new Error(`leaked: ${needle}`);
  }
  // "Backend Developer" is also the Target-role placeholder, so check the real field values instead.
  eq(await pageB.getByLabel("Target role").inputValue(), "", "B target role value");
  eq(await pageB.getByLabel("Years of experience").inputValue(), "", "B years value");
  eq(await pageB.getByLabel("Level").inputValue(), "", "B level value");
  if (/value="Backend Developer"/.test(html)) throw new Error("A's target role is in B's HTML");
});
await step("capture a real 'edit item' request from A", async () => {
  capturedSave = null;
  await expSection.getByRole("button", { name: "Edit Senior Backend Engineer" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByLabel("Description").fill("Built the billing API. Backend Engineer");
  await dlg.getByRole("button", { name: "Save changes" }).click();
  await dlg.waitFor({ state: "hidden" });
  if (!capturedSave) throw new Error("no request captured");
});
await step("replaying it as B is refused and changes nothing", async () => {
  const before = sql(`select description from profile_item where title='Senior Backend Engineer'`);
  const h = { ...capturedSave.headers };
  delete h["cookie"]; delete h["content-length"];
  const res = await ctxB.request.post(capturedSave.url, { headers: h, data: capturedSave.body });
  const text = await res.text();
  if (!/Item not found/.test(text)) throw new Error("expected 'Item not found', got: " + text.slice(0, 160));
  eq(sql(`select description from profile_item where title='Senior Backend Engineer'`), before, "description");
});
await step("replaying it with no session redirects to login and changes nothing", async () => {
  const anon = await browser.newContext();
  const before = sql(`select updated_at::text from profile_item where title='Senior Backend Engineer'`);
  const h = { ...capturedSave.headers };
  delete h["cookie"]; delete h["content-length"];
  const res = await anon.request.post(capturedSave.url, { headers: h, data: capturedSave.body, maxRedirects: 0 });
  const loc = res.headers()["x-action-redirect"] || res.headers()["location"] || "";
  if (!/login/.test(loc)) throw new Error(`expected redirect to /login, got status ${res.status()} loc="${loc}"`);
  eq(sql(`select updated_at::text from profile_item where title='Senior Backend Engineer'`), before, "updated_at");
  await anon.close();
});

console.log("== Delete");
await step("two-step delete removes the item", async () => {
  await page.reload();
  await expSection.getByRole("button", { name: "Edit Senior Backend Engineer" }).click();
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("button", { name: "Delete" }).click();
  await page.screenshot({ path: join(SHOTS, "05-delete-confirm.png") });
  await dlg.getByRole("button", { name: "Yes, delete" }).click();
  await expSection.getByText("Senior Backend Engineer").waitFor({ state: "detached" });
  eq(sql(`select count(*) from profile_item where title='Senior Backend Engineer'`), "0", "rows");
});

console.log("== Look & feel");
await step("dark mode follows the OS and fields stay readable", async () => {
  const dark = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "dark", storageState: await ctxA.storageState() });
  const p = await dark.newPage();
  watch(p, "dark");
  await p.goto(`${BASE}/profile`);
  await p.getByRole("heading", { name: "Basics" }).waitFor();
  await p.screenshot({ path: join(SHOTS, "06-profile-dark.png"), fullPage: true });
  const bg = await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  if (bg === "rgb(255, 255, 255)") throw new Error("body is still white in dark mode");
  await dark.close();
});
await step("mobile layout has no horizontal overflow", async () => {
  const m = await browser.newContext({ viewport: { width: 390, height: 800 }, storageState: await ctxA.storageState() });
  const p = await m.newPage();
  await p.goto(`${BASE}/profile`);
  await p.getByRole("heading", { name: "Basics" }).waitFor();
  await p.screenshot({ path: join(SHOTS, "07-profile-mobile.png"), fullPage: true });
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (overflow > 1) throw new Error(`horizontal overflow of ${overflow}px`);
  await m.close();
});

console.log("== Cleanup");
sql(`delete from "user" where email in ('${emailA}','${emailB}')`);
eq(sql(`select (select count(*) from "user")||'|'||(select count(*) from profile_item)||'|'||(select count(*) from profile)`), "0|0|0", "leftovers");
console.log("  PASS  test data removed");

await browser.close();
console.log(`\nbrowser console/page errors: ${consoleProblems.length}`);
for (const c of [...new Set(consoleProblems)].slice(0, 10)) console.log("  - " + c);
console.log(`RESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
