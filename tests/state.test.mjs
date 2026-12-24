// Acceptance checks for scripts/lib/state.mjs and scripts/lib/advance.mjs
// (RU-10 state schema, RU-13 ordered atomic advance, FR-12 local-only files).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { STATE_VERSION, emptyState, loadState, validateState } from '../scripts/lib/state.mjs';
import { advanceRun } from '../scripts/lib/advance.mjs';

const DIGEST_NAME = 'harness-radar-2026-12-16.md';
const STATE_NAME = 'harness-radar-state.json';
const SEEN_NAME = 'seen-items.md';

function storedItem(id, extra = {}) {
  const source = { url: 'https://harness-a.example.com/releases/v2', role: 'primary' };
  return {
    id,
    title: `Seen Feature ${id}`,
    description: 'A compact description.',
    valueRationale: 'Notable mechanism backed by a primary source.',
    aspects: ['capabilities'],
    status: 'shipped',
    change: 'new',
    sources: [source],
    firstSeen: '2026-12-16',
    lastSeen: '2026-12-16',
    eventHistory: [{ date: '2026-12-16', status: 'shipped', change: 'new', sources: [source] }],
    ...extra,
  };
}

function validState(overrides = {}) {
  return {
    version: 1,
    updatedAt: '2026-12-16T00:00:00.000Z',
    lastSuccessfulRun: '2026-12-16',
    runs: [
      {
        date: '2026-12-16',
        window: {
          firstRun: false,
          startDate: '2026-12-09',
          endDate: '2026-12-16',
          capDays: 28,
          capped: false,
          uncoveredInterval: null,
        },
        counts: { checked: 2, skipped: 0, failed: 0, cutByCap: 0, reported: 1 },
      },
    ],
    items: { 'idea-1': storedItem('idea-1') },
    ...overrides,
  };
}

function priorState() {
  return {
    version: 1,
    updatedAt: '2026-12-09T00:00:00.000Z',
    lastSuccessfulRun: '2026-12-09',
    runs: [],
    items: {},
  };
}

function makeDir() {
  return mkdtempSync(path.join(tmpdir(), 'hr-state-'));
}

function writeJson(file, obj) {
  writeFileSync(file, `${JSON.stringify(obj, null, 2)}\n`, 'utf8');
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function hasForbiddenKey(value, pattern, seen = new Set()) {
  if (!value || typeof value !== 'object') return null;
  if (seen.has(value)) return null;
  seen.add(value);
  for (const key of Object.keys(value)) {
    if (pattern.test(key)) return key;
    const nested = hasForbiddenKey(value[key], pattern, seen);
    if (nested) return nested;
  }
  return null;
}

test('state persists last successful run, seen items and compact history', () => {
  const dir = makeDir();
  try {
    const outputDir = path.join(dir, 'out');
    mkdirSync(outputDir);
    const nextState = validState();
    const digestMarkdown = '# Harness Radar — 2026-12-16\n\n## Coverage note\n\nCoverage body.\n';
    const seenItemsMarkdown = '# Seen items\n\n- Seen Feature idea-1\n';

    const result = advanceRun({
      outputDir,
      digestFileName: DIGEST_NAME,
      digestMarkdown,
      nextState,
      seenItemsMarkdown,
      hooks: {},
    });

    assert.equal(result.digestPath, path.join(outputDir, DIGEST_NAME));
    assert.equal(result.statePath, path.join(outputDir, STATE_NAME));
    assert.equal(result.seenItemsPath, path.join(outputDir, SEEN_NAME));
    assert.ok(existsSync(result.digestPath));
    assert.ok(existsSync(result.statePath));
    assert.ok(existsSync(result.seenItemsPath));

    assert.equal(readFileSync(result.digestPath, 'utf8'), digestMarkdown);
    assert.equal(readFileSync(result.seenItemsPath, 'utf8'), seenItemsMarkdown);

    const persisted = readJson(result.statePath);
    assert.equal(persisted.version, 1);
    assert.equal(persisted.lastSuccessfulRun, '2026-12-16');
    assert.ok(Array.isArray(persisted.runs) && persisted.runs.length === 1);
    assert.ok(persisted.items['idea-1'], 'seen item must be persisted');
    assert.equal(persisted.items['idea-1'].title, 'Seen Feature idea-1');
    assert.ok(Array.isArray(persisted.items['idea-1'].eventHistory));
    assert.equal(persisted.items['idea-1'].eventHistory[0].date, '2026-12-16');
    assert.equal(persisted.items['idea-1'].eventHistory[0].status, 'shipped');
    assert.equal(persisted.items['idea-1'].eventHistory[0].change, 'new');
    assert.ok(persisted.items['idea-1'].eventHistory[0].sources.length >= 1);

    const loaded = loadState(result.statePath);
    assert.equal(loaded.lastSuccessfulRun, '2026-12-16');
    assert.equal(loaded.items['idea-1'].title, 'Seen Feature idea-1');
    assert.equal(loaded.items['idea-1'].eventHistory[0].change, 'new');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('state advances only after the digest is written', () => {
  const dir = makeDir();
  try {
    const outputDir = path.join(dir, 'out');
    mkdirSync(outputDir);
    const statePath = path.join(outputDir, STATE_NAME);
    const digestPath = path.join(outputDir, DIGEST_NAME);
    const seenPath = path.join(outputDir, SEEN_NAME);
    writeJson(statePath, priorState());
    writeFileSync(seenPath, '# Seen items\n\n- old item\n', 'utf8');

    const nextState = validState({ lastSuccessfulRun: '2026-12-16' });
    const digestMarkdown = '# Harness Radar — 2026-12-16\n\nFresh digest body.\n';
    const observations = [];

    advanceRun({
      outputDir,
      digestFileName: DIGEST_NAME,
      digestMarkdown,
      nextState,
      seenItemsMarkdown: '# Seen items\n\n- Seen Feature idea-1\n',
      hooks: {
        beforeRename() {
          observations.push({
            digestExists: existsSync(digestPath),
            digestContent: existsSync(digestPath) ? readFileSync(digestPath, 'utf8') : null,
            stateOnDisk: existsSync(statePath) ? readJson(statePath) : null,
            seenOnDisk: existsSync(seenPath) ? readFileSync(seenPath, 'utf8') : null,
          });
        },
      },
    });

    assert.equal(observations.length, 1, 'beforeRename hook should run during advance');
    const observed = observations[0];
    assert.equal(observed.digestExists, true, 'digest must exist before the state is renamed into place');
    assert.equal(observed.digestContent, digestMarkdown);
    assert.equal(
      observed.stateOnDisk.lastSuccessfulRun,
      '2026-12-09',
      'state must not advance before the beforeRename step',
    );
    assert.equal(
      observed.seenOnDisk,
      '# Seen items\n\n- old item\n',
      'seen-items list is rebuilt after the state rename',
    );

    assert.equal(readJson(statePath).lastSuccessfulRun, '2026-12-16');
    assert.match(readFileSync(seenPath, 'utf8'), /Seen Feature idea-1/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('interrupted run before rename leaves prior state and last-run date intact', () => {
  const dir = makeDir();
  try {
    const outputDir = path.join(dir, 'out');
    mkdirSync(outputDir);
    const statePath = path.join(outputDir, STATE_NAME);
    const digestPath = path.join(outputDir, DIGEST_NAME);
    const seenPath = path.join(outputDir, SEEN_NAME);
    writeJson(statePath, priorState());
    writeFileSync(seenPath, '# Seen items\n\n- old item\n', 'utf8');
    const stateBefore = readFileSync(statePath, 'utf8');
    const seenBefore = readFileSync(seenPath, 'utf8');

    assert.throws(() => {
      advanceRun({
        outputDir,
        digestFileName: DIGEST_NAME,
        digestMarkdown: '# Harness Radar — 2026-12-16\n\nNew digest.\n',
        nextState: validState({ lastSuccessfulRun: '2026-12-16' }),
        seenItemsMarkdown: '# Seen items\n\n- new item\n',
        hooks: {
          beforeRename() {
            throw new Error('simulated interruption before rename');
          },
        },
      });
    }, /simulated interruption/);

    assert.equal(readFileSync(statePath, 'utf8'), stateBefore, 'prior state file must be byte-for-byte intact');
    assert.equal(readFileSync(seenPath, 'utf8'), seenBefore, 'prior seen-items list must be intact');
    const after = loadState(statePath);
    assert.equal(after.lastSuccessfulRun, '2026-12-09', 'last-run date must not advance');
    assert.deepEqual(after.items, {}, 'no seen entries may be committed');
    assert.deepEqual(after.runs, [], 'no history events may be committed');
    assert.equal(existsSync(digestPath), true, 'digest was written before the interrupted state advance');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('failed digest write leaves prior state intact', () => {
  const dir = makeDir();
  try {
    const outputDir = path.join(dir, 'out');
    mkdirSync(outputDir);
    const statePath = path.join(outputDir, STATE_NAME);
    const digestPath = path.join(outputDir, DIGEST_NAME);
    const seenPath = path.join(outputDir, SEEN_NAME);
    writeJson(statePath, priorState());
    writeFileSync(seenPath, '# Seen items\n\n- old item\n', 'utf8');
    const stateBefore = readFileSync(statePath, 'utf8');

    // Make the digest path unwritable by creating a directory at the digest filename.
    mkdirSync(digestPath);
    writeFileSync(path.join(digestPath, 'blocker'), 'x', 'utf8');
    let hookCalled = false;

    assert.throws(() => {
      advanceRun({
        outputDir,
        digestFileName: DIGEST_NAME,
        digestMarkdown: '# Harness Radar — 2026-12-16\n\nNew digest.\n',
        nextState: validState({ lastSuccessfulRun: '2026-12-16' }),
        seenItemsMarkdown: '# Seen items\n\n- new item\n',
        hooks: {
          beforeRename() {
            hookCalled = true;
          },
        },
      });
    });

    assert.equal(hookCalled, false, 'state advance must not begin when the digest write fails');
    assert.equal(readFileSync(statePath, 'utf8'), stateBefore, 'prior state must be intact after failed digest write');
    assert.equal(readFileSync(seenPath, 'utf8'), '# Seen items\n\n- old item\n');
    assert.equal(loadState(statePath).lastSuccessfulRun, '2026-12-09');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('corrupt state fails without overwriting prior state', () => {
  const dir = makeDir();
  try {
    const outputDir = path.join(dir, 'out');
    mkdirSync(outputDir);
    const statePath = path.join(outputDir, STATE_NAME);
    const corrupt = '{"version": 1, "lastSuccessfulRun": ';
    writeFileSync(statePath, corrupt, 'utf8');

    assert.throws(() => loadState(statePath), 'corrupt JSON state must fail loudly');
    assert.equal(
      readFileSync(statePath, 'utf8'),
      corrupt,
      'failing on corrupt state must not overwrite the prior file',
    );

    // A missing state is a first run, not an error.
    const missing = loadState(path.join(outputDir, 'no-such-state.json'));
    assert.equal(missing.version, 1);
    assert.equal(missing.lastSuccessfulRun, null);
    assert.deepEqual(missing.runs, []);
    assert.deepEqual(missing.items, {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('no changes run advances last-run date', () => {
  const dir = makeDir();
  try {
    const outputDir = path.join(dir, 'out');
    mkdirSync(outputDir);
    const statePath = path.join(outputDir, STATE_NAME);
    const digestPath = path.join(outputDir, DIGEST_NAME);
    const seenPath = path.join(outputDir, SEEN_NAME);
    writeJson(statePath, validState({ lastSuccessfulRun: '2026-12-16' }));

    const nextState = validState({
      lastSuccessfulRun: '2026-12-23',
      updatedAt: '2026-12-23T00:00:00.000Z',
      runs: [
        ...validState().runs,
        {
          date: '2026-12-23',
          window: {
            firstRun: false,
            startDate: '2026-12-16',
            endDate: '2026-12-23',
            capDays: 28,
            capped: false,
            uncoveredInterval: null,
          },
          counts: { checked: 2, skipped: 0, failed: 0, cutByCap: 0, reported: 0 },
        },
      ],
    });
    const seenItemsMarkdown = '# Seen items\n\n- Seen Feature idea-1 (shipped, new)\n';

    advanceRun({
      outputDir,
      digestFileName: DIGEST_NAME,
      digestMarkdown: '# Harness Radar — 2026-12-23\n\nNo notable change found.\n',
      nextState,
      seenItemsMarkdown,
      hooks: {},
    });

    const persisted = loadState(statePath);
    assert.equal(persisted.lastSuccessfulRun, '2026-12-23', 'no-change run still advances last-run date');
    assert.equal(
      persisted.items['idea-1'].eventHistory.length,
      1,
      'no-change run does not add history events',
    );
    assert.match(readFileSync(digestPath, 'utf8'), /No notable change found\./);
    assert.match(readFileSync(seenPath, 'utf8'), /Seen Feature idea-1/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('state schema is versioned with stable field meanings', () => {
  assert.equal(STATE_VERSION, 1, 'state schema version must be 1');

  const empty = emptyState();
  assert.equal(empty.version, 1);
  assert.equal(empty.lastSuccessfulRun, null);
  assert.ok(Array.isArray(empty.runs));
  assert.equal(typeof empty.items, 'object');
  assert.equal(Array.isArray(empty.items), false);
  assert.equal(validateState(empty).version, 1);

  const valid = validState();
  const validated = validateState(valid);
  assert.equal(validated.version, 1);
  assert.equal(validated.lastSuccessfulRun, '2026-12-16');
  assert.equal(validated.items['idea-1'].firstSeen, '2026-12-16');
  assert.equal(validated.items['idea-1'].lastSeen, '2026-12-16');
  assert.equal(validated.items['idea-1'].eventHistory[0].change, 'new');
  assert.equal(validated.runs[0].date, '2026-12-16');

  const invalidStates = [
    null,
    undefined,
    'state',
    42,
    [],
    { lastSuccessfulRun: null, runs: [], items: {} }, // missing version
    { ...valid, version: 2 }, // unsupported version
    { ...valid, version: '1' },
    { ...valid, runs: 'not-an-array' },
    { ...valid, items: [] },
  ];
  for (const bad of invalidStates) {
    assert.throws(
      () => validateState(bad),
      `invalid state must be rejected: ${JSON.stringify(bad)}`,
    );
  }
});

test('state and output files are local-only with no publish path or private notes field', () => {
  const dir = makeDir();
  try {
    const outputDir = path.join(dir, 'out');
    mkdirSync(outputDir);
    const nextState = validState();

    const result = advanceRun({
      outputDir,
      digestFileName: DIGEST_NAME,
      digestMarkdown: '# Harness Radar — 2026-12-16\n\nLocal Markdown.\n',
      nextState,
      seenItemsMarkdown: '# Seen items\n\n- Seen Feature idea-1\n',
      hooks: {},
    });

    assert.deepEqual(
      Object.keys(result).sort(),
      ['digestPath', 'seenItemsPath', 'statePath'],
      'advanceRun returns only the local output paths',
    );
    for (const returnedPath of Object.values(result)) {
      assert.equal(
        path.dirname(returnedPath),
        outputDir,
        'every output file is written directly in the resolved local output directory',
      );
    }

    assert.deepEqual(
      readdirSync(outputDir).sort(),
      [DIGEST_NAME, STATE_NAME, SEEN_NAME],
      'only the digest, state and seen-items files are written in the output directory',
    );
    assert.deepEqual(
      readdirSync(dir).sort(),
      ['out'],
      'no file is written outside the resolved local output directory',
    );

    const forbidden = /^(publish|publishPath|upload|uploadPath|remote|remoteUrl|notes|privateNotes|comments)$/i;
    assert.equal(
      hasForbiddenKey(nextState, forbidden),
      null,
      'state must have no publish path and no private notes field',
    );
    const persisted = readJson(path.join(outputDir, STATE_NAME));
    assert.equal(
      hasForbiddenKey(persisted, forbidden),
      null,
      'persisted state must have no publish path and no private notes field',
    );
    const stateText = readFileSync(path.join(outputDir, STATE_NAME), 'utf8');
    assert.ok(!/"notes"\s*:/.test(stateText), 'state file must not contain a notes field');
    assert.ok(!/"publish/.test(stateText), 'state file must not contain a publish path');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
