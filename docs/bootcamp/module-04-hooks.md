# Module 04 — Hooks: automatic TypeScript validation

## Objective
Run TypeScript validation automatically after Claude edits frontend code, so that type
errors are reported back to Claude right away instead of being found later by hand.

## Claude Code execution lifecycle
Claude decides on a tool call (for example `Edit`), the tool runs, and Claude Code then
fires lifecycle events. `PreToolUse` runs before the tool; `PostToolUse` runs after the tool
has completed successfully. Hook output can be fed back to Claude as part of the conversation.

## PostToolUse event and Edit/Write matcher
The hook is registered on `PostToolUse` with the matcher `Edit|Write`, so it runs after
any file edit or file write made by Claude. Other tools (Read, Bash, …) do not trigger it.

## Hooks configuration in settings.json
`.claude/settings.json` (project scope):

```json
{ "hooks": { "PostToolUse": [ { "matcher": "Edit|Write",
  "hooks": [ { "type": "command",
    "command": "node \"$CLAUDE_PROJECT_DIR/.claude/hooks/validate-code.mjs\"",
    "timeout": 120 } ] } ] } }
```

## Validation script responsibilities
`.claude/hooks/validate-code.mjs`:
- Reads the hook event from stdin and gets the edited file path.
- Decides whether the file is in scope.
- Runs `npm exec -w web -- tsc --noEmit` and interprets the result.
- Sends the outcome back to Claude Code through its exit code and stderr.

## JSON input through stdin
Claude Code passes the event as JSON on stdin. The script uses `tool_input.file_path`
(and `cwd` as a fallback for the project root). Invalid JSON → exit 1; no file path → exit 0.

## File scope and execution constraints
- Only `.ts` / `.tsx` files under `web/src/` are validated; everything else exits 0 immediately.
- `tsc` has a 90 s internal timeout, kept below the 120 s hook timeout in settings.json.
- The check covers the whole `web` workspace (type check only, `--noEmit`; no build, no tests).

## Exit codes 0, 1 and 2
| Code | Meaning | Effect |
|------|---------|--------|
| 0 | Validation passed or file out of scope | Nothing is sent to Claude |
| 1 | Infrastructure error (bad input, npm/tsc could not run, timeout, signal) | Non-blocking; shown as a hook error |
| 2 | TypeScript errors found | Blocking feedback: stderr is sent to Claude |

## Windows and macOS compatibility design
- Written in Node.js (`.mjs`) instead of a shell script, so it runs the same way on both systems.
- Path is quoted and uses `$CLAUDE_PROJECT_DIR`, so it works with spaces and any working directory.
- Path separators are normalized to `/` before the scope check.
- `spawnSync` uses `shell: true` only on Windows, where `npm` is `npm.cmd`.

## Flow

```mermaid
flowchart TD
    A[Claude calls Edit/Write] --> B[Tool modifies the file]
    B --> C{PostToolUse matcher Edit or Write?}
    C -- no --> Z[No hook]
    C -- yes --> D[validate-code.mjs reads JSON from stdin]
    D --> E{.ts/.tsx under web/src?}
    E -- no --> F[exit 0: silent]
    E -- yes --> G[npm exec -w web -- tsc --noEmit]
    G --> H{Result}
    H -- passed --> F
    H -- TS errors --> I[exit 2: errors on stderr]
    H -- could not run --> J[exit 1: non-blocking hook error]
    I --> K[Claude Code shows errors to Claude]
    F --> L[Claude only sees the normal Edit result]
    K --> M[Edit is NOT reverted: the file stays modified]
```

## Exercise

### Initial state
Initial TypeScript validation: exit code 0.

### Controlled TypeScript error introduced
In `web/src/search.ts`, line 20 was changed with the `Edit` tool:

```ts
const url = foldAscii(bookmark.url);          // original
const url: number = foldAscii(bookmark.url);  // controlled error
```

### Actual automatic Hook execution
No TypeScript command was run by hand. The hook ran automatically after `Edit` and reported:

```
[validate-code] TypeScript validation FAILED after editing web/src/search.ts.
Fix the following errors:

src/search.ts(20,9): error TS2322: Type 'string' is not assignable to type 'number'.
src/search.ts(25,42): error TS2339: Property 'includes' does not exist on type 'number'.
```

### Detected errors TS2322 and TS2339
- **TS2322** (line 20): `foldAscii` returns `string`, but the variable is declared `number`.
- **TS2339** (line 25): a follow-on error; `url.includes(...)` does not exist on `number`.

Following the instructions, the error was not fixed at this step, even though the hook asked for a fix.

### Application code restoration
The original line was restored with `Edit`. No hook error was reported after the restoration.
The successful automatic validation did **not** show an explicit message: on exit 0 the
script's "passed" line is not sent to Claude. So the final result was confirmed with an
independent TypeScript run: exit code 0. No application code changes remain.

## Lessons learned and limitations
- **PostToolUse detects and reports errors, but it does not block or revert an edit that already happened.**
  Exit code 2 only sends feedback; the file stays modified until someone fixes it.
- A silent success cannot be told apart from "the hook did not run". An independent check is needed to confirm success.
- The check is a type check only. No unit, integration or E2E tests were run in this exercise.
- One edit can cause several errors (TS2339 came from TS2322). Fix the first error first.
- Every in-scope edit type-checks the whole `web` workspace, which adds a little time to each edit.
- Files outside `web/src` (for example `/server`) are not validated by this hook.
