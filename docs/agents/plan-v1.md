# Plan: v1 (everything except the Claude API)

Written by the orchestrator on 2026-11-29. Read `CLAUDE.md` first; formats are in `templates.md`. **The Claude API key and the model-backed `JobAnalyzer` / `CvRewriter` are out of scope**: they are the last stage and will be discussed with the user separately.

## Goal and the user's decisions
v1 ships with every key-free feature working: the Job Tracker, profile, fit analysis (fixture only), tailored CV and PDF (done in step 5), plus:
1. **GitHub import, OAuth-verified.** Only a GitHub account linked to the signed-in user is read. The user has created a local OAuth app (callback `http://localhost:3000/api/auth/callback/github`). Tests never call GitHub: they use a fixture client.
2. **Account management**: change (or set) a password, delete the account and all its data.
3. **Download my data** as JSON.
4. **Skills Gap** page: the most frequent unmet requirements across analysed applications, computed in code.
5. **Reminders**: follow-up dates on an application (the `reminder` table exists, no UI yet).

## Facts established (research R2, sources in its report)
- `signIn("github")` while signed in with Credentials (JWT) links the GitHub account to the **current** user (`@auth/core` handle-login.js:206-212). If that GitHub account is linked to another user, it throws `OAuthAccountNotLinked` (:179-189). Signed out with a matching email also throws unless `allowDangerousEmailAccountLinking`, which stays off.
- The default GitHub scopes are `read:user user:email`. The token is stored in `account.access_token`. Public-repo reads need no extra scope (do **not** add `public_repo`, which grants write access). Tokens are long-lived; there is no refresh flow.
- **The JWT session callback never touches the database today**, so a deleted user or a changed password leaves old cookies valid until they expire. Fix: `users.session_version`, copied into the token at sign-in and compared in the `jwt` callback, which runs on every `auth()`. Returning `null` ends the session.
- Deleting the `user` row cascades to everything (accounts, profile, items, applications, CVs, reminders, usage).

## Schema decision (orchestrator, C1; one migration, 0004)
- `user.session_version integer not null default 0`.
- `github_snapshot.repos jsonb not null default '[]'` (typed `GithubRepoSnapshot[]` in `src/lib/github.ts`).
- `reminder`: unchanged. `due_at` stores the chosen day at 12:00 UTC (`dayToTimestamp`, like the other day columns); queries compare by day.

## Tasks

| Id | Owner | Depends on | Files (disjoint) | Output |
|---|---|---|---|---|
| C1 | orchestrator | none | `src/db/schema.ts`, contracts: `src/lib/account.ts`, `src/lib/reminders.ts`, `src/lib/skills-gap.ts`, `src/lib/github.ts` (types and stubs) | contracts and schema |
| A1 | backend | C1 | `src/auth.ts`, `src/lib/account.ts`, `src/app/(app)/settings/actions.ts`, `src/app/api/export/route.ts`, `drizzle/**`, `tests/unit/account.test.ts` | session version check, password change/set, delete account, export |
| B1 | backend | C1 | `src/lib/reminders.ts`, `src/lib/skills-gap.ts`, `src/app/(app)/tracker/reminder-actions.ts`, `tests/unit/reminders.test.ts`, `tests/unit/skills-gap.test.ts` | reminder rules and actions, skills-gap aggregation and loader |
| F1 | frontend | C1 | settings page and `_components`, application page reminder card, tracker reminders panel, `/skills` page, nav link | UI for A1 and B1 |
| G1 | backend | A1 merged | `src/lib/github.ts`, `src/lib/github-client.ts`, `src/lib/fixture-github.ts`, `src/app/(app)/settings/actions.ts` (GitHub actions only), `tests/unit/github.test.ts` | client interface, real fetch client, fixture, import to snapshot, proposals, confirm, **disconnect GitHub** (a password change does not unlink a linked GitHub account, so the user needs a way to) |
| G2 | frontend | G1 contract | settings GitHub section, profile import review UI | UI for G1 |
| A2 | backend | A1 merged | `src/lib/rate-limit.ts`, `src/auth.ts`, `src/app/(auth)/actions.ts`, `drizzle/**` | sign-in and sign-up attempt limits (found missing in review V4): per email and per client IP, a fixed window counted in Postgres, generic error message, no account enumeration |
| Q1 | qa | A1, B1, F1 | `tests/e2e/account.mjs`, `tests/e2e/reminders.mjs`, `tests/e2e/skills.mjs` | browser suites |
| Q2 | qa | G1, G2 | `tests/e2e/github.mjs` | browser suite, fixture GitHub client |
| V* | code-reviewer | each slice | none | verdicts |

## Waves
0. Commit the follow-up wave from step 5, once its review and the full verify are green.
1. C1 (orchestrator).
2. A1 ∥ B1 ∥ F1 (three writers; only A1 touches `drizzle/`).
3. Reviews of A1, B1 and F1, then fixes. G1 starts after A1 is merged, because both touch auth and settings. Q1 starts.
4. G2 after G1's contract, then reviews, then Q2.
5. The orchestrator runs `npm run verify`, commits and pushes. Then a manual check with the user: link GitHub through the real OAuth app and import.

## Acceptance
1. After a password change or an account deletion, every other session of that user is signed out at its next request. The changing session is signed out too and sent to `/login` with a message.
2. Deleting the account needs the user's email typed exactly, plus the current password when one exists. It removes every row of the user. A forged request from another user deletes nothing.
3. The export contains the profile, entries, applications, events, analyses, CVs, reminders and the GitHub snapshot of the signed-in user only. It never contains password hashes, OAuth tokens or other users' data.
4. Reminders: add (day and note), mark done, delete. Overdue and today's reminders show on the tracker. All of these are scoped by user, and the application id is ownership-checked.
5. Skills Gap: requirements are grouped by a normalised text (case and Turkish folding). Each group shows how many applications ask for it (must-haves weigh more), whether it is missing or partial, and links to those applications. It has an empty state with no analyses and a table view. Charts use the validated colours.
6. GitHub: only a GitHub account linked to this user is read. Forks are skipped. Proposals use GitHub's own data only: the repo name, GitHub's description verbatim, languages, technologies detected from manifest files, the repo URL and dates. Nothing is added to the profile without the user selecting it. Imported entries are `source: "github"` with the evidence URL. Re-import does not duplicate entries.
7. `npm run verify` is green with the new suites.

## Decisions during the work (orchestrator)
- `SIGNED_OUT_REASONS["session-ended"]` stays unused in v1: an expired cookie and a never-signed-in visit can't be told apart reliably.
- A GitHub-only account may set a password, and may delete itself by typing its name or DELETE, with only a live session. This is intended.
- The session-version check moves to JWT decode time, because Auth.js decodes the cookie without the `jwt` callback when it links an account (review V4, blocker).
- Imported GitHub language skills have no level (`null`): GitHub says nothing about proficiency, and inventing one would break the no-fabrication rule. The user can set a level later on the profile.

## v1 polish list (from the user's manual test, 2026-11-30)
1. **Weekly chart uses the UTC day, not the user's day** (bug). `todayUtc()` in `src/lib/tracker.ts` decides "this week". At 02:45 in Istanbul (23:45 UTC Sunday) the chart ended at the week of Nov 23, so three applications dated Monday Nov 30 were not shown at all. Fix: know the user's time zone (browser-detected, stored per user or in a cookie) and compute "today" there; check every other `todayUtc` caller (reminders due/overdue, date defaults).
2. **Password reset by email** is missing. A user who set a password and forgot it is stuck (happened in the manual test; fixed by hand in the dev database). Needs an email provider, so decide with the user before deploy.
3. **Manual add allows a duplicate entry** of the same type and title (a manual "C# · Beginner" next to an imported "C#"). Warn, or offer to edit the existing entry instead.
4. **Page alignment is inconsistent**: Job Tracker and Profile are centred at different widths, Settings is left-aligned. Pick one content width and alignment.
5. **"Contact details" heading** on the profile form has a large gap before its hint text.
6. **Sidebar link keeps a focus ring after a mouse click** (seen on Profile); should show only for keyboard focus.
7. ~~Imported project dates say "Present"~~: **the user decided to keep it** (2026-11-30).
8. **Key-free fit by keyword matching** (user decision, 2026-11-30): the "no key means analysis is off" rule is replaced. Without a key, a keyword analyser finds well-known technologies in the posting and looks for them in the profile; the result is labelled "Keyword match", costs no AI usage, and a posting with fewer than 3 recognised technologies is not scored.
9. **Outline buttons are faint in the light theme** (e.g. "Download my data (JSON)" on Settings reads as plain text). Pre-existing; check `--border` contrast for the outline variant.
10. Done in the polish wave: items 1, 4, 5, 6, 8. Open: 2 (password reset: the user is researching free email services), 11 (dialog focus trap). Done after: 3 (duplicate-entry warning), 9 (outline buttons).
11. **Dialog focus could escape on fast Tabs** (found 2026-12-02). First diagnosis ("no focus trap at all") was wrong: at normal typing speed Base UI traps focus, but its guards pull focus back one animation frame late, so Tabs sent within one frame (Playwright, or a held-down Tab key) left the dialog for a moment. Fixed centrally with a same-event Tab/Shift+Tab wrap in `DialogContent` (`src/components/ui/dialog.tsx`).
12. **Day / Week switch on the applications chart** (user decision, 2026-12-03). A new user's first days all land in one weekly column, so the chart says nothing early on. Weekly stays the default (last 8 weeks); a "Day / Week" switch shows the last 14 days. No automatic switching. Tasks: D1 backend `dailyApplications` + unit tests, D2 frontend switch, D3 QA tracker suite.

### Polish wave tasks
Contracts written by the orchestrator: `src/lib/time-zone.ts`, `src/lib/time-zone-server.ts`, `src/lib/keyword-analyzer.ts` (stubs), `JobAnalyzer.paid` in `src/lib/analysis.ts`.

| Id | Owner | Files | Output |
|---|---|---|---|
| P-K | backend | `src/lib/keyword-analyzer.ts`, `src/lib/analyzer.ts`, `tests/unit/keyword-analyzer.test.ts` | keyword analyser, wired in as the default analyser; free analysers skip the usage reservation; the cache also keys on the analyser |
| P-T | backend | `src/lib/tracker.ts`, `src/lib/reminders.ts`, `src/lib/reminders-server.ts`, `src/app/(app)/tracker/actions.ts`, `tests/unit/time-zone.test.ts`, existing unit tests of those files | every "today" on the server is the user's day |
| P-F | frontend | app layout and its `_components`, tracker / profile / settings / skills pages and their `_components` | time zone cookie sync, call sites of `getUserToday`, "Keyword match" card copy, layout alignment, contact-details gap, focus ring |
| P-D | backend, then frontend | profile actions, item dialog | duplicate-entry warning (after the wave above) |
| P-Q | qa | `tests/e2e/**`, `scripts/verify.sh` request | the "analysis off" suite becomes "analysis keywords"; a time zone check |
