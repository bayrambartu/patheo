# Templates

Three documents move between the orchestrator and the agents: the **task brief** (down), the **report** (up) and the **review verdict** (up). Keep them short and exact. A missing field is a defect.

## 1. Task brief (orchestrator -> agent)

```
TASK: <short imperative title>
OWNER: backend | frontend | qa | code-reviewer | research
GOAL: <what must be true afterwards, and why it matters to the user>

FILES YOU MAY EDIT: <explicit paths or globs, all inside your ownership>
FILES YOU MUST NOT EDIT: <the ones other agents are editing in parallel, plus package.json and config>
OUT OF SCOPE: <things that look related but are not part of this task>

CONTRACT (exact, other agents code against it):
  <types, function and server-action signatures, component props, DB columns>

ACCEPTANCE CRITERIA (each one is testable):
  1. ...
  2. ...

CHECKS TO RUN: npm run verify:quick  (+ anything specific)
DEPENDS ON: <task ids that must be done first, or "none">
RUNS IN PARALLEL WITH: <task ids and the files they own>
NOTES: <facts already established, links to code, decisions the user made>
```

## 2. Report (agent -> orchestrator)

```
STATUS: DONE | PARTIAL | BLOCKED
SUMMARY: <two or three sentences>

FILES CHANGED:
  - path: <why, one line>

COMMANDS RUN (real output, real exit codes):
  - <command> -> exit <n>; <counts, e.g. "75 unit checks passed">
  - <failures quoted verbatim>

ACCEPTANCE CRITERIA:
  1. <met / not met / not verifiable>, <evidence: test name, file:line, or what you looked at>

DEVIATIONS FROM THE BRIEF: <none, or what and why>
RISKS / THINGS I NOTICED: <none, or list>
REQUESTS FOR THE ORCHESTRATOR: <dependency to add, file I do not own, contract question; or none>
```

`BLOCKED` reports state the single question that unblocks the work and what was already tried.

## 3. Review verdict (code-reviewer -> orchestrator)

```
VERDICT: APPROVE | CHANGES_REQUESTED
SCOPE REVIEWED: <files and the diff range; what you read around them>

FINDINGS:
  [blocker|major|minor] <title>
    where:    path:line
    scenario: <exact input or request, and the wrong result>
    fix:      <what to change>
    owner:    backend | frontend | qa

QUESTIONS: <things you could not turn into a concrete scenario>
CHECKED: <commands you ran and their results>
NOT CHECKED: <what you could not verify and why>
```

Any `blocker` or `major` means `CHANGES_REQUESTED`. An empty findings list with `APPROVE` is a normal, good result.

## 4. Routing a fix back (orchestrator -> the same author, via SendMessage)

```
ROUND <n> of 3. The reviewer found:
  <findings, verbatim>
Fix exactly these, touch nothing else, rerun the checks, and reply with a new report.
```
