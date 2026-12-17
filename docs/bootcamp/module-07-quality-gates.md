# Module 07 — Automated Validation & Quality Gates

> **Evidence status:** results in [Real execution evidence](#real-execution-evidence) were
> observed on GitHub and reported for this module. Anything that was not observed is listed under
> [Limitations](#limitations-and-what-was-not-verified) and is not claimed as fact.

## Objective
Module 06 made CI **run** on every pull request. Module 07 makes CI **decide**:

1. every run produces machine-readable reports (JUnit XML, Playwright JSON/HTML);
2. every run writes a human-readable **Execution Summary** to the run page;
3. reports are kept as **artifacts** with a fixed retention;
4. `main` is protected so a PR **cannot be merged** unless the `checks` and `e2e` jobs pass;
5. the gate is proven by a **controlled failure** (merge blocked) and a **recovery** (merge enabled).

The only file changed by the implementation is `.github/workflows/ci.yml`. No application code,
test or contract was modified.

## Automated validation fundamentals
Automated validation means the same objective checks run on every change, on a clean machine,
without anyone remembering to run them. In this repository they are:

| Validation | Command | Job | Report |
|---|---|---|---|
| Backend type-check | `npx --no -- tsc -p server/tsconfig.json` | `checks` | Step outcome only |
| Frontend build | `npm run build -w web` (`tsc && vite build`) | `checks` | Step outcome only |
| Backend tests | `npm run test:server` (Vitest + supertest) | `checks` | `reports/results/junit-server.xml` |
| Frontend tests | `npm run test:web` (Vitest + jsdom) | `checks` | `reports/results/junit-web.xml` |
| End-to-end tests | `npm run test:e2e` (Playwright, Chromium) | `e2e` | `reports/results/playwright.json`, `playwright-report/` |

Validation alone only produces information. A **quality gate** turns that information into a
decision about whether the change may move forward.

## Quality Gates: definition and purpose
A quality gate is a **mandatory pass/fail condition** that a change must meet before it is
promoted (here: merged into `main`).

| Concept | Who enforces it | What happens when it fails |
|---|---|---|
| CI check (Module 06) | GitHub Actions | The PR shows a red check; merging is still possible |
| Quality gate (Module 07) | GitHub Actions **+ branch protection** | The merge button is disabled |

Purpose:
- **Consistency:** the same rules apply to every PR, whoever opens it.
- **Fast feedback:** failures are visible on the PR before review.
- **Protection of `main`:** a broken change cannot reach the protected branch through a PR.
- **Traceability:** each decision is backed by a run ID, reports and a summary.

```mermaid
flowchart LR
    PR[Pull request to main] --> CI[GitHub Actions<br/>checks → e2e]
    CI --> R{Required checks<br/>checks and e2e<br/>both passed?}
    R -- yes --> M[Merge enabled]
    R -- no --> B[Merge blocked<br/>'Merging is blocked due to<br/>failing merge requirements.']
```

## Execution statuses
GitHub uses four statuses that matter here. They exist at three levels: step, job and PR check.

| Status | Step level (`steps.<id>.outcome`) | Job level | As a required status check |
|---|---|---|---|
| `success` | Command exited with code `0` | All steps that ran succeeded | **Passes** |
| `failure` | Command exited non-zero | At least one step failed | **Blocks** merge |
| `skipped` | Its `if:` was false | Its `needs:` failed, or its `if:` was false | **Counts as passing** (see below) |
| `cancelled` | Run cancelled while pending/running | Run cancelled (manual, concurrency, timeout) | **Blocks** merge |

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> in_progress
    queued --> skipped: needs failed / if false
    in_progress --> success: exit code 0
    in_progress --> failure: exit code ≠ 0
    in_progress --> cancelled: cancelled / superseded
    success --> [*]
    failure --> [*]
    skipped --> [*]
    cancelled --> [*]
```

## Status Checks vs Required Status Checks

| | Status check | Required status check |
|---|---|---|
| Created by | Every job that runs on the PR (`checks`, `e2e`) | Branch protection setting on the target branch |
| Visible on the PR | Yes | Yes, marked **Required** |
| Effect of failure | Informational | Merge button disabled |
| Depends on target branch | No | Yes, only branches with a rule (here: `main`) |
| Identified by | Job `name:` | The same name, chosen in branch protection |

The job `name:` values in `ci.yml` (`name: checks`, `name: e2e`) are the exact strings that were
selected as required checks. Renaming a job would leave the rule waiting for a check that never
reports.

## Branch Protection Rules
A branch protection rule attaches conditions to a branch. Those conditions are evaluated on every
PR that **targets** that branch. In this repository only `main` is protected, which is why the
gate was demonstrated with a PR into `main` (see [Why two Pull Requests](#why-two-pull-requests)).

## JUnit XML reporting
Vitest writes a JUnit XML file in addition to its normal console output:

```yaml
      - name: Server tests
        id: test_server
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: >-
          npm run test:server -- --
          --reporter=default --reporter=junit
          --outputFile.junit="$GITHUB_WORKSPACE/reports/results/junit-server.xml"
```

| Flag | Effect |
|---|---|
| `--reporter=default` | Keeps the normal console output in the job log |
| `--reporter=junit` | Adds the JUnit XML reporter |
| `--outputFile.junit=…` | Writes the XML to an absolute path in the workspace |

The path is absolute (`$GITHUB_WORKSPACE/...`) because Vitest runs inside the workspace folder
(`server/` or `web/`) and would otherwise resolve a relative path from there.

JUnit XML is a widely supported format: the root `<testsuites>` element carries `tests`,
`failures` and `errors`, and each `<testsuite>` carries its own counts, including `skipped`.

## Playwright reporting
Playwright reporters are configured in `tests/e2e/playwright.config.ts`, not in `ci.yml`:

```ts
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: join(repoRoot, "playwright-report") }],
    ["json", { outputFile: join(repoRoot, "reports/results/playwright.json") }],
  ],
```

| Reporter | Output | Used by |
|---|---|---|
| `list` | Job log | Humans reading the log |
| `html` | `playwright-report/` | Downloaded artifact, browsable report |
| `json` | `reports/results/playwright.json` | `e2e` Execution summary (`stats` block) |

Playwright's JSON `stats` block uses its own vocabulary: `expected` (passed as expected),
`unexpected` (failed), `flaky` (passed after retry; always `0` here because `retries: 0`) and
`skipped`.

## Artifacts and retention policies

| Artifact name (template) | Job | Contents | `if-no-files-found` | Retention |
|---|---|---|---|---|
| `junit-pr-<PR>-attempt-<N>` | `checks` | `junit-server.xml`, `junit-web.xml` | `warn` | 14 days |
| `playwright-pr-<PR>-attempt-<N>` | `e2e` | `playwright-report/`, `playwright.json`, `test-results/` | `ignore` | 14 days |

```yaml
      - name: Upload JUnit reports
        if: ${{ !cancelled() }}
        uses: actions/upload-artifact@v4
        with:
          name: junit-pr-${{ github.event.pull_request.number }}-attempt-${{ github.run_attempt }}
          path: |
            reports/results/junit-server.xml
            reports/results/junit-web.xml
          if-no-files-found: warn
          retention-days: 14
```

- `if: ${{ !cancelled() }}` uploads reports even when a test failed, which is when they are most needed.
- `attempt-<N>` gives each re-run its own artifact instead of overwriting the previous one.
- JUnit uses `warn` (a missing report is suspicious); Playwright uses `ignore` because
  `test-results/` is legitimately empty on a green run.
- `retention-days: 14` overrides the repository default. Artifacts are deleted automatically after that.
- All report paths are gitignored (`reports/results/`, `playwright-report/`, `test-results/`).

## Execution Summary and `GITHUB_STEP_SUMMARY`
`GITHUB_STEP_SUMMARY` is an environment variable that points to a file. Markdown appended to it
is rendered on the run's **Summary** page. Each job has an informational `Execution summary` step:

```yaml
      - name: Execution summary
        if: ${{ !cancelled() }}
        env:
          PR_NUMBER: ${{ github.event.pull_request.number }}
          HEAD_SHA: ${{ github.event.pull_request.head.sha }}
          MERGE_SHA: ${{ github.sha }}
          RUN_ID: ${{ github.run_id }}
          RUN_ATTEMPT: ${{ github.run_attempt }}
          OUT_TYPECHECK: ${{ steps.typecheck.outcome }}
          OUT_BUILD: ${{ steps.build.outcome }}
          OUT_TEST_SERVER: ${{ steps.test_server.outcome }}
          OUT_TEST_WEB: ${{ steps.test_web.outcome }}
        run: |
          node - <<'EOF'
          ...
          fs.appendFileSync(e.GITHUB_STEP_SUMMARY, md + "\n");
          EOF
```

Design decisions:

| Decision | Reason |
|---|---|
| Values passed through `env:`, not interpolated into the script | Avoids injecting `${{ }}` values into shell/JS source |
| `node -` with a quoted heredoc (`<<'EOF'`) | No extra dependency; the shell does not expand `$` inside the script |
| Counts read from the real XML/JSON reports | The summary reports facts, not assumptions |
| Missing/unparseable report → `data not available (…)` | Never prints a fake `0` |
| Unknown outcome → `❔ <value>` | Never maps an unexpected value to success |
| Step never calls `exit 1` | **Informational only**: it cannot change the job result |

`checks` summary contents: PR number, PR head SHA, merge commit tested, execution ID and attempt,
the four validation outcomes, and a JUnit table (Backend, Frontend, Total).
`e2e` summary contents: the same identifiers, the Playwright outcome, and the
`expected / unexpected / flaky / skipped` counts.

`github.sha` on a `pull_request` event is the **merge commit** GitHub creates from the PR head and
the base branch, so both SHAs are shown: the one the author pushed and the one actually tested.

## Step identifiers and outcomes
A step only exposes its result if it has an `id:`.

| `id` | Read by | Expression |
|---|---|---|
| `install` | `if:` of the four validations | `steps.install.outcome == 'success'` |
| `typecheck` | `checks` summary | `steps.typecheck.outcome` |
| `build` | `checks` summary | `steps.build.outcome` |
| `test_server` | `checks` summary | `steps.test_server.outcome` |
| `test_web` | `checks` summary | `steps.test_web.outcome` |
| `playwright` | `e2e` summary | `steps.playwright.outcome` |

`outcome` is the result **before** `continue-on-error` is applied; `conclusion` is the result after.
The workflow uses no `continue-on-error`, so both are equal here; `outcome` was chosen because it
always reflects what the command really did.

The guard `${{ !cancelled() && steps.install.outcome == 'success' }}` means: run even if an earlier
validation failed (so one run reports every problem), but not if the install failed or the run was
cancelled.

## npm argument forwarding and reporters
The test commands go through two npm layers before reaching Vitest:

```
npm run test:server -- -- --reporter=default --reporter=junit --outputFile.junit=...
│                    │  │
│                    │  └─ second "--": appended to the root script, so the inner npm
│                    │     (npm test -w server) forwards the flags to vitest
│                    └──── first "--": ends the outer npm run's own options
└───────────────────────── root script "test:server" = "npm test -w server"
```

Resulting chain: `npm test -w server -- --reporter=…` → `vitest run --reporter=…`.

| Variant | What happens |
|---|---|
| `npm run test:server --reporter=junit` | The outer npm reads `--reporter` as an npm config value; Vitest never sees it |
| `npm run test:server -- --reporter=junit` | The inner `npm test` receives `--reporter` and again treats it as npm config |
| `npm run test:server -- -- --reporter=junit` | Vitest receives the flag (**used in `ci.yml`**) |

The same pattern is used for `test:web`. For Playwright no forwarding is needed: reporters come
from `playwright.config.ts`.

## Pipeline architecture and job dependencies

```mermaid
flowchart TD
    A[pull_request<br/>opened · synchronize · reopened] --> B{concurrency<br/>ci-pr-&lt;PR&gt;<br/>cancel-in-progress}
    B --> C

    subgraph C[Job: checks · timeout 15 min]
        C1[Checkout] --> C2[Set up Node 20]
        C2 --> C3[npm ci · id: install]
        C3 --> C4[Typecheck backend · id: typecheck]
        C4 --> C5[Build frontend · id: build]
        C5 --> C6[Server tests · id: test_server<br/>JUnit]
        C6 --> C7[Web tests · id: test_web<br/>JUnit]
        C7 --> C8[Upload JUnit reports<br/>if: !cancelled]
        C8 --> C9[Execution summary<br/>if: !cancelled]
    end

    C -- "needs: checks (success only)" --> D

    subgraph D[Job: e2e · timeout 20 min]
        D1[Checkout] --> D2[Set up Node 20]
        D2 --> D3[npm ci]
        D3 --> D4[Install Chromium + deps]
        D4 --> D5[Playwright E2E · id: playwright]
        D5 --> D6[Upload Playwright artifacts<br/>if: !cancelled]
        D6 --> D7[Execution summary<br/>if: !cancelled]
    end

    C8 --> AJ[(junit-pr-N-attempt-K · 14 d)]
    D6 --> AP[(playwright-pr-N-attempt-K · 14 d)]
    C --> RC1[Required check: checks]
    D --> RC2[Required check: e2e]
```

`e2e` has `needs: checks`. If `checks` ends in `failure` or `cancelled`, `e2e` is **skipped**:
it never starts a runner, uploads no artifact and writes no summary.

## GitHub branch protection configuration
Configured in **Settings → Branches → Branch protection rules** for `main`:

| Setting | Value | Effect |
|---|---|---|
| Protected branch | `main` | Rule applies only to PRs targeting `main` |
| Require a pull request before merging | Enabled | No direct pushes to `main` |
| Require approvals | Disabled | No reviewer approval needed (see limitations) |
| Require status checks to pass | Enabled | Merge depends on CI |
| Required checks | `checks`, `e2e` | Both job names must report a passing state |
| Require branches to be up to date | Enabled | PR must include the latest `main` before merging |
| Do not allow bypassing the above settings | Enabled | Administrators are also subject to the rule |
| Allow force pushes | Disabled | History of `main` cannot be rewritten |
| Allow deletions | Disabled | `main` cannot be deleted |

## Why two Pull Requests

| | PR #7 — official | PR #8 — experimental |
|---|---|---|
| Source | `bootcamp/module-07-quality-gates` | `bootcamp/m07-fault-injection` |
| Target | `bootcamp/module-06-github-actions` | `main` |
| Purpose | Deliver the permanent implementation | Demonstrate merge blocking and recovery |
| Protected target? | No | Yes |
| Contains the fault | Never | Yes, then reverted |

```mermaid
gitGraph
    commit id: "module-06"
    branch bootcamp/module-07-quality-gates
    commit id: "quality gates (PR #7)"
    branch bootcamp/m07-fault-injection
    commit id: "88290eb inject failure" type: REVERSE
    commit id: "git revert --no-edit 88290eb" type: HIGHLIGHT
```

- PR #7 follows the bootcamp's stacked-branch convention (module 07 on top of module 06). Its target
  is not protected, so it shows that the reports and summaries work, but it **cannot** demonstrate
  a blocked merge.
- PR #8 targets `main`, the only protected branch, so it is the one where required checks are
  enforced. It was used for an intentional failure and its recovery, keeping that experiment out
  of the official PR's history.

## Controlled Fault Injection
The failure was injected **in the workflow, not in the application or its tests**. Commit
`88290eb` added one step at the end of the `checks` job:

```yaml
      - name: Controlled quality gate failure
        run: |
          echo "::error::Intentional quality gate failure"
          exit 1
```

Why in the workflow:
- no test, application file or contract is touched (CLAUDE.md rules 2 and 5);
- the failure is deterministic and has one obvious cause;
- the revert is a five-line removal in a single file.

Because the step is placed **after** `Upload JUnit reports` and `Execution summary`, all real
validations ran and passed first, their reports were uploaded, and only then did the job fail.

```mermaid
sequenceDiagram
    participant Dev as Developer
    participant GH as GitHub PR #8 → main
    participant C as Job checks
    participant E as Job e2e
    Dev->>GH: push 88290eb (fault step)
    GH->>C: run 50081451695
    C->>C: typecheck, build, 215 + 178 tests ✅
    C->>C: upload JUnit, write summary ✅
    C->>C: Controlled quality gate failure → exit 1 ❌
    C-->>GH: checks = failure
    GH-->>E: needs not met → skipped
    GH-->>Dev: "Merging is blocked due to failing merge requirements."
    Dev->>GH: push git revert --no-edit 88290eb
    GH->>C: run 50082067689 → success
    GH->>E: e2e → success (136 expected)
    GH-->>Dev: merge button enabled
```

### Why the JUnit reports show passing tests in a failed run
JUnit XML records **test results only**. In run `50081451695` all 215 backend and 178 frontend
tests passed, so the reports correctly show no failures. The job failed afterwards for a reason
that is not a test: a workflow step exiting with code `1`. The workflow result is the combination
of every step; a JUnit report describes only one of them. Reading the job status and the reports
together is what tells you the failure is in the pipeline, not in the code.

### Why a skipped `e2e` does not by itself guarantee merge blocking
GitHub treats a **skipped** job as satisfying a required status check. In run `50081451695`
the merge was blocked because `checks` was `failure`, not because `e2e` was `skipped`. If
`checks` were not a required check, the same run (checks failed, e2e skipped) would leave
both required checks in a passing-or-skipped state. Requiring **both** jobs is what closes
that gap: the upstream failure is what blocks, the downstream skip is a consequence.

## Exit codes and error annotations

| Mechanism | Example | Result |
|---|---|---|
| Exit code `0` | Any successful command | Step `success` |
| Non-zero exit code | `exit 1`, failing `vitest run`, failing `tsc` | Step `failure` → job `failure` |
| Workflow command `::error::` | `echo "::error::Intentional quality gate failure"` | Error annotation on the run and in the log |

The annotation and the exit code are independent: `::error::` alone does **not** fail a step; it
only reports a message. The `exit 1` is what produces the failure. Combining them gives a readable
reason next to the red status.

## Recovery using `git revert`

```bash
git switch bootcamp/m07-fault-injection
git revert --no-edit 88290eb
git push
```

| Option | Why it was / wasn't used |
|---|---|
| `git revert` | **Used.** Adds a new commit that undoes `88290eb`; history stays intact and auditable |
| `git reset` + force push | Not used: rewrites published history of a PR branch |
| Manual edit of `ci.yml` | Not used: harder to prove it exactly undoes the fault |

`--no-edit` keeps the default message `Revert "<original subject>"`. The push triggered the
`synchronize` event, and therefore run `50082067689`.

## Real execution evidence
Repository: [`miguelmuuklabs/bookmarks`](https://github.com/miguelmuuklabs/bookmarks)

| Item | Link |
|---|---|
| PR #7 (official) | <https://github.com/miguelmuuklabs/bookmarks/pull/7> |
| PR #8 (experimental) | <https://github.com/miguelmuuklabs/bookmarks/pull/8> |
| Run 50078919767 (PR #7, success) | <https://github.com/miguelmuuklabs/bookmarks/actions/runs/50078919767> |
| Run 50081451695 (PR #8, fault) | <https://github.com/miguelmuuklabs/bookmarks/actions/runs/50081451695> |
| Run 50082067689 (PR #8, recovery) | <https://github.com/miguelmuuklabs/bookmarks/actions/runs/50082067689> |

### Run 50078919767 — official implementation (PR #7)

| Item | Observed |
|---|---|
| `checks` | success — 36 s |
| `e2e` | success — 2 min 6 s |
| Backend tests (JUnit) | 215 passed |
| Frontend tests (JUnit) | 178 passed |
| Playwright | 136 passed |
| Total | **529 passed** |
| Artifacts | 2 |

### Run 50081451695 — controlled failure (PR #8, commit `88290eb`)

| Item | Observed |
|---|---|
| Backend tests (JUnit) | 215 passed |
| Frontend tests (JUnit) | 178 passed |
| `checks` | **failure** |
| `e2e` | **skipped** |
| Artifacts | 1 (JUnit only; `e2e` never ran) |
| Total duration | 27 s |
| Merge | **Blocked** — "Merging is blocked due to failing merge requirements." |

### Run 50082067689 — recovery (PR #8, after revert)

| Item | Observed |
|---|---|
| `checks` | success |
| `e2e` | success |
| Playwright | 136 expected, 0 unexpected, 0 flaky, 0 skipped |
| Artifacts | 2 |
| Total duration | 2 min 12 s |
| Merge button | **Enabled** |

### Comparison

| | 50078919767 | 50081451695 | 50082067689 |
|---|---|---|---|
| PR → target | #7 → module-06 | #8 → `main` | #8 → `main` |
| `checks` | success | failure | success |
| `e2e` | success | skipped | success |
| Artifacts | 2 | 1 | 2 |
| Gate enforced | No (unprotected target) | Yes — blocked | Yes — passed |

### Node.js runtime deprecation warnings
The runs showed Node.js runtime deprecation warnings. These refer to the **Actions runtime**:
the Node.js version that the GitHub runner uses to execute JavaScript actions such as
`actions/checkout@v4`, `actions/setup-node@v4` and `actions/upload-artifact@v4`, as declared by
each action's own `action.yml`.

| | Actions runtime | Project Node.js |
|---|---|---|
| Set by | The action's `action.yml` (`runs.using`) and the runner | `actions/setup-node` with `node-version: 20` |
| Runs | The action's own code (checkout, cache, upload) | `npm ci`, `tsc`, Vitest, Playwright, the summary script |
| Changed by this repo | Only by upgrading the action version | Yes, in `ci.yml` |

The warnings are **not** about the project's Node 20 and did not affect any job result. They are
resolved by moving to action versions that target a newer runtime when available, not by changing
`node-version`. The exact warning text was not captured in this document.

## Security considerations

- **Least privilege:** `permissions: contents: read`; no write token, no secrets.
- **No script injection:** dynamic values reach the summary script through `env:`, and the heredoc is quoted.
- **`pull_request`, not `pull_request_target`:** PR code never runs with base-repository secrets.
- **Informational steps cannot pass a failed job:** summary steps never exit non-zero and run after the validations.
- **Artifacts expire:** reports may contain screenshots and traces of test data; they are deleted after 14 days.
- **No bypass:** "Do not allow bypassing" applies the rule to administrators; force pushes and deletion of `main` are disabled.

## Limitations and what was not verified

**Design limitations**
- **The workflow is part of the PR.** On `pull_request`, GitHub runs the `ci.yml` from the PR's
  merge commit. A PR can therefore edit the workflow itself (as PR #8 did on purpose). Required
  checks are matched by job name, so a malicious PR could weaken a job and still report `checks`.
  Mitigations not configured here: required approvals, CODEOWNERS on `.github/workflows/`.
- **No approvals required:** one person can open and merge a PR once checks pass.
- **Only `main` is protected:** stacked PRs such as PR #7 are not gated.
- **Skipped counts as passing:** see [above](#why-a-skipped-e2e-does-not-by-itself-guarantee-merge-blocking).
- **Type-check and build have no reports:** only their step outcome is in the summary.
- **Floating versions:** `ubuntu-latest` and `@v4` tags can change without a commit here.

**Evidence limitations**
- The downloaded artifacts were **not inspected** for this document. Their count (1 or 2) was
  observed on the run page; their file contents were not opened. Artifact names are documented
  from the template in `ci.yml`, not from a recorded listing.
- The exact `::error::` annotation as rendered by GitHub and the exact text of the Node.js runtime
  deprecation warnings were not captured.
- Durations of the individual jobs in runs 50081451695 and 50082067689 were not recorded; only totals.
- The local clone's `origin` is `DianaSiqueirosVea/bookmarks`, whose fault-injection branch has
  equivalent commits with different SHAs (`17a03a8` inject, `43f3b49` revert). The SHA `88290eb`
  and all run IDs refer to `miguelmuuklabs/bookmarks`. The fault step shown above was taken from the
  local commit; it is assumed identical to `88290eb` and was not compared byte by byte.
- No tests were run locally for this document.

## Step-by-step reproduction guide

**1. Configure branch protection** on `main` with the settings in
[the table above](#github-branch-protection-configuration). Required checks become selectable
after each job has reported at least once.

**2. Verify the green path** (any PR to `main` with the current `ci.yml`): both checks pass, the
run **Summary** shows two Execution Summary sections, and two artifacts are listed.

**3. Inject the controlled failure**

```bash
git switch bootcamp/module-07-quality-gates
git switch -c bootcamp/m07-fault-injection
# Append the "Controlled quality gate failure" step at the end of the checks job in ci.yml
git add .github/workflows/ci.yml
git commit -m "test: inject controlled quality gate failure"
git push -u origin bootcamp/m07-fault-injection
gh pr create --base main --head bootcamp/m07-fault-injection \
  --title "Module 07: controlled quality gate failure" --body "Experimental, do not merge."
```

**4. Observe:** `checks` = failure, `e2e` = skipped, one artifact, an error annotation, and the
message "Merging is blocked due to failing merge requirements."

```bash
gh pr checks <PR>            # check states
gh run view <RUN_ID>         # jobs, annotations
```

**5. Recover**

```bash
git revert --no-edit <FAULT_SHA>
git push
```

**6. Observe:** both checks succeed, two artifacts, and the merge button is enabled.

**7. Close the experimental PR** without merging if it was only for demonstration.

## Final deliverables

| Deliverable | Location |
|---|---|
| Quality-gate workflow (JUnit, artifacts, summaries, step IDs) | `.github/workflows/ci.yml` (PR #7) |
| Branch protection on `main` with required `checks` and `e2e` | GitHub repository settings |
| Controlled failure and recovery | PR #8, runs 50081451695 and 50082067689 |
| Technical documentation | `docs/bootcamp/module-07-quality-gates.md` |

## Conclusions
- CI now produces **evidence**, not just a color: JUnit XML, Playwright JSON/HTML, two Execution
  Summaries and 14-day artifacts per run.
- Branch protection turns the `checks` and `e2e` jobs into a **real gate**: a failing `checks`
  blocked the merge into `main`, and a clean revert re-enabled it.
- The experiment showed that **job status and test reports answer different questions**: 393 unit
  tests passed in a run whose gate correctly failed.
- A skipped downstream job is not a safeguard by itself; the gate holds because the upstream job is
  also required.
- The main remaining gaps are governance ones (no approvals, workflow editable by the PR), not
  pipeline ones.
