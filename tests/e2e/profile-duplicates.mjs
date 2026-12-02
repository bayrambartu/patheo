// Real-browser test of the duplicate-entry warning on the profile (v1 polish 3) and the light-mode outline button (polish 9).
//   node tests/e2e/profile-duplicates.mjs        (default server)
import { execSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const here = dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const SHOTS = join(here, "../../test-results");
const QA = "/private/tmp/claude-501/-Users-bartukurnaz-Developer-patheo/ae93a4f5-25f3-435d-a847-9a75a30b996e/scratchpad/qa-shots";
mkdirSync(SHOTS, { recursive: true });
const DB = process.env.TEST_DB ?? "patheo_test";
if (!/^patheo_test/.test(DB)) throw new Error(`Refusing to run against "${DB}": the test database name must start with patheo_test`);
const sql = (q) => execSync(`psql -d ${DB} -Atc ` + JSON.stringify(q)).toString().trim();
let pass = 0, fail = 0;
const problems = [];
async function step(name, fn) {
  try { await fn(); console.log(`  PASS  ${name}`); pass++; }
  catch (e) { console.log(`  FAIL  ${name}\n        ${String(e.message).split("\n")[0].slice(0, 300)}`); fail++; }
}
const eq = (a, b, what) => { if (a !== b) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };
const watch = (p, tag) => {
  p.on("pageerror", (e) => problems.push(`[${tag}] pageerror: ${e.message}`));
  p.on("console", (m) => { if (m.type() === "error") problems.push(`[${tag}] console.error: ${m.text().slice(0, 200)}`); });
};

const browser = await chromium.launch();
const ts = Date.now();
const A = `dup.a.${ts}@example.com`, B = `dup.b.${ts}@example.com`;
async function register(page, name, mail) {
  await page.goto(`${BASE}/register`);
  await page.getByLabel("Name").fill(name);
  await page.getByLabel("Email").fill(mail);
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/tracker");
  await page.goto(`${BASE}/profile`);
  await page.getByRole("heading", { name: "Basics" }).waitFor();
}
const uid = (m) => sql(`select id from "user" where email='${m}'`);
const count = (m, type, where = "true") => sql(`select count(*) from profile_item where user_id='${uid(m)}' and type='${type}' and ${where}`);
const sec = (p, type) => p.locator(`section[aria-labelledby="section-${type}"]`);
const dlgOf = (p) => p.getByRole("dialog");
const WARN = (title, label) => `You already have “${title}” in ${label}.`;

async function openAdd(p, type) { await sec(p, type).getByRole("button", { name: "Add" }).click(); return dlgOf(p); }
async function addSkill(p, title, level) {
  const d = await openAdd(p, "skill");
  await d.getByLabel("Skill", { exact: true }).fill(title);
  await d.getByLabel("Level").selectOption(level);
  await d.getByRole("button", { name: "Add", exact: true }).click();
  return d;
}
async function addExp(p, title, org) {
  const d = await openAdd(p, "experience");
  await d.getByLabel("Job title").fill(title);
  await d.getByLabel("Company").fill(org);
  await d.getByRole("button", { name: "Add", exact: true }).click();
  return d;
}

const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light" });
const page = await ctxA.newPage(); watch(page, "A");
await register(page, "Dora Dup", A);

console.log("== Skills: the same skill twice");
await step("first 'C#' saves without a warning", async () => {
  // Catches: a warning on the very first entry (false positive).
  const d = await addSkill(page, "C#", "intermediate");
  await d.waitFor({ state: "hidden" });
  eq(count(A, "skill"), "1", "skills");
});
await step("'c# ' (other case, trailing space) warns: exact text, nothing saved, typed values kept, focus on 'Add anyway'", async () => {
  // Catches: a case/whitespace-sensitive check, saving before confirming, a form that loses what was typed, no keyboard focus move.
  const d = await addSkill(page, "c# ", "beginner");
  const note = d.getByRole("status").filter({ hasText: "You already have" });
  await note.waitFor();
  eq((await note.locator("p").first().innerText()).trim(), WARN("C#", "Skills"), "warning text");
  await d.getByRole("button", { name: "Add anyway", exact: true }).waitFor();
  eq(await d.getByRole("button", { name: "Cancel", exact: true }).count(), 1, "Cancel button");
  eq(count(A, "skill"), "1", "skills in DB (nothing saved yet)");
  eq(await d.getByLabel("Skill", { exact: true }).inputValue(), "c# ", "typed title kept");
  eq(await d.getByLabel("Level").inputValue(), "beginner", "chosen level kept");
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Add anyway");
  await page.screenshot({ path: join(QA, "dup-warning-light.png") });
});
await step("Cancel closes the dialog and saves nothing", async () => {
  // Catches: Cancel saving anyway, or leaving the dialog open.
  const d = dlgOf(page);
  await d.getByRole("button", { name: "Cancel", exact: true }).click();
  await d.waitFor({ state: "hidden" });
  await page.reload();
  eq(count(A, "skill"), "1", "skills");
  await sec(page, "skill").getByRole("button", { name: /C#/ }).first().waitFor();
  eq(await sec(page, "skill").getByRole("button", { name: /C#/ }).count(), 1, "chips");
});
await step("the dialog is clean when reopened after the warning (no stale warning)", async () => {
  const d = await openAdd(page, "skill");
  eq(await d.getByRole("status").filter({ hasText: "You already have" }).count(), 0, "warning");
  eq(await d.getByLabel("Skill", { exact: true }).inputValue(), "", "title");
  await page.keyboard.press("Escape"); await d.waitFor({ state: "hidden" });
});
await step("repeat, then 'Add anyway' saves: two entries", async () => {
  // Catches: Add anyway not carrying the confirmation to the server, or dropping the typed level.
  const d = await addSkill(page, "c# ", "beginner");
  await d.getByRole("button", { name: "Add anyway", exact: true }).click();
  await d.waitFor({ state: "hidden" });
  eq(count(A, "skill", "lower(trim(title)) = 'c#'"), "2", "C# entries");
  eq(count(A, "skill", "lower(title) = 'c#' and level = 'beginner'"), "1", "level of the second");
});
await step("editing a twin's level saves without a warning", async () => {
  // Catches: warning on every edit of an entry that merely has a twin.
  await page.reload();
  await sec(page, "skill").getByRole("button", { name: /c#.*Beginner/i }).click();
  const d = dlgOf(page);
  await d.getByLabel("Level").selectOption("advanced");
  await d.getByRole("button", { name: "Save changes" }).click();
  await d.waitFor({ state: "hidden" });
  eq(count(A, "skill", "level = 'advanced'"), "1", "advanced");
});
await step("renaming a skill into an existing title warns with 'Save anyway'; Save anyway saves, Cancel does not", async () => {
  // Catches: a rename that silently creates a duplicate, or a Save anyway that is not offered on edit.
  const d0 = await addSkill(page, "Rust", "beginner");
  await d0.waitFor({ state: "hidden" });
  await page.reload();
  await sec(page, "skill").getByRole("button", { name: /Rust/ }).click();
  const d = dlgOf(page);
  await d.getByLabel("Skill", { exact: true }).fill("C#");
  await d.getByRole("button", { name: "Save changes" }).click();
  await d.getByRole("status").filter({ hasText: WARN("C#", "Skills") }).waitFor();
  eq(await d.getByRole("button", { name: "Add anyway" }).count(), 0, "no 'Add anyway' on edit");
  eq(count(A, "skill", "title = 'Rust'"), "1", "still Rust in DB");
  await d.getByRole("button", { name: "Cancel", exact: true }).click(); await d.waitFor({ state: "hidden" });
  eq(count(A, "skill", "title = 'Rust'"), "1", "Cancel changed nothing");
  await sec(page, "skill").getByRole("button", { name: /Rust/ }).click();
  await d.getByLabel("Skill", { exact: true }).fill("C#");
  await d.getByRole("button", { name: "Save changes" }).click();
  await d.getByRole("button", { name: "Save anyway", exact: true }).click();
  await d.waitFor({ state: "hidden" });
  eq(count(A, "skill", "title = 'C#'"), "2", "C# entries now (one was advanced twin 'c#')"); // the original and the renamed Rust
});

console.log("== Experience: title plus company");
await step("same title at another company: no warning; same company again: warning; another type is independent", async () => {
  // Catches: org ignored (false positive) or title-only matching for experience (false negative).
  let d = await addExp(page, "Backend Engineer", "Acme"); await d.waitFor({ state: "hidden" });
  d = await addExp(page, "Backend Engineer", "Globex"); await d.waitFor({ state: "hidden" });
  eq(count(A, "experience"), "2", "experiences");
  d = await addExp(page, "backend  engineer", " ACME ");
  const note = d.getByRole("status").filter({ hasText: WARN("Backend Engineer", "Experience") });
  await note.waitFor();
  eq(count(A, "experience"), "2", "nothing saved");
  eq(await d.getByLabel("Company").inputValue(), " ACME ", "typed company kept");
  await d.getByRole("button", { name: "Cancel", exact: true }).click(); await d.waitFor({ state: "hidden" });
  eq(count(A, "experience"), "2", "after cancel");
});
await step("Turkish case folding: 'ISPARTA' vs 'ısparta' skills warn", async () => {
  // Catches: plain toLowerCase (I -> i) instead of Turkish-aware folding.
  let d = await addSkill(page, "Işık Tasarımı", "beginner"); await d.waitFor({ state: "hidden" });
  d = await addSkill(page, "IŞIK TASARIMI", "beginner");
  await d.getByRole("status").filter({ hasText: "You already have" }).waitFor();
  await d.getByRole("button", { name: "Cancel", exact: true }).click(); await d.waitFor({ state: "hidden" });
});

console.log("== Warning interaction (keyboard, double submit, focus)");
await step("after the warning, retyping another EXISTING title and pressing Enter warns again for that title and saves nothing", async () => {
  // Catches: Enter submitting with the old confirmation (silently saving a duplicate), or a stale warning naming the old title.
  let d = await addSkill(page, "Zig", "beginner"); await d.waitFor({ state: "hidden" });
  d = await addSkill(page, "Nim", "beginner"); await d.waitFor({ state: "hidden" });
  const before = count(A, "skill");
  d = await addSkill(page, "zig", "beginner");
  await d.getByRole("status").filter({ hasText: WARN("Zig", "Skills") }).waitFor();
  const title = d.getByLabel("Skill", { exact: true });
  await title.fill("NIM");
  await title.press("Enter");
  await d.getByRole("status").filter({ hasText: WARN("Nim", "Skills") }).waitFor();
  eq(await d.getByRole("status").filter({ hasText: WARN("Zig", "Skills") }).count(), 0, "old warning gone");
  eq(count(A, "skill"), before, "nothing saved by Enter");
  await d.getByRole("button", { name: "Cancel", exact: true }).click(); await d.waitFor({ state: "hidden" });
  eq(count(A, "skill"), before, "after cancel");
});
await step("after the warning, changing the title to a NEW one and pressing Enter saves it (no confirmation needed)", async () => {
  // Catches: a leftover warning blocking a title that is no longer a duplicate.
  const before = Number(count(A, "skill"));
  let d = await addSkill(page, "zig", "beginner");
  await d.getByRole("status").filter({ hasText: "You already have" }).waitFor();
  const title = d.getByLabel("Skill", { exact: true });
  await title.fill("Odin");
  await title.press("Enter");
  await d.waitFor({ state: "hidden" });
  eq(count(A, "skill"), String(before + 1), "one new entry");
  eq(count(A, "skill", "title = 'Odin'"), "1", "Odin saved");
});
await step("double-clicking 'Add anyway' creates exactly one new entry", async () => {
  // Catches: a double submit storing the duplicate twice.
  const before = Number(count(A, "skill", "lower(title) = 'zig'"));
  const d = await addSkill(page, "ZIG", "beginner");
  await d.getByRole("button", { name: "Add anyway", exact: true }).dblclick();
  await d.waitFor({ state: "hidden" });
  await new Promise((r) => setTimeout(r, 800));
  eq(count(A, "skill", "lower(title) = 'zig'"), String(before + 1), "Zig entries");
});
await step("pressing Enter on 'Add anyway' (keyboard) saves one entry", async () => {
  // Catches: the confirmation being mouse-only.
  const before = Number(count(A, "skill", "lower(title) = 'nim'"));
  const d = await addSkill(page, "nim", "beginner");
  await d.getByRole("status").filter({ hasText: "You already have" }).waitFor();
  await page.waitForFunction(() => document.activeElement?.textContent?.trim() === "Add anyway");
  await page.keyboard.press("Enter");
  await d.waitFor({ state: "hidden" });
  eq(count(A, "skill", "lower(title) = 'nim'"), String(before + 1), "Nim entries");
});
await step("after a server error (invalid link) focus stays on the dialog's submit button, and Shift+Tab stays inside the dialog", async () => {
  // Catches: focus dropping to <body> (behind the modal) when the form re-renders with an error.
  // (The dialog's Tab trap is a separate, app-wide matter and is not asserted here.)
  const d = await openAdd(page, "project");
  await d.getByLabel("Project name").fill("Focus Project");
  await d.getByLabel("Repository or demo link").evaluate((el) => { el.type = "text"; });
  await d.getByLabel("Repository or demo link").fill("javascript:alert(1)");
  await d.getByRole("button", { name: "Add", exact: true }).click();
  await d.getByRole("alert").filter({ hasText: "http" }).waitFor();
  const active = () => page.evaluate(() => { const a = document.activeElement; return { tag: a?.tagName, text: a?.textContent?.trim(), inDialog: !!a?.closest('[role="dialog"]') }; });
  const a0 = await active();
  if (a0.tag === "BODY" || !a0.inDialog || a0.text !== "Add") throw new Error(`focus after the error: ${JSON.stringify(a0)}`);
  await page.keyboard.press("Shift+Tab");
  const a1 = await active();
  if (!a1.inDialog) throw new Error(`focus left the dialog after Shift+Tab: ${JSON.stringify(a1)}`);
  await page.keyboard.press("Escape"); await d.waitFor({ state: "hidden" });
  eq(count(A, "project"), "0", "nothing saved");
});

console.log("== Isolation");
const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const pageB = await ctxB.newPage(); watch(pageB, "B");
await register(pageB, "Bob Dup", B);
await step("user B adding 'C#' gets no warning from A's data", async () => {
  // Catches: the duplicate lookup not being scoped to the signed-in user.
  const d = await addSkill(pageB, "C#", "advanced");
  await d.waitFor({ state: "hidden" });
  eq(await pageB.getByText("You already have").count(), 0, "warning");
  eq(count(B, "skill", "title = 'C#'"), "1", "B's C#");
});

console.log("== Outline button border in light mode");
await step("Settings 'Download my data (JSON)' has a visible border against the background", async () => {
  // Catches: an outline button whose border is the same colour as the page (invisible in light mode).
  const c = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "light", storageState: await ctxA.storageState() });
  const p = await c.newPage(); watch(p, "settings");
  await p.goto(`${BASE}/settings`);
  const link = p.getByRole("link", { name: "Download my data (JSON)" });
  await link.waitFor();
  const r = await link.evaluate((el) => {
    const cs = getComputedStyle(el);
    let bg = null;
    for (let n = el.parentElement; n && !bg; n = n.parentElement) { const b = getComputedStyle(n).backgroundColor; if (!/rgba\(0, 0, 0, 0\)|transparent/.test(b)) bg = b; }
    return { border: cs.borderTopColor, width: cs.borderTopWidth, style: cs.borderTopStyle, bg: bg ?? "rgb(255, 255, 255)" };
  });
  const rgb = (s) => (s.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  const [b, g] = [rgb(r.border), rgb(r.bg)];
  const dist = Math.max(...b.map((v, i) => Math.abs(v - g[i])));
  if (r.style === "none" || parseFloat(r.width) < 1) throw new Error(`no border: ${JSON.stringify(r)}`);
  if (dist < 40) throw new Error(`border ${r.border} is too close to background ${r.bg} (max channel diff ${dist})`);
  await p.screenshot({ path: join(QA, "settings-outline-button-light.png"), clip: { x: 200, y: 0, width: 900, height: 700 } });
  await c.close();
});

await step("no browser errors", async () => { eq([...new Set(problems)].join(" || "), "", "problems"); });

console.log("== Cleanup");
sql(`delete from "user" where email in ('${A}','${B}')`);
eq(sql(`select (select count(*) from "user")||'|'||(select count(*) from profile_item)`), "0|0", "leftovers");
console.log("  PASS  test data removed");
await browser.close();
console.log(`\nbrowser console/page errors: ${problems.length}`);
console.log(`RESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
