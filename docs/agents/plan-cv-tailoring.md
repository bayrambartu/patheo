# Plan: tailored CV for an application (build step 5)

First real job for the agent team. Written by the orchestrator so a fresh session can start straight away. Read `CLAUDE.md` first; formats are in `templates.md`.

## Goal
From an application's page the user creates a CV tailored to that job, in English or Turkish, reviews it, approves it and downloads a PDF. **The CV is built only from the user's own profile entries**: selected, ordered and (with a model) reworded, never extended. Nothing is applied without the user seeing it.

## What already exists
- Profile entries (`profile_item`: type, title, org, dates, description, skills, level, locale, cached `translations`), basics (`profile`).
- Fit analysis with per-requirement evidence (`job_analysis.requirements[].profileItemIds`), `inputs_hash` staleness, `ai_usage` monthly limit.
- `findUngroundedClaims` / `itemSourceTexts` in `src/lib/analysis.ts` (the "no lies" check), `cv_version` table (`items` jsonb of `{profileItemId, order, text}`, `locale`, `status` draft|approved, `pdf_url`).
- The `JobAnalyzer` pattern: an interface, a deterministic fixture behind `ANALYZER_FIXTURE=1`, the real model later. **There is no API key yet**, so the rewriter follows the same pattern.

## Decisions to confirm with the user before dispatching
1. **Editing AI text.** Proposal: the user may freely edit any CV line (it is their CV); only text a *model* writes must pass the grounding check, and a line the user edited is marked as theirs.
2. **Layout.** Proposal: one column, plain headings, no icons or tables (best for applicant-tracking systems), A4.
3. **Contact details.** The profile has none (name comes from the account). Proposal: add optional `phone`, `location`, `linkedin`, `website`, `github` to the profile basics.
4. **Without a key** the CV still works: selection, ordering, preview, approval and PDF all run on the user's original wording; "Reword for this job" and the Turkish translation switch on with the key.

## Tasks

| Id | Owner | Depends on | Parallel with | Output |
|---|---|---|---|---|
| R1 | research | none | contract (orchestrator) | Which PDF approach fits (react-pdf renderer vs headless-browser print vs pdf-lib) on this stack: **Turkish glyphs (ğ ş ı İ ö ü ç) must render**, font licence, server/bundle limits. Sourced, under 400 words. |
| C0 | orchestrator | none | R1 | Writes the contract in `src/lib/cv.ts` (types and signatures with `TODO` bodies) and the schema decision, then hands `cv.ts` to backend. |
| T1 | backend | C0 | T2 | Selection and ordering logic (pure, unit-tested), the `CvRewriter` interface and a fixture rewriter, grounding enforcement with fallback to the original text, schema change (`profile` contact fields, `cv_version.inputs_hash`), server actions: create draft, update (toggle, reorder, edit line), approve, delete. |
| T2 | frontend | C0 | T1 | CV page `/tracker/[id]/cv`: print-style preview, include/exclude and reorder, EN/TR switch, draft/approved banner and out-of-date notice, "Download PDF", profile contact fields form. Builds against the contract only. |
| T3 | backend | R1, T1 | review of T1/T2 | `GET /api/cv/[id]/pdf` (session + ownership checked, approved CVs only), embedded font with Turkish glyphs. |
| T4 | qa | T1, T2, T3 | none | `tests/e2e/cv.mjs`: draft from an analysed application, toggle/reorder/edit/approve, PDF is a real PDF (header, text, Turkish characters), forged and anonymous requests refused, a model line with an invented fact falls back to the original and is flagged. Also adds the suite to `scripts/verify.sh` (orchestrator applies that one-line change). |
| V1 | code-reviewer | T1 (then T3) | T2 review | Reviews backend slice (isolation, grounding, migration) and, separately, the frontend slice. |
| V2 | code-reviewer | T2 | V1 | See above. |

## Waves
0. R1 ∥ C0
1. T1 ∥ T2 (disjoint files: backend owns `src/lib/cv.ts`, `src/db`, `drizzle`, `actions.ts`; frontend owns the page and `_components`)
2. V1 ∥ V2, then fixes routed back to the same authors; T3 starts once R1 and T1 are in
3. V on T3, then T4
4. Orchestrator integration: `npm run verify`, then commit and push

## Acceptance (the orchestrator checks each against a test or a named manual step)
1. An application with an analysis yields a draft whose items are exactly the profile entries cited as evidence (ordered must-haves first), plus the user's education, languages and skills that matter; nothing else.
2. Every line in a draft traces to a profile entry; a model line adding a number, name or technology absent from its source entry is replaced by the original and the line is flagged.
3. Toggle, reorder, edit and approve persist; approving freezes the draft; changing the profile or posting afterwards shows an out-of-date notice and never edits an approved CV silently.
4. The PDF opens, is A4, contains the same text as the preview, and renders Turkish characters correctly.
5. User A cannot read, change, approve or download user B's CV, including with a forged or anonymous request.
6. Works with no API key (original wording); the model path is only exercised through the fixture in tests.
7. `npm run verify` is green, including the new suite.

## Risks to watch
- Migration numbering: only T1 touches `src/db/schema.ts` and `drizzle/`.
- PDF fonts: standard PDF fonts lack Turkish glyphs; an embedded font is mandatory, so test the characters, not just "a PDF came out".
- The grounding check is a safety net, not a proof; keep the user-approval step in the flow.

## Outcome and follow-ups (orchestrator, 2026-11-29)
Decisions confirmed by the user: all four proposals above, as written. Editable on the CV page is each entry's body text; title, organisation and dates are a snapshot of the profile and are edited there.

Follow-ups found in review, deliberately not in this step:
1. **Turkish grounding.** `extractClaims` (`src/lib/analysis.ts`) is ASCII-only: Turkish proper nouns ("Türk", "Şişecam") and lowercase technologies ("kubernetes") are not caught. Harmless while only the fixture rewords (it adds no words); **must be fixed before a real (especially Turkish) rewriter ships.**
2. **Glyphs the font lacks** (★, emoji, non-Latin scripts) print as "?" in the PDF with no warning before approval. Latin and Turkish are fully covered.
3. **Shared limit race.** The reword path serialises per user with an advisory lock; `analyzeApplication` does not take it, so an analysis and a reword at limit-1 can both pass.
4. **Delete focus flag** (`deleteFocus` in the CV page components) could in theory outlive its page if the user navigates away mid-delete; low risk.
