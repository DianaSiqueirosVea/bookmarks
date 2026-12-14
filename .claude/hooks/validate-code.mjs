#!/usr/bin/env node
// PostToolUse hook: type-checks the web workspace after Claude edits
// a .ts/.tsx file under web/src.
//
// Exit codes:
//   0 - validation passed, or the file is out of scope
//   1 - infrastructure error (bad input, npm/tsc could not run, timeout)
//   2 - TypeScript errors found (reported to Claude via stderr)

import { spawnSync } from 'node:child_process';
import path from 'node:path';

const TAG = '[validate-code]';
// Must stay below the hook timeout in .claude/settings.json (120 s).
const TSC_TIMEOUT_MS = 90_000;

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => (data += chunk));
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', reject);
  });
}

async function main() {
  let event;
  try {
    event = JSON.parse(await readStdin());
  } catch (err) {
    console.error(`${TAG} Could not parse hook input as JSON: ${err.message}`);
    process.exit(1);
  }

  const filePath = event?.tool_input?.file_path;
  if (typeof filePath !== 'string' || filePath.length === 0) {
    // Nothing to validate (e.g. unexpected tool payload).
    process.exit(0);
  }

  const projectRoot = process.env.CLAUDE_PROJECT_DIR || event.cwd || process.cwd();
  const absolute = path.resolve(projectRoot, filePath);
  // Normalize Windows separators so the scope check works on every OS.
  const relative = path.relative(projectRoot, absolute).split(path.sep).join('/');

  const inScope = relative.startsWith('web/src/') && /\.tsx?$/.test(relative);
  if (!inScope) {
    process.exit(0);
  }

  const result = spawnSync('npm', ['exec', '-w', 'web', '--', 'tsc', '--noEmit'], {
    cwd: projectRoot,
    encoding: 'utf8',
    timeout: TSC_TIMEOUT_MS,
    // npm is npm.cmd on Windows, which requires a shell to be spawned.
    shell: process.platform === 'win32',
  });

  if (result.error) {
    const reason = result.error.code === 'ETIMEDOUT'
      ? `timed out after ${TSC_TIMEOUT_MS / 1000}s`
      : result.error.message;
    console.error(`${TAG} TypeScript validation could not run: ${reason}`);
    process.exit(1);
  }

  if (result.status === null) {
    console.error(`${TAG} TypeScript validation was terminated by signal ${result.signal}`);
    process.exit(1);
  }

  if (result.status === 0) {
    console.log(`${TAG} TypeScript validation passed (${relative})`);
    process.exit(0);
  }

  // tsc prints diagnostics to stdout; forward them to stderr for Claude.
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
  const hasTsErrors = /error TS\d+/.test(output);

  if (!hasTsErrors) {
    console.error(`${TAG} TypeScript validation could not run (exit ${result.status}):\n${output}`);
    process.exit(1);
  }

  console.error(
    `${TAG} TypeScript validation FAILED after editing ${relative}.\n` +
      `Fix the following errors:\n\n${output}`,
  );
  process.exit(2);
}

main().catch((err) => {
  console.error(`${TAG} Unexpected hook error: ${err?.stack ?? err}`);
  process.exit(1);
});
