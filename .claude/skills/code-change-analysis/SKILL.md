---
name: code-change-analysis
description: Analyzes Git changes (staged, unstaged, untracked, and branch commits against an optional base ref, default main) using CLAUDE.md context and reports affected components, risks by severity, and recommended tests. Use when asked to analyze, assess the impact of, or summarize code changes. Read-only.
argument-hint: "[base-ref]"
allowed-tools: Read, Grep, Glob, Bash(git status:*), Bash(git diff:*), Bash(git log:*), Bash(git show:*), Bash(git merge-base:*), Bash(git rev-parse:*), Bash(git ls-files:*)
---
# Code change analysis

## Constraints
- Read-only. Never edit, create, or delete files.
- Never run commands that modify the repository or working tree (commit,
  add, checkout, reset, stash, rebase, merge, push, clean, npm install).
  Do not run tests.
- Project rules, layout, and stack come from CLAUDE.md. Cite them by rule
  number; do not restate them.
- Every finding needs evidence: `path:line` and a short diff excerpt.
  Anything without evidence goes under "Open questions".

## Base reference
The base is `$ARGUMENTS` if given (a branch, tag, or commit), otherwise
`main`. Below, `<base>` means that ref. If it does not resolve
(`git rev-parse --verify <base>`), stop and report it.

## Procedure
1. Collect the changes:
   - `git status --short`
   - `git diff --staged` (staged)
   - `git diff` (unstaged)
   - `git log --oneline <base>..HEAD` and `git diff <base>...HEAD` (branch commits)
   - `git ls-files --others --exclude-standard` (untracked). Read only
     relevant ones (source, specs, contracts, tests, config); skip
     generated output, logs, and binaries, and list skipped files.
   If a source is empty, say so in the report.
2. Map each changed file to a component from the CLAUDE.md layout.
3. Read related files only when they matter:
   - API routes, request or response shapes, or shared types changed →
     contracts/openapi.yaml and contracts/types.ts. Flag drift.
   - Feature behavior changed → the matching specs/<feature>.md
     acceptance criteria.
   - Code changed → existing tests covering it (Grep under server, web,
     tests/e2e) to find coverage gaps.
4. Assess risks and assign severity.
5. Write the report in the exact format below.

## Severity
- **Critical**: contract break, data loss, or a schema change that breaks existing databases.
- **High**: breaks a CLAUDE.md rule or an acceptance criterion.
- **Medium**: missing or weakened tests, unhandled edge case.
- **Low**: naming, style, minor cleanup.

## Report format
Use these headings in this order. Write "None" for empty sections.

```
## Change analysis: <branch> vs <base>

### Summary
<2–4 sentences: what changed and the overall risk level>

### Sources
| Source | Files | Notes |
|--------|-------|-------|
| Staged | | |
| Unstaged | | |
| Untracked | | |
| Branch commits (<base>..HEAD) | | |

### Affected components
| Component | Files | Change |
|-----------|-------|--------|

### Risks
| # | Severity | Risk | Evidence | Impact |
|---|----------|------|----------|--------|

### Recommended tests
| # | Level (server / web / e2e) | Scenario | Covers (risk # / criterion) |
|---|----------------------------|----------|-----------------------------|

### Open questions
- <question, with what evidence is missing>
```
