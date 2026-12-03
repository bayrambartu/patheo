# Patheo

A job-search agenda that keeps every application in one place and builds an honest CV for each job.

Patheo tracks your applications, their statuses and what each company said. Paste a job posting into an application and Patheo shows how well your profile fits it. It then helps you put together a CV for that job from your own profile entries.

**Stack:** Next.js 16 (App Router, Cache Components) · TypeScript · Tailwind 4 + shadcn/ui (Base UI) · PostgreSQL · Drizzle ORM · Auth.js (GitHub or email/password)

## Features

- **Job Tracker:**
  - Applications move through these statuses: saved, applied, screening, interview, offer, rejected, withdrawn, no response.
  - Each application has a timeline of status changes and notes.
  - Filters, search and favourites.
  - A metrics panel: a pipeline view, response, interview and offer rates, and an applications chart you can switch between days and weeks.
- **Reminders:** set a follow-up day on an application. Reminders that are due or overdue show up on the tracker.
- **Profile:**
  - Experience, internships, projects, education, certificates, skills (with a level) and languages (CEFR level).
  - Patheo warns you before you add an entry you already have.
- **GitHub import:**
  - Link your GitHub account and pick public repositories to add as projects.
  - A project keeps the repository's own description, its languages and the technologies found in its manifest files (`package.json`, `go.mod`, …).
  - Forks are skipped, and no code is read.
- **Fit check:** a score for how well your profile matches a posting. Must-haves weigh three times as much as nice-to-haves, and partial matches earn half. See below for how it works today.
- **Skills Gap:** the requirements your analysed applications ask for most often that your profile misses or only partly meets.
- **Tailored CV + PDF:**
  - Pick and order your entries for one job and edit their wording.
  - Download an A4 PDF in English or Turkish.
- **Account:** change your password, export your data (JSON), or delete your account. A password change or a deletion signs out every other session.

### The rule: no made-up facts

A CV is built only by **selecting and rewording the user's own profile entries**. Nothing may add a company, a technology, a number or any other fact that is not already in the user's profile. Reworded text is checked against the entry it came from (`findUngroundedClaims` in `src/lib/analysis.ts`). Every change is shown to the user, who must approve it.

### How the fit check works today

The fit check needs no API key. A keyword matcher (`src/lib/keyword-analyzer.ts`) works in four steps:

1. **Finds the technologies a posting names.** It uses a dictionary of about 300 technologies, each with its aliases. Context guards handle names that are also ordinary words, such as "Go", "Swift" or "Express".
2. **Sorts each one into must-have or nice-to-have.** It does this from headings ("Requirements", "Nice to have", "Aranan nitelikler", "Tercih sebebi") and from phrases like "preferred", "a plus" or "tercihen".
3. **Looks for each technology in your profile entries.**
4. **Computes a weighted score in code.** A posting that names fewer than 3 technologies is not scored.

The matcher does not read soft skills, years of experience or degree requirements. A Claude-backed analyser is planned to slot in ahead of it (see Status). Even then, the score itself stays in code (`src/lib/analysis.ts`).

## Getting started

You need Node 22 or newer and PostgreSQL 15 or newer.

```bash
npm install
cp .env.example .env.local     # fill in the values
createdb patheo
npm run db:migrate             # creates the tables
npm run dev                    # http://localhost:3000
```

To create `AUTH_SECRET`, run `openssl rand -base64 32`. Every variable is explained in `.env.example`.

### Sign in with GitHub (optional)

1. Go to github.com/settings/developers and click **New OAuth App**.
2. Set the callback URL to `http://localhost:3000/api/auth/callback/github`.
3. Put the client ID and secret in `AUTH_GITHUB_ID` and `AUTH_GITHUB_SECRET` in `.env.local`.

If you leave these empty, the GitHub buttons are hidden and email/password sign-in still works.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Starts the development server |
| `npm run build` / `npm start` | Builds for production / starts the production server |
| `npm run verify:quick` | Runs typecheck, lint, unit tests, a secret scan and the file-ownership check (about 15 s) |
| `npm run verify` | Runs everything above plus a production build and every browser suite |
| `npm run test:unit` | Runs the unit tests only |
| `npm run db:generate` / `npm run db:migrate` | Generates a migration from a schema change / applies migrations |
| `npm run db:studio` | Opens a database browser |

### Tests

`npm run verify` is the definition of done.

- It builds the app and runs the Playwright browser suites against a separate database, `patheo_test`. That database is dropped and recreated on every run, so your development data is never touched.
- The suites need Chromium. Install it once with `npx playwright install chromium`.
- Tests never call a live model or the real GitHub API. Deterministic fixtures stand in for both (`ANALYZER_FIXTURE=1`, `GITHUB_FIXTURE=1`). Never set these flags on a real deployment.

## Project layout

```
src/
  auth.ts                 Auth.js configuration (GitHub + credentials, session versioning)
  db/schema.ts            All tables
  app/(auth)/             /login, /register
  app/(app)/              Signed-in pages: /tracker, /tracker/[id] (+ CV), /profile, /profile/github, /skills, /settings
  lib/tracker.ts          Statuses, metric definitions, chart buckets, filters (pure functions)
  lib/analysis.ts         Fit score, match clean-up, the "no made-up facts" check
  lib/analyzer.ts         Analysis flow: cache by inputs hash, monthly AI limit, analyser choice
  lib/keyword-analyzer.ts Key-free keyword matcher
  lib/cv*.ts              CV assembly and PDF (pdf-lib, bundled Source Sans 3)
  lib/github*.ts          GitHub import
drizzle/                  Generated SQL migrations
tests/unit, tests/e2e     Unit tests (tsx) and Playwright browser suites
scripts/verify.sh         The full gate
```

### Notes for developers

- **Sessions and Cache Components.** The static part of a page is prerendered for everyone, so user-specific data is always read at request time:
  - Pages read it after `await getSession()` (`src/lib/session.ts`).
  - Server actions call `requireUserId()`.
  - Every query is scoped by the signed-in user's id.
- **Metric definitions** live only in `src/lib/tracker.ts`:
  - *Applications* means every status except `saved`, and except `withdrawn` when it was never sent.
  - *Response rate* is applications that reached screening or later, out of all applications.
  - *Interview rate* is applications that reached an interview, out of all applications.
  - *Offer rate* is offers out of applications that reached an interview.
- **The user's day.** "Today" is the user's calendar day, not the server's. The browser reports its time zone in a `tz` cookie (`src/lib/time-zone.ts`). Database timestamps are UTC (`src/db/index.ts`).
- **Chart colours.** `--viz-bar` (#d97706) passed a contrast check in both the light and dark themes. Check it again if you change it.

## How it was built

Patheo was built with Claude Code running as a small team of agents:

- an orchestrator;
- backend, frontend and QA agents;
- an independent read-only code reviewer;
- a research agent.

Each agent owns a fixed set of files. The working rules are in `CLAUDE.md`, the agent definitions in `.claude/agents/`, and the design and task plans in `docs/agents/`. Those documents are mostly written in Turkish.

## Status

**Working now:** everything listed under Features. The fit check runs on keyword matching.

**Planned:**
- Password reset by email, plus email verification.
- Deployment.
- The Claude-backed analyser and a CV rewriter that can also translate, both still bound by the no-made-up-facts rule.
- Later: interview prep, an answer bank and referrals.

## License

[MIT](LICENSE).

The bundled Source Sans 3 font is under the SIL Open Font License (`src/lib/fonts/LICENSE.md`).
