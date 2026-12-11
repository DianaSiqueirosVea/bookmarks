# Module 03 — Subagents: practical case

## Objective
Show a review → regression-test pipeline built from two specialized subagents,
with the main session acting only as orchestrator: it delegates, passes findings
between agents, and relays their real results.

## Roles and tools
| Role | Definition | Tools | Responsibility |
|------|------------|-------|----------------|
| Main session | — | Agent, Bash (read-only checks) | Delegates, filters findings, relays results |
| code-reviewer | `.claude/agents/code-reviewer.md` | Read, Grep, Glob, Bash | Analyzes Git changes; read-only |
| test-engineer | `.claude/agents/test-engineer.md` (model: sonnet) | Read, Write, Edit, Bash, Grep, Glob | Turns findings into failing regression tests |

## Constraints
- code-reviewer: read-only, reports evidence-backed defects and risks.
- test-engineer: writes only new files (`web/src/<area>.regression.test.ts`);
  never edits app code, existing tests, /contracts, /specs, CLAUDE.md or .claude;
  takes expected behavior only from specs, contract or existing tests;
  never commits and never delegates to other agents.
- Main session: no file changes, no test runs, no commit during the exercise.

## Isolated context
Each subagent starts with a fresh context. It knows only its role definition,
CLAUDE.md, and the prompt the main session writes. It returns one final report;
its file reads and tool output never enter the main session.

## Reused Skill
code-reviewer applies the `code-change-analysis` skill (commit `cabeea4`), which
produces the Sources, Affected components, Risks, Recommended tests and
Regression candidates tables. Base ref for this run: `HEAD`.

## Controlled defect
One unstaged edit in `web/src/search.ts` (`matchesSearch`):
```diff
-  const url = foldAscii(bookmark.url);
+  //const url = foldAscii(bookmark.url);
+  const url = foldAscii(bookmark.url.split("#")[0]);
```
The client match drops the URL fragment, while spec D21 requires the full stored URL.

## Real findings (code-reviewer)
| # | Severity | Risk | Evidence |
|---|----------|------|----------|
| 1 | High | Client match ignores the URL fragment (D21, AC23; contract v0.5.0) | `web/src/search.ts:21-22`; `specs/search.md:35`, `:315` |
| 2 | Low | Dead commented-out line left in source | `web/src/search.ts:21` |
| 3 | Medium | No existing test covers `#` in URLs | no `#` case in `web/src/search.test.ts` |

## Finding transfer and severity normalization
Only finding 1 was forwarded, using the input format from test-engineer's
definition: the "Risks" and "Regression candidates" tables, restricted to row 1.
Severity `High` already fit that format, so normalization required no change.

The user asked for the test in `web/src/search.test.ts`. test-engineer refused
because that file belongs to frontend-dev, and created a new file instead:
`web/src/search.regression.test.ts`.

## Generated test
```ts
it("R1: matches a term that appears only in the URL fragment (specs/search.md D21, AC23; contract v0.5.0 'full url')", () => {
  const bookmark = { title: "Docs", url: "https://example.com/page#unique-anchor", tags: [] as string[] };
  expect(matchesSearch(bookmark, "unique-anchor")).toBe(true);
});
```

## RED (real test-engineer result, `npm run test:web`)
```
 × matchesSearch regressions > R1: matches a term that appears only in the URL fragment (...)
   → expected false to be true // Object.is equality
 Test Files  1 failed | 3 passed (4)
      Tests  1 failed | 177 passed (178)
```
Only R1 failed; the 177 existing tests passed.

## GREEN (reported by the user)
After `web/src/search.ts` was restored: 178 passed, 0 failed, 7.10 seconds.
The main session did not run this suite itself.

## Final state
- `web/src/search.ts` restored to HEAD (no diff in `git status`).
- `web/src/search.test.ts` kept unchanged.
- `web/src/search.regression.test.ts` kept as the permanent R1 regression guard.

## Sequence
```mermaid
sequenceDiagram
  actor U as User
  participant M as Main session
  participant CR as code-reviewer
  participant TE as test-engineer
  U->>M: Analyze changes vs HEAD
  M->>CR: Delegate (base ref HEAD)
  CR-->>M: Risks 1-3 + regression candidates
  M-->>U: Full findings table
  U->>M: Forward finding 1 only
  M->>TE: Risks + Regression candidates (row 1)
  TE->>TE: Create search.regression.test.ts, run test:web
  TE-->>M: RED: 1 failed, 177 passed
  M-->>U: Real result
  U->>U: Restore search.ts, run test:web
  Note over U: GREEN: 178 passed, 0 failed
```

## Limitations
- Server tests and E2E (Playwright) were not run in this case.
- Role instructions and tool lists guide agent behavior. They are not a security
  sandbox: Bash can still change files, so permissions and reviews remain necessary.
