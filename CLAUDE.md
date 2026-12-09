# Bookmarks app

## Stack
- TypeScript everywhere. npm workspaces: `server`, `web` (root package.json).
- /server: Express 4 + better-sqlite3 + zod; run with tsx.
- /web: React 18 + Vite 5; dev proxy /bookmarks, /health → :3001.
- Tests: Vitest (server: supertest; web: jsdom + Testing Library), Playwright E2E.

## Layout
- /specs feature specs (PM-owned)
- /contracts openapi.yaml + types.ts (architect-owned)
- /tasks task briefs, one per task (format: tasks/TEMPLATE.md)
- /server backend · /web frontend · /tests/e2e E2E specs + fixtures
- /.claude/agents role definitions

## Commands
- npm run dev | npm run test:server | npm run test:web | npm test
- npm run test:e2e (first time: npm run e2e:install)
- npm run build -w web

## Runtime
- Server env: PORT (default 3001), DB_PATH (default data.db; *.db gitignored).
- Schema and migrations are applied in code when the DB opens (server/src/db.ts);
  there are no migration files.

## Rules
1. Run the relevant tests before saying a task is done. Paste the result.
2. Never change files in /contracts unless you are the architect.
3. If a spec or contract is unclear, write the question to tasks/blocked.md and stop.
4. Small commits with clear messages; never commit failing tests.
5. Your role is the task's `Owner:` field; stay within its "Out of scope".
6. Import shared types from contracts/types.ts; never redefine them.

## Read on demand
- API behavior / breaking changes → contracts/openapi.yaml (info.description)
- Acceptance criteria → specs/<feature>.md
- Workflow per role → .claude/agents/<role>.md
- UI decisions → tasks/ui-decisions.md
- E2E setup (ports, temp DB, reports) → tests/e2e/playwright.config.ts
