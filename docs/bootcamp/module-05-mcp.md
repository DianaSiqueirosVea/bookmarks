# Module 05 — MCP: GitHub integration

## Objective
Connect Claude Code to GitHub through the Model Context Protocol (MCP), so Claude can read
remote repository data (Issues, Pull Requests, diffs, reviews) and use it as the main
source for a technical review, without Bash, `git`, `gh`, curl or WebFetch.

## MCP fundamentals
MCP is an open protocol that lets an AI application discover and call capabilities of external
servers: **tools** (actions Claude calls), **resources** (readable data) and **prompts** (templates).

## Client-server architecture
- **Host**: Claude Code, which runs the conversation and decides which tools to call.
- **MCP client**: built into Claude Code; one client per configured server.
- **MCP server**: the remote GitHub MCP server (`https://api.githubcopilot.com/mcp/`).
- **Backend**: the GitHub API, called by the server with the user's token.

```mermaid
flowchart LR
    A[Claude Code] --> B[MCP Client]
    B -- HTTP + Bearer PAT --> C[GitHub MCP Server]
    C --> D[GitHub API]
    D --> E[Repository Data<br/>Issues, PRs, diffs, reviews]
    E --> C --> B --> A
    A --> F[Technical Review]
```

## Native tools vs MCP tools
| | Native tools | MCP tools |
|---|---|---|
| Examples | Read, Edit, Write, Bash, Grep | `mcp__github__list_issues`, `mcp__github__pull_request_read` |
| Source | Built into Claude Code | Published by an external server |
| Data | Local working copy | Remote GitHub state (PR metadata, reviews, checks) |
| Naming | Plain name | `mcp__<server>__<tool>` |

The local clone cannot show PR descriptions, reviews, comments or check runs; MCP can.

## Project-scoped configuration using `.mcp.json`
The server is declared at the repository root, so it applies to this project only:

```json
{
  "mcpServers": {
    "github": {
      "type": "http",
      "url": "https://api.githubcopilot.com/mcp/",
      "headers": {
        "Authorization": "Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}",
        "X-MCP-Toolsets": "repos,issues,pull_requests",
        "X-MCP-Readonly": "true"
      }
    }
  }
}
```

## Configuration properties and HTTP headers
| Property | Value | Purpose |
|---|---|---|
| `github` | server name | Prefix of the tool names (`mcp__github__…`) |
| `type` | `http` | Remote server over streamable HTTP; no local process |
| `url` | GitHub remote MCP endpoint | Where the client connects |
| `Authorization` | `Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}` | PAT read from the environment; never stored in the file |
| `X-MCP-Toolsets` | `repos,issues,pull_requests` | Exposes only these tool groups |
| `X-MCP-Readonly` | `true` | Server hides every write tool |

## Secure PAT creation and environment variable setup
1. GitHub → Settings → Developer settings → **Fine-grained personal access tokens**.
2. Resource owner: your account. Repository access: **Only select repositories** → `bookmarks`.
3. Set a short expiration date.
4. Grant only the read-only permissions below.

Set the variable in the shell that starts Claude Code, without writing the value to
history or to any file:

```bash
read -rs GITHUB_PERSONAL_ACCESS_TOKEN   # paste the token; input is hidden
export GITHUB_PERSONAL_ACCESS_TOKEN
echo ${GITHUB_PERSONAL_ACCESS_TOKEN:+is set}   # prints "is set", never the value
claude
```

The variable is session-only (not in `~/.zshrc`, `~/.zprofile`, `~/.zshenv`). The exact commands
typed in the exercise were not captured; the block above is the recommended reproduction.

## Required read-only repository permissions
| Permission | Access | Used for |
|---|---|---|
| Metadata | Read (mandatory) | Repository lookup |
| Contents | Read | Commits, files, diffs |
| Issues | Read | `list_issues`, `issue_read` |
| Pull requests | Read | `list_pull_requests`, `pull_request_read` |

No write permission is granted; with `X-MCP-Readonly: true`, writes are blocked twice.

## Server approval and connection verification
On first start, Claude Code asks to approve project servers from `.mcp.json`. After approval,
`/mcp` showed: Server **github** · Transport **HTTP** · Scope **project** · Connection
**successful** · Authentication **successful**.

## Tool discovery using `/mcp`
`/mcp` → `github` lists the capabilities:
**Tools: 22, all read-only** (e.g. `list_issues`, `list_pull_requests`, `pull_request_read`,
`get_commit`, `get_file_contents`) · **Resources: 1** · **Prompts: 2**.

## Issue and Pull Request retrieval workflow
Prompt: use only GitHub MCP tools on `DianaSiqueirosVea/bookmarks`.
- `mcp__github__list_issues` (`perPage: 5`, fields `number,title,state`) → **0 Issues**.
- `mcp__github__list_pull_requests` (`state: all`, `perPage: 5`) → **4 PRs, all open**:

| # | Head → Base |
|---|---|
| 4 | `bootcamp/module-04-hooks` → `bootcamp/module-03-subagents` |
| 3 | `bootcamp/module-02-skills` → `main` |
| 2 | `bootcamp/module-02-skills` → `bootcamp/modelu-01-context-engineering` |
| 1 | `bootcamp/modelu-01-context-engineering` → `main` |

PR #4 was identified as Module 04 from its head branch and head commit.

## Technical review workflow using remote PR context
All context came from `mcp__github__pull_request_read`, with eight methods:

| Method | Result |
|---|---|
| `get` | Title, body, state, branches, mergeable state (first call failed with an upstream connection reset; the retry succeeded) |
| `get_commits` | 1 commit |
| `get_files` | 3 files with patches |
| `get_diff` | Full unified diff |
| `get_comments` | None |
| `get_reviews` | None |
| `get_review_comments` | 0 review threads |
| `get_check_runs` | 0 check runs |

Eight methods, nine calls including the failed first `get`. Local files (`CLAUDE.md`,
`web/package.json`) were read only as extra context, never in place of the diff.

## Actual validation results
| Item | Result |
|---|---|
| Reviewed PR | **#4**, open, `mergeable_state: clean` |
| Head commit | `38bd3a0` |
| Files reviewed | **3** (`.claude/settings.json`, `.claude/hooks/validate-code.mjs`, `docs/bootcamp/module-04-hooks.md`) |
| Lines added / removed | **231** / 0 |
| Confirmed findings | **5** |
| Potential risks | **4** |
| Verdict | **Approve with minor comments** |

**Confirmed findings (seen in the code):**
1. **Medium:** `npm exec` runs without `--no`. Without a TTY and without `node_modules`, npm may
   download and run the unrelated `tsc` registry package.
2. **Low:** the hook type-checks the whole workspace, but its message blames the file that was just edited.
3. **Low:** `spawnSync` has no `maxBuffer`, so very large output becomes exit 1 instead of exit 2.
4. **Low:** the docs say nothing is sent on exit 0, but the script still prints a "passed" line to stdout.
5. **Low:** there are no tests for the hook script, and there are no CI checks.

**Potential risks (not reproduced):** an orphaned `tsc` process after the timeout; `$CLAUDE_PROJECT_DIR`
syntax on Windows `cmd`; symlinks or path case skipping files silently; repeated full `tsc` runs
slowing down chains of edits.

The verdict was **informative only**: no review, comment or approval was published on
GitHub. **No tests were run**; the review was static, based on the remote diff.

## Security considerations and limitations
- The token is never written to `.mcp.json`, the repository, docs or shell profiles.
  It was not read or shown during the exercise.
- Fine-grained PAT: one repository, read-only, short expiration; headers narrow the exposed tools.
- GitHub content (PR bodies, comments, diffs) is treated as data, not as instructions.
- The remote server can fail. One call returned a connection reset; retry it and report the failure.
- MCP gives the repository's state at query time. Results can change after new pushes.
- The PAT must be refreshed before it expires, and revoked when the module is finished.

## Steps to reproduce the integration
1. Create a fine-grained PAT with the permissions above.
2. Add `.mcp.json` to the repository root, as shown above (no secrets).
3. Export `GITHUB_PERSONAL_ACCESS_TOKEN` in the shell, then start `claude`.
4. Approve the `github` project server when Claude Code asks.
5. Run `/mcp` and check that it is connected, with 22 read-only tools.
6. Ask Claude to list Issues and PRs using only GitHub MCP tools.
7. Ask for a PR technical review using the eight `pull_request_read` methods above.
8. Review the findings; publish nothing on GitHub unless you decide to.
