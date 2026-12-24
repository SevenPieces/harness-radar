#!/usr/bin/env node
// Minimal test runner: spawns `node --test` over the given test paths (or
// tests/*.test.mjs when no paths are given) and forwards the child exit code.
// It contains no assertions and no test cases.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let targets = process.argv.slice(2);
if (targets.length === 0) {
  const testsDir = path.join(ROOT, 'tests');
  targets = existsSync(testsDir)
    ? readdirSync(testsDir)
        .filter((name) => name.endsWith('.test.mjs'))
        .sort()
        .map((name) => path.join(testsDir, name))
    : [];
}

if (targets.length === 0) {
  console.error('run-tests: no test files found');
  process.exit(1);
}

const result = spawnSync(process.execPath, ['--test', ...targets], {
  cwd: ROOT,
  stdio: 'inherit',
  env: sanitizedEnv(),
});

function sanitizedEnv() {
  const env = { ...process.env };
  // When this runner is itself executed inside a `node --test` worker, the
  // inherited test context would make the child skip running test files.
  for (const key of Object.keys(env)) {
    if (key === 'NODE_TEST_CONTEXT' || key === 'NODE_TEST_WORKER_ID' || key.startsWith('NODE_TEST_')) {
      delete env[key];
    }
  }
  return env;
}

if (result.error) {
  console.error(`run-tests: failed to start node --test: ${result.error.message}`);
  process.exit(1);
}

process.exit(typeof result.status === 'number' ? result.status : 1);
