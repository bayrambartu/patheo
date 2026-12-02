// Real-browser end-to-end test of account management (plan-v1 A1/F1):
// change/set password, "Download my data", delete account. Default server (no fixture).
//   node tests/e2e/account.mjs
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
/** Gives a user a row in every table the product keeps per user. Returns the ids. */
function seed(mail, company, tag) {
  const uid = userId(mail);
  const appId = sql(`select id from application where user_id='${uid}' and company='${company}'`);
  sql(`insert into profile_item (user_id,type,title,description) values ('${uid}','experience','Seeded ${tag}','Seeded entry')`);
  sql(`insert into job_analysis (application_id,requirements,score,model,inputs_hash) values ('${appId}','[]','50','fixture','x')`);
  sql(`insert into cv_version (application_id,locale,items,header,inputs_hash) values ('${appId}','en','[]','{"name":"${tag}"}','x')`);
  sql(`insert into reminder (user_id,application_id,due_at,note) values ('${uid}','${appId}',now(),'Seeded reminder ${tag}')`);
  sql(`insert into ai_usage (user_id,kind,application_id) values ('${uid}','analysis','${appId}')`);
  sql(`insert into github_snapshot (user_id,username,repo_count) values ('${uid}','gh-${tag}',1)`);
  sql(`insert into account (user_id,type,provider,provider_account_id,access_token,refresh_token,id_token) values ('${uid}','oauth','github','gh-${tag}-${ts}','FAKE-ACCESS-${tag}-${ts}','FAKE-REFRESH-${tag}-${ts}','FAKE-ID-${tag}-${ts}')`);
  return { uid, appId };
}
/** Every row the user owns, per table (by user id, and by the ids of their applications). */
function footprint(uid, appIds) {
  const out = {};
  const byUser = sql(`select table_name from information_schema.columns where table_schema='public' and column_name='user_id'`).split("\n").filter(Boolean);
  const byApp = sql(`select table_name from information_schema.columns where table_schema='public' and column_name='application_id'`).split("\n").filter(Boolean);
  for (const t of byUser) out[`${t}.user_id`] = Number(sql(`select count(*) from "${t}" where user_id='${uid}'`));
  const list = appIds.length ? appIds.map((a) => `'${a}'`).join(",") : "'00000000-0000-0000-0000-000000000000'";
  for (const t of byApp) out[`${t}.application_id`] = Number(sql(`select count(*) from "${t}" where application_id in (${list})`));
  out["user.id"] = Number(sql(`select count(*) from "user" where id='${uid}'`));
  return out;
}
const total = (fp) => Object.values(fp).reduce((a, b) => a + b, 0);

console.log("== Setup");
const ctxA = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const pageA = await ctxA.newPage(); watch(pageA, "A"); capture(pageA);
const ctxB = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const pageB = await ctxB.newPage(); watch(pageB, "B"); capture(pageB);
const A = email("a"), B = email("b"), V = email("v"), G = email("g");
await register(pageA, "Ada Account", A);
await logApp(pageA, "AdaCo");
await register(pageB, "Bob Account", B, "bobs own different passphrase");
await logApp(pageB, "BobSecretCo");
const seedA = seed(A, "AdaCo", "ada"), seedB = seed(B, "BobSecretCo", "bob");

console.log("== Change password");
const ctxA2 = await browser.newContext();
const pageA2 = await ctxA2.newPage(); watch(pageA2, "A2");
await signedIn(pageA2, A, PW); // a second device, signed in before the change
const fill = async (p, cur, n1, n2) => {
  await p.goto(`${BASE}/settings`);
  await p.getByLabel("Current password").fill(cur);
  await p.getByLabel("New password", { exact: true }).fill(n1);
  await p.getByLabel("Confirm new password").fill(n2);
  // Skip the browser's own length check so the server rule is what answers.
  await p.locator("form").filter({ has: p.getByLabel("New password", { exact: true }) }).evaluate((f) => { f.noValidate = true; });
  await p.getByRole("button", { name: "Change password" }).click();
};
await step("wrong current password, mismatch and too-short are refused with a message; the hash and sessions are untouched", async () => {
  // Catches: a password change without proving the old one, or half-applied failures.
  const hash = sql(`select password_hash from "user" where email='${A}'`), sv = sql(`select session_version from "user" where email='${A}'`);
  await fill(pageA, "not the password", NEWPW, NEWPW);
  await pageA.getByText("Current password is incorrect.").waitFor();
  await fill(pageA, PW, NEWPW, NEWPW + "x");
  await pageA.getByText("The new passwords do not match.").waitFor();
  await fill(pageA, PW, "short", "short");
  await pageA.getByText(/at least 8 characters/i).first().waitFor();
  eq(sql(`select password_hash from "user" where email='${A}'`), hash, "hash");
  eq(sql(`select session_version from "user" where email='${A}'`), sv, "session_version");
  await pageA.goto(`${BASE}/tracker`); // still signed in
  eq(new URL(pageA.url()).pathname, "/tracker", "still signed in");
});
let oldCookies;
await step("success: sent to /login?reason=password-changed with the message; old password fails, new works", async () => {
  // Catches: no sign-out after a change, no message, old password still accepted.
  oldCookies = await ctxA.cookies(); // the cookie of the session that is about to change the password
  await fill(pageA, PW, NEWPW, NEWPW);
  await pageA.waitForURL(/\/login\?reason=password-changed/);
  await pageA.getByText("Your password was changed").waitFor();
  await pageA.screenshot({ path: join(SHOTS, "ac01-password-changed.png") });
  const oc = await browser.newContext(); const p = await oc.newPage();
  await login(p, A, PW);
  await p.getByText(/invalid|incorrect|wrong/i).first().waitFor();
  eq(new URL(p.url()).pathname, "/login", "old password must not sign in");
  await oc.close();
  const c = await browser.newContext(); const q = await c.newPage();
  await signedIn(q, A, NEWPW);
  await c.close();
});
await step("a second device signed in before the change is signed out at its next request", async () => {
  // Catches: old JWTs staying valid after a password change (the reason session_version exists).
  await pageA2.goto(`${BASE}/tracker`);
  await pageA2.waitForURL(/\/login/);
  eq(await pageA2.getByRole("heading", { name: "Tracker", exact: false }).count(), 0, "no tracker");
  const res = await ctxA2.request.get(`${BASE}/api/export`);
  eq(res.status(), 401, "export from the old session");
});

await step("the old cookie itself, replayed after the change, gets 401 on /api/export and /login on a page", async () => {
  // Catches: a revoked session still being honoured by route handlers or by pages (the version check must run on every decode).
  const c = await browser.newContext();
  await c.addCookies(oldCookies);
  eq((await c.request.get(`${BASE}/api/export`)).status(), 401, "export with the revoked cookie");
  eq((await c.request.get(`${BASE}/api/cv/00000000-0000-4000-8000-000000000000/pdf`)).status(), 401, "pdf route with the revoked cookie");
  const p = await c.newPage();
  await p.goto(`${BASE}/tracker`);
  await p.waitForURL(/\/login/);
  await p.goto(`${BASE}/settings`);
  await p.waitForURL(/\/login/);
  await c.close();
  // (the server log is checked for error lines by scripts/verify.sh after the suites: a revoked cookie must not log one)
});

console.log("== GitHub-only account sets a password");
await step("no current-password field; 'Set a password' works and signs out", async () => {
  // Catches: a GitHub-only user being asked for a password they do not have, or unable to set one.
  const ctx = await browser.newContext(); const p = await ctx.newPage(); watch(p, "G");
  await register(p, "Gina Github", G);
  // A GitHub-only account has no password hash and a linked github account; its session is still valid.
  const gid = userId(G);
  sql(`update "user" set password_hash=null where id='${gid}'`);
  sql(`insert into account (user_id,type,provider,provider_account_id) values ('${gid}','oauth','github','gina-${ts}')`);
  await p.goto(`${BASE}/settings`);
  await p.getByRole("heading", { name: "Set a password" }).waitFor();
  eq(await p.getByLabel("Current password").count(), 0, "current password field");
  has(norm(await p.locator("body").innerText()), "Connected", "github state");
  await p.getByLabel("New password", { exact: true }).fill(NEWPW);
  await p.getByLabel("Confirm new password").fill(NEWPW);
  await p.getByRole("button", { name: "Set password" }).click();
  await p.waitForURL(/\/login\?reason=password-changed/);
  eq(sql(`select password_hash is not null from "user" where id='${gid}'`), "t", "hash stored");
  const c2 = await browser.newContext(); const q = await c2.newPage();
  await signedIn(q, G, NEWPW);
  await c2.close(); await ctx.close();
});

console.log("== Export");
const ctxA3 = await browser.newContext({ acceptDownloads: true });
const pageA3 = await ctxA3.newPage(); watch(pageA3, "A3");
await signedIn(pageA3, A, NEWPW);
await step("anonymous GET /api/export is 401", async () => {
  // Catches: an export route that forgets the session check.
  const anon = await browser.newContext();
  const res = await anon.request.get(`${BASE}/api/export`);
  eq(res.status(), 401, "status");
  await anon.close();
});
await step("signed in: an attachment with the user's data, and none of the secrets or other users' data", async () => {
  // Catches: leaking password hashes, session versions, OAuth tokens or another user's rows.
  await pageA3.goto(`${BASE}/settings`);
  const [dl] = await Promise.all([pageA3.waitForEvent("download"), pageA3.getByRole("link", { name: "Download my data" }).click()]);
  eq(/^patheo-export-\d{4}-\d{2}-\d{2}\.json$/.test(dl.suggestedFilename()), true, "file name " + dl.suggestedFilename());
  const text = readFileSync(await dl.path(), "utf8");
  const res = await ctxA3.request.get(`${BASE}/api/export`);
  eq(res.status(), 200, "status");
  has(res.headers()["content-disposition"], "attachment", "disposition");
  has(res.headers()["content-type"], "application/json", "type");
  const data = JSON.parse(await res.text());
  eq(data.format, "patheo-export", "format"); eq(data.version, 1, "version");
  eq(data.profileItems.some((i) => i.title === "Seeded ada"), true, "profile item");
  const app = data.applications.find((a) => a.company === "AdaCo");
  eq(!!app, true, "application");
  eq(app.events.length > 0, true, "events"); eq(!!app.analysis, true, "analysis"); eq(app.cvs.length, 1, "cvs"); eq(app.reminders.length, 1, "reminders");
  eq(data.applications.length, 1, "only the user's applications");
  const hash = sql(`select password_hash from "user" where email='${A}'`);
  for (const [secret, what] of [[hash, "password hash"], ["password_hash", "password_hash key"], ["passwordHash", "passwordHash key"], ["session_version", "session_version"], ["sessionVersion", "sessionVersion"],
    [`FAKE-ACCESS-ada-${ts}`, "access token"], [`FAKE-REFRESH-ada-${ts}`, "refresh token"], [`FAKE-ID-ada-${ts}`, "id token"], ["access_token", "access_token key"], ["refresh_token", "refresh_token key"], ["id_token", "id_token key"],
    ["BobSecretCo", "other user's company"], [B, "other user's email"], ["Seeded bob", "other user's entry"], ["Seeded reminder bob", "other user's reminder"]]) {
    for (const body of [text, JSON.stringify(data)]) lacks(body, secret, what);
  }
  eq(data.githubSnapshot?.username, "gh-ada", "github snapshot");
});

console.log("== Delete account");
const ctxV = await browser.newContext();
const pageV = await ctxV.newPage(); watch(pageV, "V"); capture(pageV);
await register(pageV, "Vic Victim", V);
await logApp(pageV, "VicCo");
const seedV = seed(V, "VicCo", "vic");
const ctxV2 = await browser.newContext();
const pageV2 = await ctxV2.newPage(); watch(pageV2, "V2");
await signedIn(pageV2, V, PW);
const fpB = footprint(seedB.uid, [seedB.appId]);
const fpV = footprint(seedV.uid, [seedV.appId]);
let wrongPwReq;
await step("the victim really has rows in every table before the test (the checks below can fail)", async () => {
  eq(total(fpV) > 10, true, "rows " + JSON.stringify(fpV));
  for (const k of ["account.user_id", "profile.user_id", "profile_item.user_id", "application.user_id", "reminder.user_id", "ai_usage.user_id", "github_snapshot.user_id", "application_event.application_id", "job_analysis.application_id", "cv_version.application_id"])
    eq((fpV[k] ?? 0) > 0, true, "seeded " + k);
});
await step("wrong password is refused (the button stays disabled until the email matches); nothing is deleted", async () => {
  // Catches: delete without re-authentication; deletion by email alone.
  await pageV.goto(`${BASE}/settings`);
  await pageV.getByRole("button", { name: "Delete my account…" }).click();
  await pageV.getByLabel(/^Type .* to confirm/).fill("someone-else@example.com");
  eq(await pageV.getByRole("button", { name: "Delete my account permanently" }).isDisabled(), true, "disabled with a wrong email");
  await pageV.getByLabel(/^Type .* to confirm/).fill(V);
  await pageV.getByLabel("Your password").fill("definitely wrong pw");
  captured.last = null;
  await pageV.getByRole("button", { name: "Delete my account permanently" }).click();
  await pageV.getByText("Password is incorrect.").waitFor();
  wrongPwReq = await until(() => captured.last, "the delete request");
  eq(JSON.stringify(footprint(seedV.uid, [seedV.appId])), JSON.stringify(fpV), "footprint");
});
await step("a wrong email sent straight to the action (forged) is refused too: nothing deleted", async () => {
  // Catches: the email check living only in the button's disabled state.
  const res = await replay(ctxV, wrongPwReq, [["definitely wrong pw", PW], [V, "nobody@example.com"]]);
  eq(res.status() < 500, true, "status " + res.status());
  has(await res.text(), "Type your account email exactly", "message");
  eq(JSON.stringify(footprint(seedV.uid, [seedV.appId])), JSON.stringify(fpV), "footprint");
});
await step("user B and an anonymous visitor replaying the victim's delete form (right email, right password) delete nothing", async () => {
  // Catches: the delete action trusting form values instead of the session's user.
  const forged = [["definitely wrong pw", PW]]; // the victim's own correct values
  const anon = await browser.newContext();
  for (const [who, ctx] of [["B", ctxB], ["anonymous", anon]]) {
    const res = await replay(ctx, wrongPwReq, forged);
    eq(res.status() < 500, true, `${who} status ${res.status()}`);
    eq(JSON.stringify(footprint(seedV.uid, [seedV.appId])), JSON.stringify(fpV), `${who}: victim footprint`);
    eq(JSON.stringify(footprint(seedB.uid, [seedB.appId])), JSON.stringify(fpB), `${who}: B footprint`);
  }
  // B's own email with the victim's password: B's confirmation is wrong, so B is untouched as well
  const res = await replay(ctxB, wrongPwReq, [["definitely wrong pw", PW], [V, B]]);
  eq(res.status() < 500, true, "status");
  eq(JSON.stringify(footprint(seedV.uid, [seedV.appId])), JSON.stringify(fpV), "victim footprint");
  eq(JSON.stringify(footprint(seedB.uid, [seedB.appId])), JSON.stringify(fpB), "B footprint (B's own account is not deleted by a wrong password)");
  await anon.close();
});
await step("correct email and password: /login?reason=account-deleted, every row of the user gone, B intact, the other device signed out", async () => {
  // Catches: leftover rows in any table (privacy), other users harmed, old sessions surviving a deletion.
  await pageV.goto(`${BASE}/settings`);
  await pageV.getByRole("button", { name: "Delete my account…" }).click();
  await pageV.getByLabel(/^Type .* to confirm/).fill(V.toUpperCase());
  await pageV.getByLabel("Your password").fill(PW);
  await pageV.getByRole("button", { name: "Delete my account permanently" }).click();
  await pageV.waitForURL(/\/login\?reason=account-deleted/);
  await pageV.getByText("Your account and all its data were deleted").waitFor();
  const fp = footprint(seedV.uid, [seedV.appId]);
  eq(JSON.stringify(Object.entries(fp).filter(([, n]) => n > 0)), "[]", "rows left behind");
  eq(JSON.stringify(footprint(seedB.uid, [seedB.appId])), JSON.stringify(fpB), "B footprint");
  await pageV2.goto(`${BASE}/tracker`);
  await pageV2.waitForURL(/\/login/);
  const login2 = await browser.newContext(); const q = await login2.newPage();
  await login(q, V, PW);
  await q.getByText(/invalid|incorrect|wrong/i).first().waitFor();
  await login2.close();
});
await step("no browser errors on the settings pages", async () => {
  eq([...new Set(problems.filter((x) => /^\[(A|A2|A3|G|V|V2)\]/.test(x)))].join(" || "), "", "problems");
});

console.log("== Sign-in limits");
const LIMITED = /Too many sign-in attempts\. Try again in \d+ minutes?\./;
const shape = (m) => m.replace(/\d+ minutes?/g, "N minutes").replace(/\d+/g, "N"); // "1 minute" and "5 minutes" are the same message
const attempt = async (page, mail, pw) => {
  await login(page, mail, pw);
  const msg = page.getByText(/Invalid email or password\.|Too many sign-in attempts\./).first();
  await Promise.race([msg.waitFor(), page.waitForURL("**/tracker")]);
  return (await msg.count()) ? norm(await msg.innerText()) : "SIGNED IN";
};
const L = email("lim"), M = email("other"), UNKNOWN = email("nobody");
const ctxL = await browser.newContext(); const pageL = await ctxL.newPage(); watch(pageL, "L");
const ctxM = await browser.newContext(); const pageM0 = await ctxM.newPage();
await register(pageM0, "Mia Other", M);
await ctxM.clearCookies();
const rl = await browser.newContext(); const pageR = await rl.newPage();
await register(pageR, "Lena Limited", L);
await rl.clearCookies();
let limitedMsg;
await step("wrong passwords: 'Invalid email or password.' up to the limit, then the 'Too many sign-in attempts' message (no later than the 11th wrong attempt)", async () => {
  // Catches: no brute-force limit on sign-in, or one that kicks in far too early.
  let first = 0;
  for (let i = 1; i <= 12; i++) {
    const m = await attempt(pageL, L, "wrong password " + i);
    if (LIMITED.test(m)) { first = i; limitedMsg = m; break; }
    eq(m, "Invalid email or password.", `attempt ${i}`);
  }
  eq(first >= 10 && first <= 11, true, "first limited attempt was #" + first + " (registration may count as one attempt)");
});
await step("while limited, the CORRECT password is refused with the same message and nothing signs in", async () => {
  // Catches: a limit that only counts failures, letting a guessed password through.
  const m = await attempt(pageL, L, PW);
  eq(shape(m), shape(limitedMsg), "message");
  eq(new URL(pageL.url()).pathname, "/login", "still on the login page");
});
await step("an unknown email gets exactly the same message after the same number of attempts (no account enumeration)", async () => {
  // Catches: a limit message or timing that reveals which emails are registered.
  let m = "";
  for (let i = 1; i <= 12; i++) { m = await attempt(pageL, UNKNOWN, "wrong password " + i); if (LIMITED.test(m)) break; eq(m, "Invalid email or password.", `unknown attempt ${i}`); }
  eq(shape(m), shape(limitedMsg), "message for an unknown email");
});
await step("another email is unaffected: it can still sign in", async () => {
  // Catches: a global lockout instead of a per-email one.
  const p = await ctxM.newPage();
  await signedIn(p, M, PW);
});
await step("a direct POST to /api/auth/callback/credentials while limited does not sign in either", async () => {
  // Catches: the limit living only in the login form action, not in the Auth.js endpoint.
  const c = await browser.newContext();
  const csrf = (await (await c.request.get(`${BASE}/api/auth/csrf`)).json()).csrfToken;
  const res = await c.request.post(`${BASE}/api/auth/callback/credentials`, { form: { csrfToken: csrf, email: L, password: PW, json: "true" }, maxRedirects: 0 });
  eq(res.status() < 500, true, "status " + res.status());
  const session = await (await c.request.get(`${BASE}/api/auth/session`)).json();
  eq(JSON.stringify(session?.user ?? null), "null", "session after the direct POST");
  await c.close();
});

await step("6 wrong current passwords: 'Too many password attempts' from the 6th, which is refused even with the correct password; the password is unchanged", async () => {
  // Catches: password guessing through the change-password form (a stolen session could otherwise brute-force the current password).
  const mail = email("pwl"); const ctx = await browser.newContext(); const p = await ctx.newPage(); watch(p, "P");
  await register(p, "Pia Limited", mail);
  const hash = sql(`select password_hash from "user" where email='${mail}'`);
  let limited = "", first = 0;
  for (let i = 1; i <= 8; i++) {
    await fill(p, "wrong current " + i, NEWPW, NEWPW);
    const msg = p.getByText(/Current password is incorrect\.|Too many password attempts\./).first();
    await msg.waitFor();
    const t = norm(await msg.innerText());
    if (/Too many password attempts\. Try again in \d+ minutes?\./.test(t)) { first = i; limited = t; break; }
  }
  eq(first >= 5 && first <= 6, true, "first limited attempt #" + first);
  await fill(p, PW, NEWPW, NEWPW);
  await p.getByText(/Too many password attempts/).first().waitFor();
  eq(new URL(p.url()).pathname, "/settings", "no sign-out");
  eq(sql(`select password_hash from "user" where email='${mail}'`), hash, "hash unchanged");
  await ctx.close();
  sql(`delete from "user" where email='${mail}'`);
});

console.log("== Cleanup");
sql(`delete from "user" where email in ('${A}','${B}','${V}','${G}','${L}','${M}')`);
eq(sql(`select (select count(*) from "user")||'|'||(select count(*) from application)||'|'||(select count(*) from job_analysis)||'|'||(select count(*) from ai_usage)||'|'||(select count(*) from profile_item)||'|'||(select count(*) from cv_version)||'|'||(select count(*) from reminder)||'|'||(select count(*) from account)||'|'||(select count(*) from github_snapshot)`), "0|0|0|0|0|0|0|0|0", "leftovers");
console.log("  PASS  test data removed");
await browser.close();
console.log(`\nbrowser console/page errors: ${problems.length}`);
for (const c of [...new Set(problems)].slice(0, 10)) console.log("  - " + c);
console.log(`RESULT: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
