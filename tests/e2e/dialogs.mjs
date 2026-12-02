// Real-browser test of dialog keyboard focus: the Add-project dialog (profile) and Log application (tracker).
//   node tests/e2e/dialogs.mjs        (default server)
import { execSync } from "node:child_process";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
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

const browser = await chromium.launch();
const mail = `dlg.${Date.now()}@example.com`;
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
page.on("console", (m) => { if (m.type() === "error") problems.push(`console.error: ${m.text().slice(0, 200)}`); });
await page.goto(`${BASE}/register`);
await page.getByLabel("Name").fill("Dana Dialog");
await page.getByLabel("Email").fill(mail);
await page.getByLabel("Password").fill("correct horse battery");
await page.getByRole("button", { name: "Create account" }).click();
await page.waitForURL("**/tracker");

const where = () => page.evaluate(() => {
  const a = document.activeElement;
  return { tag: a?.tagName, id: a?.id, text: (a?.textContent ?? "").trim().slice(0, 30), inDialog: !!a?.closest('[role="dialog"]') };
});
const frames = (n = 2) => page.evaluate((k) => new Promise((r) => { const f = (i) => (i ? requestAnimationFrame(() => f(i - 1)) : r()); f(k); }), n);

const CASES = [
  { name: "profile Add project", path: "/profile", open: (p) => p.locator('section[aria-labelledby="section-project"]').getByRole("button", { name: "Add" }), firstId: "title" },
  { name: "tracker Log application", path: "/tracker", open: (p) => p.getByRole("button", { name: "Log application" }).first(), firstId: "company" },
];
for (const c of CASES) {
  console.log(`== ${c.name}`);
  await page.goto(`${BASE}${c.path}`);
  const trigger = c.open(page);
  await trigger.waitFor();
  const dlg = page.getByRole("dialog");
  await step("on open, focus is inside the dialog on the first field", async () => {
    // Catches: focus staying on the trigger so the keyboard works on the page behind the modal.
    await trigger.click();
    await dlg.waitFor();
    await frames(2);
    const w = await where();
    if (!w.inDialog) throw new Error(`focus outside the dialog: ${JSON.stringify(w)}`);
    eq(w.id, c.firstId, "focused field id");
  });
  for (const [label, key] of [["Tab", "Tab"], ["Shift+Tab", "Shift+Tab"]]) {
    await step(`20 back-to-back ${label} presses never leave the dialog (checked after each)`, async () => {
      // Catches: the focus escaping to the page behind, to <body>, or to a focus-guard span on fast key repeats.
      for (let i = 1; i <= 20; i++) {
        await page.keyboard.press(key);
        const w = await where();
        if (!w.inDialog) throw new Error(`${label} #${i} left the dialog: ${JSON.stringify(w)}`);
      }
    });
  }
  await step("held-down style: 25 Tab key events dispatched in one task stay inside", async () => {
    // Catches: a one-frame-late refocus that fast repeats outrun (the events here have no frame between them).
    await page.evaluate(() => { for (let i = 0; i < 25; i++) { const t = document.activeElement ?? document.body; t.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", code: "Tab", bubbles: true, cancelable: true })); } });
    const w = await where();
    if (!w.inDialog) throw new Error(`focus left after synthetic Tabs: ${JSON.stringify(w)}`);
  });
  await step("Escape closes the dialog and focus returns to the trigger", async () => {
    // Catches: focus lost to <body> after closing, a keyboard user losing their place.
    await page.keyboard.press("Escape");
    await dlg.waitFor({ state: "hidden" });
    await frames(2);
    const same = await trigger.evaluate((el) => el === document.activeElement);
    if (!same) throw new Error(`focus is on ${JSON.stringify(await where())}, not the trigger`);
  });
}

await step("no browser errors", async () => { eq([...new Set(problems)].join(" || "), "", "problems"); });
console.log("== Cleanup");
sql(`delete from "user" where email='${mail}'`);
eq(sql(`select (select count(*) from "user")||'|'||(select count(*) from application)||'|'||(select count(*) from profile_item)`), "0|0|0", "leftovers");
console.log("  PASS  test data removed");
await browser.close();
console.log(`\nbrowser console/page errors: ${problems.length}`);
console.log(`RESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
