# Patheo: working agreements

Patheo is a multi-user web app: a job-search agenda (applications, statuses, company feedback) that also checks how well a user's profile fits a job posting and builds an honest, tailored CV for it. Stack: Next.js 16 (App Router, Cache Components), TypeScript, Tailwind 4 + shadcn/ui, PostgreSQL + Drizzle, Auth.js. The user speaks Turkish; the UI and code are English.

## Commands
- `npm run verify:quick` typecheck, lint, unit tests, secret scan, ownership check (about 15 s)
- `npm run verify` everything above plus a production build and every browser suite against a separate test database. **This is the definition of done.**
- `npm run test:unit`, `npm run db:generate` / `db:migrate`, `node scripts/ownership.mjs check <role> [files]`
- **Start every Bash call with `. scripts/env.sh && `** (e.g. `. scripts/env.sh && npm run verify:quick`). The Homebrew Node on this machine is broken, so a bare `npm` or `node` fails with a `dyld` / `libllhttp` error; that script puts the working user-level Node (`~/.local/node/*/bin`) first on PATH. `bash scripts/verify.sh` does it by itself.

## Project facts every agent must know
- **Next 16 + Cache Components.** `middleware` is now `proxy`. Render-time code reads the session with `getSession()` from `src/lib/session.ts` (never `auth()` directly: Auth.js makes a random CSRF token per call and Next rejects that while prerendering). Server actions use `requireUserId()`. Anything reading the URL (`usePathname`, `useSearchParams`) or the session must sit inside `<Suspense>`. The static part of a page is prerendered for everyone, so **never put user-specific data in it**. Docs are bundled in `node_modules/next/dist/docs/`.
- **Data isolation.** Every query and action touching user data is scoped by the signed-in user's id; ids from the client are validated as UUIDs and ownership-checked. A forged request from another user or an anonymous one must change nothing.
- **No fabricated information (the product's core promise).** A CV is built only by selecting and rewording the user's own profile entries. A model may never add a fact. Anything it writes is checked against the source entry (`findUngroundedClaims` in `src/lib/analysis.ts`) and shown to the user for approval.
- **AI.** The model does two narrow jobs (list a posting's requirements, say which profile entries answer each). Scores, thresholds and validation are computed in code (`src/lib/analysis.ts`, `src/lib/tracker.ts`). Tests never call a live model: they use the fixture analyser (`ANALYZER_FIXTURE=1`). There is no API key yet: fit analysis runs on the free keyword matcher (`src/lib/keyword-analyzer.ts`, model `keywords-v1`, never counts against the AI limit); the Claude analyser will slot in ahead of it in `getAnalyzer()`.
- **Time.** Database timestamps are UTC (`src/db/index.ts` forces it). Metric definitions live only in `src/lib/tracker.ts`.
- **Databases.** Development: `patheo`. Browser suites: `patheo_test` (recreated on every run). Never run destructive SQL against `patheo`.
- **Charts** use the validated colours (`--viz-bar`, `--viz-muted`): thin marks, direct labels only where they help, a table view, tooltips that never gate information. Re-validate colours if you change them.
- **Secrets** live in `.env.local` (ignored). Never read, print, log or commit them.

## The team

The main session is the **Orchestrator**. It is the only one that delegates, integrates, edits shared config and commits. Subagents cannot start subagents, so the structure is flat.

| Role | Model / effort | Does | Edits (see `scripts/ownership.mjs`, the source of truth) |
|---|---|---|---|
| Orchestrator (main session) | Opus / high | analyses, splits work, writes contracts and briefs, verifies, integrates, commits | `package.json`, lockfile, config, `CLAUDE.md`, `.claude/**`, `scripts/**`, `docs/**`, README |
| `backend` | Sonnet / high | schema, migrations, actions, auth, `src/lib`, AI logic | `src/db`, `drizzle`, `src/auth.ts`, `src/lib/**`, `src/app/api`, `**/actions.ts`, `tests/unit` |
| `frontend` | Sonnet / medium | pages, components, styling, accessibility | `src/components`, `page.tsx`, `layout.tsx`, `_components`, `globals.css`, `src/lib/use-*.ts` |
| `code-reviewer` | Opus / high | independent review, read-only (no edit tools) | nothing |
| `qa` | Sonnet / medium | browser suites, edge cases, the full gate | `tests/**` |
| `research` | Haiku / low | looks facts up, sourced short report, read-only | nothing |

The orchestrator model is a session setting (`/model opus`, `/effort high`); the others are fixed in `.claude/agents/*.md`.

## How a task flows
1. **Analyse.** Restate the goal, list acceptance criteria and risks. If a brief would rest on an unchecked fact (library behaviour, API shape), send `research` first.
2. **Decompose** into tasks. Each has one owner role, an explicit file list, a contract (types, signatures, props), acceptance criteria and the checks to run. Use the templates in `docs/agents/templates.md`.
3. **Dispatch.** Tasks with disjoint files and no dependency go out **in the same message so they run in parallel**. A dependent pair (backend then frontend) either runs in sequence or in parallel after the orchestrator has written the contract (types and signatures) first.
4. **Verify the report, do not trust it.** Check `git diff`, run `node scripts/ownership.mjs check <role> <files>` and `npm run verify:quick` yourself.
5. **Review.** Send `code-reviewer` the brief and the file list (not the author's reasoning). It returns `APPROVE` or `CHANGES_REQUESTED` with evidence.
6. **Loop.** Send findings back to the **same author** with `SendMessage` (it keeps its context). Blockers and majors must be fixed. At most 3 rounds per task, then the orchestrator takes over or asks the user.
7. **QA.** `qa` writes or extends the browser suite and runs `npm run verify`. A product bug is routed to its owner through the orchestrator; QA never patches product code.
8. **Integrate.** The orchestrator runs `npm run verify` itself on the merged result. Only a green run allows a commit (with the attribution trailer) and a push to `origin`.
9. **Report** to the user: what changed, what was verified (real numbers), what is left.

**Done means all of:** `npm run verify` exits 0 on the final tree, run by the orchestrator; reviewer `APPROVE` (a skip is allowed only for docs, copy or a trivial change with no logic, and the orchestrator says so); ownership check clean; every acceptance criterion maps to a test or a named manual check; docs and `.env.example` updated if behaviour or config changed.

## Parallelism and conflicts
- One writer per file at a time. Briefs list their files and the orchestrator checks that the lists are disjoint before dispatching. At most 3 writers at once.
- Schema and migrations: one backend task at a time (migration numbers and the schema file collide otherwise).
- `package.json`, lockfile and config are orchestrator-only; agents ask for a dependency in their report.
- Browser suites run one at a time (shared port, database and `.next`); `scripts/verify.sh` takes a lock. Only `qa` and the orchestrator run them.
- `isolation: worktree` is not the default: a worktree has no `.env.local`, shares the database and the ports, and has to be merged by hand. Use it only for a risky experiment.
- Read-only roles (`code-reviewer`, `research`) may run alongside anyone.

## Hard rules for every subagent
- Edit only your own files. If the work needs another role's file, report it; do not "just fix it".
- If the brief is ambiguous or contradicts the code, return `BLOCKED` with the question. Do not guess.
- Report real commands with real exit codes. Never claim a check you did not run.
- Never commit, push, reset or rewrite history; never touch the `patheo` database destructively; never read secrets.

## Ask the user when
Requirements conflict, something is destructive or irreversible, it spends money or needs the API key, a security doubt remains, or three review rounds did not converge.

More: `docs/agents/ARCHITECTURE.md` (the design, in Turkish) and `docs/agents/templates.md` (brief, report and verdict formats).
