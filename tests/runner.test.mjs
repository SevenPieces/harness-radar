// Acceptance checks for the minimal test runner: scripts/run-tests.mjs
// The runner spawns `node --test` over argv paths (or tests/*.test.mjs) and
// forwards the child exit code.  It contains no assertions or test cases.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNNER = path.join(ROOT, 'scripts', 'run-tests.mjs');

function makeSampleTest(source) {
  const dir = mkdtempSync(path.join(tmpdir(), 'hr-runner-'));
  const file = path.join(dir, 'sample.test.mjs');
  writeFileSync(file, source, 'utf8');
  return { dir, file };
}

function runRunner(testFilePath) {
  return spawnSync(process.execPath, [RUNNER, testFilePath], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 30000,
  });
}

test('runner forwards exit 0 for a passing test file', () => {
  const sample = makeSampleTest(
    [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "test('passing sample', () => { assert.equal(1 + 1, 2); });",
      '',
    ].join('\n'),
  );
  try {
    const result = runRunner(sample.file);
    assert.equal(
      result.status,
      0,
      `expected runner to exit 0 for a passing test file; got status=${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
    );
  } finally {
    rmSync(sample.dir, { recursive: true, force: true });
  }
});

test('runner forwards non-zero for a failing test file', () => {
  const sample = makeSampleTest(
    [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      "test('failing sample', () => { assert.equal(1, 2); });",
      '',
    ].join('\n'),
  );
  try {
    const result = runRunner(sample.file);
    assert.equal(typeof result.status, 'number', 'runner should exit with a numeric status');
    assert.notEqual(
      result.status,
      0,
      `expected runner to exit non-zero for a failing test file\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
    );
    const output = `${result.stdout}\n${result.stderr}`;
    assert.match(
      output,
      /failing sample/,
      `expected the failing sample test to have been executed by the runner\noutput:\n${output}`,
    );
  } finally {
    rmSync(sample.dir, { recursive: true, force: true });
  }
});
