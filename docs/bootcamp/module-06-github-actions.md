# Module 06 — GitHub Actions: Continuous Integration

> **Evidence status:** sections marked **`EVIDENCE PENDING`** still need the observed
> local and GitHub results. Nothing in them is filled in until those results are provided.

## Objective
Run the project's quality gates automatically on every pull request, so a change is
typechecked, built and tested on a clean machine before it is merged. Before this module the
gates existed only as local commands (`CLAUDE.md` → Commands). Rule 1 ("run the relevant tests
before saying a task is done") now applies on GitHub too.

## What CI means here
Continuous Integration means every proposed change is checked automatically against the
same commands a developer runs locally. In this repository CI:

- runs only on pull requests;
- reuses the existing npm scripts (`test:server`, `test:web`, `test:e2e`, `build -w web`);
- reports one GitHub check per job (`checks`, `e2e`) on the PR;
- keeps the Playwright reports as a downloadable artifact.

The workflow lives in a single file: `.github/workflows/ci.yml`.

## Architecture

```mermaid
flowchart TD
    A[Pull request<br/>opened · synchronize · reopened] --> B{Concurrency group<br/>ci-pr-&lt;PR number&gt;}
    B -- newer push cancels older run --> C

    subgraph C[Job: checks · ubuntu-latest · 15 min]
        C1[Checkout] --> C2[Set up Node 20 + npm cache]
        C2 --> C3[npm ci]
        C3 --> C4[Typecheck backend]
        C3 --> C5[Build frontend]
        C3 --> C6[Server tests]
        C3 --> C7[Web tests]
    end

    C -- needs: checks succeeded --> D

    subgraph D[Job: e2e · ubuntu-latest · 20 min]
        D1[Checkout] --> D2[Set up Node 20 + npm cache]
        D2 --> D3[npm ci]
        D3 --> D4[Install Chromium + system deps]
        D4 --> D5[Playwright E2E]
        D5 --> D6[Upload Playwright artifacts<br/>unless cancelled]
    end

    C --> E[PR check: checks]
    D --> F[PR check: e2e]
    D6 --> G[(Artifact<br/>playwright-pr-N-attempt-K<br/>14 days)]
```

The four checks after `npm ci` are drawn in parallel because each one depends only on the
install, not on the others. On the runner they still run one after another, in file order.

## YAML structure
A workflow file has three main levels:

| Level | Keys used in `ci.yml` | Meaning |
|---|---|---|
| Workflow | `name`, `on`, `permissions`, `concurrency`, `jobs` | When it runs and with which rights |
| Job | `name`, `runs-on`, `timeout-minutes`, `needs`, `steps` | One fresh virtual machine per job |
| Step | `name`, `id`, `if`, `uses`, `with`, `run` | One command or action inside the job |

Indentation defines nesting, and `${{ … }}` marks an expression that GitHub evaluates
before running the step.

## Triggers

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened]
```

| Activity type | Fires when |
|---|---|
| `opened` | A PR is created |
| `synchronize` | New commits are pushed to the PR's head branch |
| `reopened` | A closed PR is reopened |

These three are also GitHub's default types for `pull_request`. Listing them makes the
intent explicit. For `pull_request`, the runner checks out a merge commit of the PR head
into the base branch, so CI tests the result of merging, not just the branch.

There is no `push` trigger, so commits pushed straight to `main` are not checked
(see [Limitations](#limitations)).

## Jobs
| Job | Depends on | Timeout | Purpose |
|---|---|---|---|
| `checks` | — | 15 min | Static analysis, build, unit/integration tests |
| `e2e` | `checks` | 20 min | Full-stack browser tests with Playwright |

Each job gets a new, empty runner. Nothing on disk is shared between them, which is why
`e2e` repeats the checkout, Node setup and `npm ci`.

## Runners

```yaml
runs-on: ubuntu-latest
```

Both jobs use GitHub-hosted Ubuntu runners. `ubuntu-latest` is a moving label: GitHub
moves it to newer Ubuntu images over time, so the OS and preinstalled tools can change
between runs without any change to this repository.

## Steps: `uses`, `with` and `run`
A step either calls a reusable action (`uses`) or runs a shell command (`run`).

```yaml
      - name: Set up Node 20
        uses: actions/setup-node@v4   # reusable action, pinned to major version v4
        with:                         # inputs passed to that action
          node-version: 20
          cache: npm

      - name: Install dependencies
        id: install                   # lets later steps read steps.install.outcome
        run: npm ci                   # shell command (bash on Ubuntu runners)
```

| Key | Used for | Example in `ci.yml` |
|---|---|---|
| `uses` | Run a published action at a version | `actions/checkout@v4`, `actions/setup-node@v4`, `actions/upload-artifact@v4` |
| `with` | Inputs for that action | `node-version: 20`, `cache: npm`, `path:`, `retention-days: 14` |
| `run` | A shell command | `npm ci`, `npm run test:server` |
| `id` | Name a step so others can reference it | `install` |
| `if` | Run the step only when a condition is true | `${{ !cancelled() && steps.install.outcome == 'success' }}` |

## Variables and contexts
The workflow does not define its own `env:` block. It reads only GitHub's built-in contexts:

| Expression | Where | Value |
|---|---|---|
| `github.event.pull_request.number` | `concurrency.group`, artifact name | The PR number |
| `github.run_attempt` | artifact name | 1 on the first run, +1 on each re-run |
| `steps.install.outcome` | `if:` in `checks` | `success`, `failure`, `cancelled` or `skipped` |
| `cancelled()` | `if:` | True if the run was cancelled |

GitHub-hosted runners also set the environment variable `CI=true`. The Playwright config
reads it:

```ts
// tests/e2e/playwright.config.ts
forbidOnly: !!process.env.CI,
```

So in CI a leftover `test.only` fails the E2E run instead of silently skipping the
other tests.

## Secrets and `GITHUB_TOKEN`
The workflow uses **no repository secrets**: there is no `secrets.*` expression in
`ci.yml`, and nothing it runs needs a third-party credential.

GitHub still creates an automatic `GITHUB_TOKEN` for each run. The workflow does not pass it
anywhere by hand. `actions/checkout` uses it by default to fetch the code, and
the `permissions` block below limits what it can do.

## Permissions

```yaml
permissions:
  contents: read
```

This sets the `GITHUB_TOKEN` scope for every job. Any permission not listed is `none`.
The workflow only needs to read the repository: it does not comment on PRs, push commits,
create releases or write checks through the API. The check status on the PR is reported by
GitHub itself and needs no token permission. Artifact upload uses the run's own artifact
service, not a `contents` permission.

## `npm ci`
`npm ci` is used instead of `npm install` because it:

- installs exactly what `package-lock.json` says and fails if `package.json` and the lock file disagree;
- deletes any existing `node_modules` first, so the install is clean;
- never rewrites `package-lock.json`.

Because the root `package.json` declares the workspaces `server` and `web`, one `npm ci` at the
root installs dependencies for both, including native modules such as `better-sqlite3`.

In `checks` the install step has `id: install` so that later steps can depend on it
(see [Exit codes](#exit-codes-and-step-outcomes)).

## Caching

```yaml
        with:
          node-version: 20
          cache: npm
```

`cache: npm` makes `actions/setup-node` save and restore npm's download cache
(`~/.npm`). The cache key includes a hash of `package-lock.json`, so it is reused until the
lock file changes. It caches downloaded packages, **not** `node_modules`: `npm ci` still
installs from scratch, just without downloading packages again.

The Playwright browser is **not** cached. `e2e` downloads Chromium on every run.

## Concurrency

```yaml
concurrency:
  group: ci-pr-${{ github.event.pull_request.number }}
  cancel-in-progress: true
```

Every run for the same PR joins the group `ci-pr-<number>`. When a new commit is pushed
while a run is still in progress, GitHub cancels the older run and keeps the newest.
This saves runner minutes and keeps old results from replacing newer ones on the PR. Different
PRs use different groups, so they never cancel each other.

## Job dependencies with `needs`

```yaml
  e2e:
    name: e2e
    needs: checks
```

`e2e` starts only after `checks` **succeeds**. If `checks` fails or is cancelled, `e2e` is
skipped. This is the slowest and most expensive job (browser download, three local
servers), so it does not run when cheaper checks have already found a problem.

## Static analysis
The repository has no linter configured (no ESLint or Prettier in any `package.json`).
Static analysis in CI is the TypeScript compiler in strict mode:

```yaml
      - name: Typecheck backend
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npx --no -- tsc -p server/tsconfig.json

      - name: Build frontend
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run build -w web
```

| Step | Command | What it checks |
|---|---|---|
| Typecheck backend | `tsc -p server/tsconfig.json` | `server/src` with `strict: true`, `noEmit: true`. Type errors only, no files are written |
| Build frontend | `npm run build -w web` → `tsc && vite build` | Typechecks `web/src` (strict, `noEmit`), then produces the Vite production bundle |

`npx --no` makes `npx` fail instead of downloading a `tsc` package from the registry if
TypeScript is somehow missing from the install.

## Tests

```yaml
      - name: Server tests
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run test:server

      - name: Web tests
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
        run: npm run test:web
```

| Suite | Script | Tooling |
|---|---|---|
| Server | `npm test -w server` → `vitest run` | Vitest + supertest |
| Web | `npm test -w web` → `vitest run` | Vitest + jsdom + Testing Library |
| E2E | `playwright test -c tests/e2e/playwright.config.ts` | Playwright, Chromium only |

The E2E job first installs the browser and its OS libraries:

```yaml
      - name: Install Chromium and system dependencies
        run: npm run e2e:install -- --with-deps
```

`e2e:install` is `playwright install chromium`, and `--with-deps` also installs the
Linux packages that Chromium needs. Playwright then starts three servers itself, as set in
`tests/e2e/playwright.config.ts`: the API on `:3001`, a legacy pre-tags API on `:3002` and
Vite on `:5173`. Each run uses a database in a fresh temporary directory, with one worker
and `retries: 0`.

## Artifacts

```yaml
      - name: Upload Playwright artifacts
        if: ${{ !cancelled() }}
        uses: actions/upload-artifact@v4
        with:
          name: playwright-pr-${{ github.event.pull_request.number }}-attempt-${{ github.run_attempt }}
          path: |
            playwright-report/
            reports/results/playwright.json
            test-results/
          if-no-files-found: ignore
          retention-days: 14
```

| Path | Produced by | Contents |
|---|---|---|
| `playwright-report/` | HTML reporter | Browsable report (`open: "never"`, so it never blocks the run) |
| `reports/results/playwright.json` | JSON reporter | Machine-readable results, read by the `failure-reporter` agent |
| `test-results/` | `outputDir` | Traces and screenshots, **only for failed tests** |

- `if: ${{ !cancelled() }}` uploads even when the E2E tests fail, which is when the report is most useful.
- Including `run_attempt` in the name gives each re-run its own artifact, so re-runs do not overwrite each other.
- `if-no-files-found: ignore` keeps the step green when a path is missing, for example
  `test-results/` after an all-green run. This also means a **successful upload step does not
  prove that any file was uploaded**. Check the artifact list of the run.
- Artifacts are deleted after 14 days.

All three paths are gitignored, so these reports never end up in commits.

## Exit codes and step outcomes
Every `run:` step passes or fails on the exit code of its command: `0` passes the step,
anything else fails it. `tsc`, `vite build`, `vitest run` and `playwright test` all exit
non-zero when they find an error or a failing test.

By default, once a step fails, every later step in the job is skipped. The `checks` job
changes that on purpose:

```yaml
        if: ${{ !cancelled() && steps.install.outcome == 'success' }}
```

| Situation | Effect |
|---|---|
| `npm ci` fails | All four checks are skipped: running them without dependencies would only add noise |
| Typecheck fails | Build, server tests and web tests **still run**, so one run reports every failure |
| Run is cancelled | Remaining steps are skipped |
| Any step failed | The job is still marked **failed**: `if:` decides whether a step runs, not whether the job passes |

The job's result becomes the PR check: `checks` is red if any of its steps failed, and then
`e2e` is skipped because of `needs`.

## Results

### Local results
**`EVIDENCE PENDING`**: provide the observed output of the commands below. Until then this section
makes no claim about local results.

| Command | Observed result |
|---|---|
| `npx --no -- tsc -p server/tsconfig.json` | _pending_ |
| `npm run build -w web` | _pending_ |
| `npm run test:server` | _pending_ |
| `npm run test:web` | _pending_ |
| `npm run test:e2e` | _pending_ |

### GitHub results
**`EVIDENCE PENDING`**: provide the PR or run link and the observed status of each job.

| Item | Observed |
|---|---|
| Workflow run | _pending_ |
| Job `checks` | _pending_ |
| Job `e2e` | _pending_ |
| Artifact `playwright-pr-<N>-attempt-<K>` present | _pending: not confirmed_ |
| Concurrency cancellation observed | _pending: not confirmed_ |

### Actions v4 runtime warning
**`EVIDENCE PENDING`**: if the run shows a warning about the Node.js runtime used by
`actions/checkout@v4`, `actions/setup-node@v4` or `actions/upload-artifact@v4`, paste
its exact text here. If no warning appears, this subsection is removed.

## Security
- **Least privilege:** `GITHUB_TOKEN` is limited to `contents: read`.
- **No secrets:** the workflow reads no `secrets.*` values, so there is nothing to leak through logs or a malicious PR.
- **`pull_request`, not `pull_request_target`:** PR code runs without access to the base repository's secrets or a write token. For PRs from forks, GitHub always gives a read-only token.
- **Clean install:** `npm ci` installs only what the lock file lists and fails on any mismatch.
- **Bounded runs:** `timeout-minutes` (15 and 20) stops a stuck job from using runner minutes for hours.
- **Third-party actions:** only GitHub's own `actions/*` are used, pinned by **major tag** (`@v4`). A tag can move to new code, so pinning by commit SHA is stronger (see below).
- **Artifacts:** reports can contain screenshots and traces of the app under test. They hold only temporary test data, and they expire after 14 days.

## Limitations
- **No `push` trigger:** direct pushes to `main` and merge commits are not checked. Branch protection with required checks is not part of this module.
- **No linter:** static analysis is only `tsc` in strict mode.
- **Single environment:** Node 20 on Ubuntu, Chromium only. No OS, Node or browser matrix.
- **`e2e` depends on `checks`:** one failing unit test also hides the E2E result for that run.
- **Repeated setup:** `e2e` repeats checkout and `npm ci`, and downloads Chromium each time (no browser cache).
- **Floating versions:** `ubuntu-latest` and `@v4` tags can change without any commit in this repository.
- **Sequential checks:** the four checks in `checks` run one after another, not as parallel jobs.
- **Silent missing artifacts:** `if-no-files-found: ignore` never fails if the reports were not produced.

## Reproducing CI locally
From the repository root, with Node 20:

```bash
# Job: checks
npm ci
npx --no -- tsc -p server/tsconfig.json
npm run build -w web
npm run test:server
npm run test:web

# Job: e2e
npm run e2e:install            # CI adds -- --with-deps (needs sudo on Linux)
CI=true npm run test:e2e       # CI=true enables forbidOnly, as on GitHub
```

Notes:
- `npm ci` deletes and reinstalls `node_modules`.
- Ports `3001`, `3002` and `5173` must be free: Playwright uses `reuseExistingServer: false` and `--strictPort`, so it will not attach to an `npm run dev` already running.
- Reports appear in `playwright-report/`, `reports/results/playwright.json` and `test-results/`, the same paths CI uploads.
- `npm test` runs only server and web tests. It does not include the typecheck, the frontend build or E2E.

To reproduce on GitHub: open a PR, or push a new commit to an open PR, and watch the
**Actions** tab or the PR's **Checks** tab. A re-run from the UI increments
`github.run_attempt` and produces a new artifact name.
