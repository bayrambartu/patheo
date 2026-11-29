// Real-browser end-to-end test of the GitHub import (plan-v1 G1/G2), using the fixture GitHub client.
// Fixture server only: ANALYZER_FIXTURE=1 AI_MONTHLY_LIMIT=3 GITHUB_FIXTURE=1. No GitHub, no network.
//   node tests/e2e/github.mjs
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
const pageA = await ctxA.newPage(); watch(pageA, "A"); capture(pageA);
const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const pageB = await ctxB.newPage(); watch(pageB, "B");
const ctxB2 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const pageB2 = await ctxB2.newPage(); watch(pageB2, "B2");
const anon = await browser.newContext();
const A = email("a"), B = email("b"), B2 = email("b2"), G = email("g");
await register(pageA, "Gita Hub", A);
await register(pageB, "Bob NoLink", B, "bobs own different passphrase");
await register(pageB2, "Bea Linked", B2, "beas own different passphrase");
const uidA = userId(A), uidB = userId(B), uidB2 = userId(B2);
const link = (uid, tag) => sql(`insert into account (user_id,type,provider,provider_account_id,access_token) values ('${uid}','oauth','github','fx-${tag}-${ts}','FAKE-GH-TOKEN-${tag}')`);
const snapRow = (uid) => sql(`select coalesce((select username||'|'||repo_count||'|'||fetched_at::text||'|'||repos::text from github_snapshot where user_id='${uid}'),'(none)')`);
const items = (uid) => sql(`select string_agg(source||'|'||type||'|'||title||'|'||coalesce(evidence_url,'-')||'|'||coalesce(description,'<null>')||'|'||coalesce(level,'<null>')||'|'||skills::text, E'\n' order by title) from profile_item where user_id='${uid}'`);
const countItems = (uid, where = "true") => Number(sql(`select count(*) from profile_item where user_id='${uid}' and ${where}`));
const githubItems = (uid) => countItems(uid, "source='github'");
const rel = (p) => p.locator("body");
const PROJECTS = { "patheo-web": "Job-search agenda and tailored CVs", "go-url-shortener": "A tiny URL shortener written in Go" };

console.log("== Not linked");
await step("settings offers to connect; the import page explains and links back to settings", async () => {
  // Catches: the import page showing data or crashing for a user with no GitHub account.
  await pageA.goto(`${BASE}/settings`);
  await pageA.getByRole("button", { name: "Connect GitHub" }).waitFor();
  eq(await pageA.getByRole("button", { name: "Fetch my repositories" }).count(), 0, "fetch button");
  await pageA.goto(`${BASE}/profile/github`);
  await pageA.getByRole("heading", { name: "GitHub isn't connected" }).waitFor();
  await pageA.getByRole("link", { name: "Go to Settings" }).waitFor();
  eq(await pageA.getByRole("checkbox").count(), 0, "checkboxes");
});

console.log("== Fetching");
link(uidA, "a");
let refreshReq;
await step("linked: Fetch gives 'Repositories fetched.' and a snapshot of THIS user with 5 repos (the fork excluded) and the detected technologies", async () => {
  // Catches: forks leaking in, a snapshot saved for the wrong user, manifest detection broken.
  await pageA.goto(`${BASE}/settings`);
  await pageA.getByText("Connected").first().waitFor();
  captured.last = null;
  await pageA.getByRole("button", { name: "Fetch my repositories" }).click();
  await pageA.getByText("Repositories fetched.").waitFor();
  refreshReq = await until(() => captured.last, "the refresh request");
  eq(sql(`select repo_count||'|'||jsonb_array_length(repos)||'|'||username from github_snapshot where user_id='${uidA}'`), "5|5|fixture-user", "snapshot");
  const t = sql(`select repos::text||technologies::text from github_snapshot where user_id='${uidA}'`);
  lacks(t, "forked-library", "fork");
  for (const tech of ["React", "Next.js", "TypeScript", "Go", "Gin", "Django", "Docker"]) has(t, tech, "technology " + tech);
  eq(sql(`select count(*) from github_snapshot`), "1", "only A has a snapshot");
});

await step("a second refresh right after the first is refused with the cool-down message and fetched_at does not change", async () => {
  // Catches: refresh used to burn GitHub's API budget or to hammer the service.
  const fetchedAt = () => sql(`select fetched_at::text from github_snapshot where user_id='${uidA}'`);
  const before = fetchedAt();
  const res = await replay(ctxA, refreshReq);
  eq(res.status() < 500, true, "status " + res.status());
  has(await res.text(), "You fetched your repositories a moment ago", "message");
  eq(fetchedAt(), before, "fetched_at");
  await pageA.goto(`${BASE}/settings`);
  await pageA.getByRole("button", { name: "Fetch my repositories" }).click();
  await pageA.getByText(/You fetched your repositories a moment ago\. Try again in \d+ minutes?\./).waitFor();
  eq(fetchedAt(), before, "fetched_at after the UI attempt");
});
await step("two refreshes fired at the same moment: exactly one runs, the other gets 'A refresh is already running.' (or the cool-down message)", async () => {
  // Catches: concurrent refreshes both hitting GitHub and both writing the snapshot.
  sql(`update github_snapshot set fetched_at = fetched_at - interval '1 hour' where user_id='${uidA}'`);
  const before = sql(`select fetched_at::text from github_snapshot where user_id='${uidA}'`);
  const [r1, r2] = await Promise.all([replay(ctxA, refreshReq), replay(ctxA, refreshReq)]);
  const texts = [await r1.text(), await r2.text()];
  const refused = texts.filter((t) => t.includes("A refresh is already running.") || t.includes("You fetched your repositories a moment ago"));
  eq(refused.length, 1, "exactly one of the two is refused: " + texts.map((t) => t.slice(0, 80)).join(" || "));
  const after = sql(`select fetched_at::text from github_snapshot where user_id='${uidA}'`);
  eq(after !== before, true, "one of them did refresh");
  eq(sql(`select count(*) from github_snapshot where user_id='${uidA}'`), "1", "one snapshot row");
});

console.log("== Review and import");
const box = (p, name) => p.getByRole("checkbox", { name, exact: true });
let importReq;
await step("review page: nothing is pre-checked; descriptions are GitHub's verbatim; a repo without one says so; the fork is never listed", async () => {
  // Catches: pre-selected imports (consent), rewritten descriptions (fabrication), the fork showing up.
  await pageA.goto(`${BASE}/profile/github`);
  await box(pageA, "patheo-web").waitFor();
  eq(await pageA.locator('input[type="checkbox"]:checked').count(), 0, "checked boxes");
  const t = norm(await pageA.locator("main, body").first().innerText());
  for (const [name, d] of Object.entries(PROJECTS)) { await box(pageA, name).waitFor(); has(t, d, "description of " + name); }
  const django = pageA.locator("div.rounded-lg").filter({ has: box(pageA, "django-blog") });
  has(norm(await django.innerText()), "No description on GitHub", "django-blog");
  lacks(t, "forked-library", "fork"); lacks(t, "Not my code", "fork description");
  await box(pageA, "old-experiments").waitFor(); await box(pageA, "dotfiles").waitFor();
  await pageA.getByRole("link", { name: "View patheo-web on GitHub (opens in a new tab)" }).waitFor();
  eq(await pageA.getByRole("link", { name: "View patheo-web on GitHub (opens in a new tab)" }).getAttribute("href"), "https://github.com/fixture-user/patheo-web", "evidence link");
  await pageA.screenshot({ path: join(SHOTS, "gh01-review.png"), fullPage: true });
});
await step("labels read as words: the skill name and its percentage are separated by a space in the accessible name", async () => {
  // Catches: a screen reader announcing "TypeScript53%" because the inline span has no whitespace before it.
  const name = await pageA.getByRole("checkbox", { name: /^TypeScript\s*\d+% of your public code$/ }).evaluate((el) => el.labels[0].textContent);
  eq(/^TypeScript \d+% of your public code$/.test(name.trim()), true, "label text " + JSON.stringify(name));
});
await step("Select all / Select none work; importing 3 projects and 1 skill adds exactly those, as GitHub entries with the evidence URL, verbatim descriptions and no skill level", async () => {
  // Catches: invented facts (a level, a rewritten description), extra rows, missing evidence links.
  const before = countItems(uidA);
  await pageA.getByRole("button", { name: "Select all" }).click();
  eq(await pageA.locator('input[type="checkbox"]:checked').count() >= 6, true, "select all");
  await pageA.getByRole("button", { name: "Select none" }).click();
  eq(await pageA.locator('input[type="checkbox"]:checked').count(), 0, "select none");
  for (const n of ["patheo-web", "go-url-shortener", "django-blog"]) await box(pageA, n).check();
  await pageA.getByRole("checkbox", { name: /^TypeScript\s*\d+% of your public code$/ }).check();
  captured.last = null;
  await pageA.getByRole("button", { name: "Add selected to profile" }).click();
  await pageA.getByText("Added to your profile. You can edit or delete them there.").waitFor();
  importReq = await until(() => captured.last, "the import request");
  eq(countItems(uidA) - before, 4, "rows added");
  eq(githubItems(uidA), 4, "github rows");
  const row = (title) => sql(`select type||'|'||source||'|'||coalesce(evidence_url,'-')||'|'||coalesce(description,'<null>')||'|'||coalesce(level,'<null>')||'|'||skills::text from profile_item where user_id='${uidA}' and title='${title}'`);
  const web = row("patheo-web");
  has(web, "project|github|https://github.com/fixture-user/patheo-web|Job-search agenda and tailored CVs|<null>|", "patheo-web");
  for (const s of ["React", "Next.js", "TypeScript"]) has(web, s, "skill " + s);
  has(row("go-url-shortener"), "project|github|https://github.com/fixture-user/go-url-shortener|A tiny URL shortener written in Go|<null>|", "go");
  for (const s of ["Go", "Gin"]) has(row("go-url-shortener"), s, "skill " + s);
  has(row("django-blog"), "project|github|https://github.com/fixture-user/django-blog|<null>|<null>|", "django-blog keeps a missing description missing");
  eq(row("TypeScript"), "skill|github|-|<null>|<null>|{}", "TypeScript skill: no level, no description, no evidence");
  eq(countItems(uidA, "title in ('old-experiments','dotfiles','forked-library')"), 0, "unselected repos");
  await pageA.goto(`${BASE}/profile`);
  await until(async () => { const t = norm(await pageA.locator("body").innerText()); return ["patheo-web", "go-url-shortener", "django-blog", "TypeScript"].every((n) => t.includes(n)); }, "the imported entries on the profile page");
});
await step("after re-fetching, imported entries show 'Already in your profile' and cannot be selected; a forged import of the same keys adds no duplicates", async () => {
  // Catches: duplicate entries on re-import (privacy-neutral but a data-quality bug).
  const before = items(uidA);
  sql(`update github_snapshot set fetched_at = fetched_at - interval '1 hour' where user_id='${uidA}'`); // past any refresh cool-down
  await pageA.goto(`${BASE}/settings`);
  await pageA.getByRole("button", { name: "Fetch my repositories" }).click();
  await pageA.getByText("Repositories fetched.").waitFor();
  await pageA.goto(`${BASE}/profile/github`);
  await box(pageA, "dotfiles").waitFor();
  const done = pageA.locator("div.rounded-lg").filter({ has: pageA.locator("input:disabled") });
  eq(await done.count() >= 4, true, "disabled rows");
  has(norm(await pageA.locator("div.rounded-lg").filter({ hasText: "patheo-web" }).first().innerText()), "Already in your profile", "label");
  eq(await pageA.locator("input[disabled]").count() >= 4, true, "disabled checkboxes");
  await pageA.getByRole("button", { name: "Select all" }).click();
  eq(await pageA.locator('input[disabled]:checked').count(), 0, "disabled boxes are never checked by Select all");
  const res = await replay(ctxA, importReq);
  eq(res.status() < 500, true, "status " + res.status());
  eq(items(uidA), before, "profile entries after the forged re-import");
});

await step("a stale import form (opened before the repositories were refreshed) is refused and adds nothing", async () => {
  // Catches: importing proposals the user never saw (the snapshot changed under the form).
  sql(`delete from profile_item where user_id='${uidA}' and title='dotfiles'`);
  const before = items(uidA);
  const res = await replay(ctxA, importReq, [["repo:1001", "repo:1006"]]);
  has(await res.text(), "refreshed since you opened this page", "message");
  eq(items(uidA), before, "A's profile");
});

console.log("== Forged requests");
await step("[5] B (no GitHub linked): refresh, import and disconnect replays of A's requests change nothing of A", async () => {
  // Catches: actions that read a snapshot or account by anything other than the session user.
  const aSnap = snapRow(uidA), aItems = items(uidA), aAcct = sql(`select count(*) from account where user_id='${uidA}'`);
  const r1 = await replay(ctxB, refreshReq);
  eq(r1.status() < 500, true, "refresh status");
  has(await r1.text(), "Connect GitHub first.", "B refresh");
  const r2 = await replay(ctxB, importReq);
  eq(r2.status() < 500, true, "import status");
  const t2 = await r2.text();
  eq(t2.includes("Connect GitHub first.") || t2.includes("Fetch your GitHub repositories first."), true, "B import message: " + t2.slice(0, 120));
  eq(githubItems(uidB), 0, "B items"); eq(snapRow(uidB), "(none)", "B snapshot");
  for (const [who, ctx] of [["anonymous", anon]]) for (const req of [refreshReq, importReq]) {
    const r = await replay(ctx, req); eq(r.status() < 500, true, `${who} status ${r.status()}`);
  }
  eq(snapRow(uidA), aSnap, "A snapshot"); eq(items(uidA), aItems, "A items"); eq(sql(`select count(*) from account where user_id='${uidA}'`), aAcct, "A account");
});
await step("[5] B with their own linked account sees only their own data and cannot import A's selection into A", async () => {
  // Catches: cross-user reads of github_snapshot (the page and the import are both scoped by user).
  sql(`update github_snapshot set username='a-marker-login' where user_id='${uidA}'`);
  link(uidB2, "b2");
  await pageB2.goto(`${BASE}/profile/github`);
  await pageB2.getByRole("heading", { name: "Fetch your repositories first" }).waitFor();
  lacks(await pageB2.content(), "a-marker-login", "A's snapshot");
  await pageB2.getByRole("button", { name: "Fetch my repositories" }).click();
  await box(pageB2, "patheo-web").waitFor({ timeout: 15000 }).catch(async () => { await pageB2.reload(); await box(pageB2, "patheo-web").waitFor(); });
  lacks(await pageB2.content(), "a-marker-login", "A's snapshot");
  eq(sql(`select username from github_snapshot where user_id='${uidB2}'`), "fixture-user", "B2's own snapshot");
  const aItems = items(uidA);
  const r = await replay(ctxB2, importReq); // A's keys, B2's cookies: lands in B2's own profile only
  eq(r.status() < 500, true, "status");
  eq(items(uidA), aItems, "A's profile");
  eq(sql(`select count(*) from profile_item where user_id='${uidA}' and source='github'`), "4", "A still has exactly 4");
  sql(`update github_snapshot set username='fixture-user' where user_id='${uidA}'`);
});
await step("[5] a key that only exists in another user's snapshot imports nothing for A", async () => {
  // Catches: proposals built from a snapshot other than the session user's.
  sql(`update github_snapshot set repos = jsonb_set(jsonb_set(jsonb_set(repos, '{0,id}', '"9999"'), '{0,name}', '"b2-secret-repo"'), '{0,fullName}', '"fixture-user/b2-secret-repo"') where user_id='${uidB2}'`);
  const before = items(uidA);
  await replay(ctxA, importReq, [["repo:1001", "repo:9999"], ["repo:1002", "repo:9999"], ["repo:1003", "repo:9999"]]);
  eq(items(uidA), before, "A's profile");
  eq(countItems(uidA, "title='b2-secret-repo'"), 0, "B's repo name in A's profile");
});
await step("[5] an import that would exceed the 200-entry limit is refused with a message and adds nothing", async () => {
  // Catches: the profile size limit being bypassed through import.
  sql(`delete from profile_item where user_id='${uidB2}'`);
  sql(`insert into profile_item (user_id,type,title) select '${uidB2}','skill','filler '||g from generate_series(1,199) g`);
  await pageB2.goto(`${BASE}/profile/github`);
  await box(pageB2, "dotfiles").waitFor();
  await box(pageB2, "dotfiles").check(); await box(pageB2, "old-experiments").check();
  await pageB2.getByRole("button", { name: "Add selected to profile" }).click();
  await pageB2.getByText(/up to 200 profile entries/).waitFor();
  eq(countItems(uidB2), 199, "B2 entries");
});
await step("[5] garbage keys, over-long keys and 300 keys are refused or ignored without a 500 and add nothing", async () => {
  // Catches: unbounded or unvalidated key lists reaching the database.
  const before = items(uidA);
  const garbage = await replay(ctxA, importReq, [["repo:1001", "zzz"], ["repo:1002", "x".repeat(300)], ["repo:1003", "../../etc/passwd"], ["skill:typescript", "skill:nope"]]);
  eq(garbage.status() < 500, true, "garbage status " + garbage.status());
  eq(items(uidA), before, "after garbage");
  const ct = importReq.headers["content-type"]; const boundary = /boundary=(.+)$/.exec(ct)[1];
  const base = importReq.body.toString();
  const extra = Array.from({ length: 300 }, (_, i) => `--${boundary}\r\nContent-Disposition: form-data; name="key"\r\n\r\nrepo:${5000 + i}\r\n`).join("");
  const body = base.replace(`--${boundary}--`, extra + `--${boundary}--`);
  const h = { ...importReq.headers }; delete h.cookie; delete h["content-length"];
  const big = await ctxA.request.post(importReq.url, { headers: h, data: Buffer.from(body), maxRedirects: 0 });
  eq(big.status() < 500, true, "300 keys status " + big.status());
  const bigText = await big.text();
  if (!bigText.includes("at most 200")) console.log(`        note: 300 keys answered with status ${big.status()} and no error message (ignored, nothing added)`);
  eq(items(uidA), before, "after 300 keys");
});

console.log("== Look and feel");
await step("dark mode and a 390px phone on /profile/github: no sideways scrolling", async () => {
  // Catches: long repo names or descriptions pushing the page wider than the screen.
  const dark = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: "dark", storageState: await ctxA.storageState() });
  const p = await dark.newPage(); watch(p, "dark");
  await p.goto(`${BASE}/profile/github`); await box(p, "dotfiles").waitFor();
  await p.screenshot({ path: join(SHOTS, "gh02-dark.png"), fullPage: true });
  await dark.close();
  const m = await browser.newContext({ viewport: { width: 390, height: 800 }, storageState: await ctxA.storageState() });
  const mp = await m.newPage(); watch(mp, "mobile");
  await mp.goto(`${BASE}/profile/github`); await box(mp, "dotfiles").waitFor();
  await mp.screenshot({ path: join(SHOTS, "gh03-mobile.png"), fullPage: true });
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  if (overflow > 1) throw new Error(`page overflows by ${overflow}px`);
  await m.close();
});

console.log("== Disconnect");
let disconnectReq;
await step("[6] a user with a password: Disconnect (with confirmation) deletes the account row and snapshot but keeps imported entries", async () => {
  // Catches: disconnect deleting the user's own profile entries, or leaving the token behind.
  await pageA.goto(`${BASE}/settings`);
  await pageA.getByRole("button", { name: "Disconnect GitHub" }).click();
  await pageA.getByRole("button", { name: "Keep connected" }).click();
  eq(sql(`select count(*) from account where user_id='${uidA}' and provider='github'`), "1", "kept");
  await pageA.getByRole("button", { name: "Disconnect GitHub" }).click();
  captured.last = null;
  await pageA.getByRole("button", { name: "Yes, disconnect" }).click();
  await pageA.getByRole("button", { name: "Connect GitHub" }).waitFor();
  await pageA.getByRole("status").filter({ hasText: "GitHub disconnected. Imported entries stay on your profile." }).waitFor();
  await until(async () => (await pageA.evaluate(() => document.activeElement?.id)) === "github-title", "focus on the GitHub section heading");
  disconnectReq = await until(() => captured.last, "the disconnect request");
  eq(sql(`select count(*) from account where user_id='${uidA}' and provider='github'`), "0", "account row");
  eq(snapRow(uidA), "(none)", "snapshot");
  eq(githubItems(uidA), 4, "imported entries stay");
  eq(sql(`select count(*) from account where access_token like 'FAKE-GH-TOKEN-a'`), "0", "token gone");
});
await step("[6] importing after disconnecting is refused ('Connect GitHub first.') and adds nothing", async () => {
  // Catches: a stale snapshot or form still importing after the user revoked the link.
  const before = items(uidA);
  const res = await replay(ctxA, importReq);
  has(await res.text(), "Connect GitHub first.", "message");
  eq(items(uidA), before, "A's profile");
});
await step("[6] a GitHub-only user: Disconnect is replaced by the explanation, and a forged disconnect is refused", async () => {
  // Catches: locking a user out of their only way to sign in.
  const ctx = await browser.newContext(); const p = await ctx.newPage(); watch(p, "G");
  await register(p, "Gil GithubOnly", G);
  const gid = userId(G);
  sql(`update "user" set password_hash=null where id='${gid}'`);
  link(gid, "g");
  await p.goto(`${BASE}/settings`);
  await p.getByText("GitHub is your only way to sign in").waitFor();
  eq(await p.getByRole("button", { name: "Disconnect GitHub" }).count(), 0, "disconnect button");
  await p.getByRole("link", { name: "Set a password" }).first().waitFor();
  const res = await replay(ctx, disconnectReq);
  eq(res.status() < 500, true, "status " + res.status());
  has(await res.text(), "Set a password first", "refusal");
  eq(sql(`select count(*) from account where user_id='${gid}' and provider='github'`), "1", "account row stays");
  await ctx.close();
});
await step("[5] replaying A's disconnect as B or anonymously leaves a re-linked A connected", async () => {
  // Catches: a disconnect action that takes the target from the request.
  link(uidA, "a2");
  for (const [who, ctx] of [["B", ctxB], ["B2", ctxB2], ["anonymous", anon]]) {
    const res = await replay(ctx, disconnectReq);
    eq(res.status() < 500, true, `${who} status ${res.status()}`);
    eq(sql(`select count(*) from account where user_id='${uidA}' and provider='github'`), "1", `${who}: A stays linked`);
  }
  eq(sql(`select count(*) from account where user_id='${uidB2}' and provider='github'`), "0", "B2's own link was removed by B2's own (valid) disconnect, as designed");
});
await step("no browser errors on the GitHub pages", async () => {
  eq([...new Set(problems.filter((x) => /^\[(A|dark|mobile|G)\]/.test(x)))].join(" || "), "", "problems");
});

console.log("== Cleanup");
await anon.close();
sql(`delete from "user" where email in ('${A}','${B}','${B2}','${G}')`);
eq(sql(`select (select count(*) from "user")||'|'||(select count(*) from profile_item)||'|'||(select count(*) from account)||'|'||(select count(*) from github_snapshot)`), "0|0|0|0", "leftovers");
console.log("  PASS  test data removed");
await browser.close();
console.log(`\nbrowser console/page errors: ${problems.length}`);
for (const c of [...new Set(problems)].slice(0, 10)) console.log("  - " + c);
console.log(`RESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
