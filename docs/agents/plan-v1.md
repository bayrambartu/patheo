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
