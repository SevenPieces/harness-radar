// Acceptance checks for scripts/harness-radar.mjs (plan / finalize CLI, RU-3, RU-4).
//
// Candidate input JSON shape used by these fixtures:
//   { items: [ {kind, title, description, valueRationale, scores:{novelty,usefulness,evidence},
//               aspects, status, sources:[{url, role}]} ],
//     pages: [ {entry, url, date, requiresAuth, links:[{url, date, requiresAuth}], robots} ],
//     sourceStatuses: [ {entry, url, status: 'checked'|'skipped'|'failed'|'restricted'|'auth-required', robots} ] }
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'scripts', 'harness-radar.mjs');
const FIXTURE_WATCH_LIST = path.join(ROOT, 'tests', 'fixtures', 'watch-list.md');
const FIXTURE_SETTINGS = path.join(ROOT, 'tests', 'fixtures', 'settings.md');

const INSUFFICIENT_HISTORY =
  'Not enough history yet — direction analysis requires at least 3 successful runs spanning at least 14 days.';
const ALLOW_ROBOTS = { status: 200, body: 'User-agent: *\nAllow: /\n' };

function toUtcMs(dateStr) {
  const [year, month, day] = dateStr.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

function diffDays(fromDate, toDate) {
  return Math.round((toUtcMs(toDate) - toUtcMs(fromDate)) / 86400000);
}

function basicItem() {
  return {
    kind: 'feature',
    title: 'Persistent task queue for agent runs',
    description: 'Lets a harness persist queued tasks across restarts.',
    valueRationale:
      'Novel durable orchestration mechanism; useful for long unattended runs; supported by a primary release note.',
    scores: { novelty: 2, usefulness: 2, evidence: 2 },
    aspects: ['capabilities'],
    status: 'shipped',
    sources: [{ url: 'https://harness-a.example.com/releases/v2', role: 'primary' }],
  };
}

function candidatePayload({ items, pageDate = '2026-12-20' }) {
  return {
    items,
    pages: [
      {
        entry: 'Fixture Harness A',
        url: 'https://harness-a.example.com/releases',
        date: pageDate,
        requiresAuth: false,
        robots: ALLOW_ROBOTS,
        links: [
          {
            url: 'https://harness-a.example.com/releases/v2',
            date: pageDate,
            requiresAuth: false,
          },
        ],
      },
      {
        entry: 'Fixture Marketplace',
        url: 'https://market.example.com/listings',
        date: pageDate,
        requiresAuth: false,
        robots: ALLOW_ROBOTS,
        links: [],
      },
    ],
    sourceStatuses: [
      {
        entry: 'Fixture Harness A',
        url: 'https://harness-a.example.com/releases',
        status: 'checked',
        robots: ALLOW_ROBOTS,
      },
      {
        entry: 'Fixture Marketplace',
        url: 'https://market.example.com/listings',
        status: 'checked',
        robots: ALLOW_ROBOTS,
      },
    ],
  };
}

function runCli(args, env, cwd = ROOT) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: 30000,
  });
}

function outputOf(result) {
  return `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
}

function assertSuccess(result, label) {
  assert.equal(
    result.status,
    0,
    `${label}: expected exit 0, got status=${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
}

function makeWorkdir() {
  const workDir = mkdtempSync(path.join(tmpdir(), 'hr-cli-'));
  const outDir = path.join(workDir, 'out');
  mkdirSync(outDir);
  return { workDir, outDir };
}

function writeCandidates(workDir, payload, name = 'candidates.json') {
  const file = path.join(workDir, name);
  writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return file;
}

function finalizeArgs({ candidates, date, outDir }) {
  const args = [
    'finalize',
    '--date',
    date,
    '--watch-list',
    FIXTURE_WATCH_LIST,
    '--settings',
    FIXTURE_SETTINGS,
    '--output-dir',
    outDir,
  ];
  if (candidates !== undefined) args.push('--candidates', candidates);
  return args;
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function stateItemList(state) {
  return Object.values(state.items ?? {});
}

function digestPath(outDir, date) {
  return path.join(outDir, `harness-radar-${date}.md`);
}

test('plan prints coverage window and applied caps as JSON and writes nothing', () => {
  const { workDir, outDir } = makeWorkdir();
  try {
    const result = runCli(['plan'], { HARNESS_RADAR_DIR: outDir });
    assertSuccess(result, 'plan');
    const json = JSON.parse(result.stdout.trim());

    assert.match(json.date, /^\d{4}-\d{2}-\d{2}$/, 'plan JSON must carry a YYYY-MM-DD date');
    assert.ok(json.window && typeof json.window === 'object', 'plan JSON must carry a window object');
    assert.equal(json.window.endDate, json.date, 'window end date is the run date');
    assert.equal(json.window.firstRun, true, 'with no state, plan reports a first run');
    assert.equal(json.window.capped, false);
    assert.equal(json.window.capDays, 28);
    assert.equal(
      diffDays(json.window.startDate, json.window.endDate),
      7,
      'first-run plan window uses the 7-day recent lookback',
    );

    assert.deepEqual(
      {
        linksPerSource: json.caps.linksPerSource,
        examinedItemsPerRun: json.caps.examinedItemsPerRun,
        fullItemCap: json.caps.fullItemCap,
        shortlistSize: json.caps.shortlistSize,
        directionStatementCap: json.caps.directionStatementCap,
      },
      {
        linksPerSource: 8,
        examinedItemsPerRun: 160,
        fullItemCap: 60,
        shortlistSize: 5,
        directionStatementCap: 5,
      },
      'plan JSON applied caps must come from the configured settings defaults',
    );
    assert.equal(json.settings.timezone, 'Asia/Shanghai');
    assert.equal(json.settings.links_per_source, 8);
    assert.equal(json.settings.min_history_runs, 3);
    assert.equal(json.settings.min_history_days, 14);

    assert.deepEqual(
      readdirSync(outDir),
      [],
      'plan is read-only and must write nothing into the output directory',
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('finalize produces digest before advancing state and updates seen list', () => {
  const { workDir, outDir } = makeWorkdir();
  try {
    const candidates = writeCandidates(workDir, candidatePayload({ items: [basicItem()] }));
    const result = runCli(
      finalizeArgs({ candidates, date: '2026-12-23', outDir }),
      { HARNESS_RADAR_DIR: outDir },
    );
    assertSuccess(result, 'finalize');

    const digestFile = digestPath(outDir, '2026-12-23');
    const stateFile = path.join(outDir, 'harness-radar-state.json');
    const seenFile = path.join(outDir, 'seen-items.md');
    assert.ok(existsSync(digestFile), 'finalize must write the dated digest');
    assert.ok(existsSync(stateFile), 'finalize must write the state');
    assert.ok(existsSync(seenFile), 'finalize must write the seen-items list');

    const digest = readFileSync(digestFile, 'utf8');
    for (const heading of ['## Shortlist', '## Full item list', '## What’s shifting', '## Coverage note']) {
      assert.ok(digest.includes(heading), `digest must contain ${heading}`);
    }
    assert.ok(digest.includes('2026-12-23'), 'digest is dated');
    assert.ok(digest.includes('Persistent task queue for agent runs'), 'item is reported in the digest');
    assert.ok(digest.includes('[new]'), 'first-run item is labelled new');
    assert.ok(
      digest.includes('https://harness-a.example.com/releases/v2'),
      'reported item links its source in the digest',
    );

    const seen = readFileSync(seenFile, 'utf8');
    assert.ok(seen.includes('Persistent task queue for agent runs'), 'seen-items list is updated');
    assert.ok(seen.includes('https://harness-a.example.com/releases/v2'), 'seen-items list includes source links');

    const state = readJson(stateFile);
    assert.equal(state.version, 1);
    assert.equal(state.lastSuccessfulRun, '2026-12-23', 'last successful run advances after digest is written');
    const stored = stateItemList(state);
    assert.equal(stored.length, 1);
    assert.equal(stored[0].title, 'Persistent task queue for agent runs');
    assert.equal(stored[0].change, 'new');
    assert.ok(Array.isArray(state.runs) && state.runs.length >= 1, 'run history is recorded');

    const produced = readdirSync(outDir).sort();
    assert.deepEqual(
      produced,
      ['harness-radar-2026-12-23.md', 'harness-radar-state.json', 'seen-items.md'],
      'finalize leaves exactly the digest, state and seen-items files in the output directory',
    );
    assert.ok(!produced.some((f) => f.endsWith('.html')), 'no HTML deliverable is produced');
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('finalize exits non-zero with diagnostic on invalid input', () => {
  const { workDir, outDir } = makeWorkdir();
  try {
    // Missing --candidates.
    const missingArg = runCli(
      finalizeArgs({ date: '2026-12-23', outDir }),
      { HARNESS_RADAR_DIR: outDir },
    );
    assert.equal(typeof missingArg.status, 'number', 'CLI must exit with a numeric status');
    assert.notEqual(missingArg.status, 0, 'missing --candidates must exit non-zero');
    assert.ok(outputOf(missingArg).trim().length > 0, 'invalid input must print a diagnostic');
    assert.match(outputOf(missingArg), /candidate/i, 'diagnostic should mention the missing candidates input');

    // Nonexistent candidates file.
    const missingFile = runCli(
      finalizeArgs({
        candidates: path.join(workDir, 'does-not-exist.json'),
        date: '2026-12-23',
        outDir,
      }),
      { HARNESS_RADAR_DIR: outDir },
    );
    assert.equal(typeof missingFile.status, 'number');
    assert.notEqual(missingFile.status, 0, 'nonexistent candidates file must exit non-zero');
    assert.ok(outputOf(missingFile).trim().length > 0, 'missing file must print a diagnostic');
    assert.match(
      outputOf(missingFile),
      /candidate|no such|not found|ENOENT|missing/i,
      'diagnostic should identify the unreadable candidates file',
    );

    // Malformed JSON candidates file.
    const malformedPath = path.join(workDir, 'malformed.json');
    writeFileSync(malformedPath, '{"items": [', 'utf8');
    const malformed = runCli(
      finalizeArgs({ candidates: malformedPath, date: '2026-12-23', outDir }),
      { HARNESS_RADAR_DIR: outDir },
    );
    assert.equal(typeof malformed.status, 'number');
    assert.notEqual(malformed.status, 0, 'malformed candidates JSON must exit non-zero');
    assert.ok(outputOf(malformed).trim().length > 0, 'malformed input must print a diagnostic');
    assert.match(
      outputOf(malformed),
      /json|parse|syntax|invalid/i,
      'diagnostic should identify the malformed JSON input',
    );

    assert.deepEqual(
      readdirSync(outDir),
      [],
      'failed finalize runs must not write a digest, state or seen-items list',
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('end-to-end first run uses 7-day lookback and labels items new', () => {
  const { workDir, outDir } = makeWorkdir();
  try {
    const candidates = writeCandidates(workDir, candidatePayload({ items: [basicItem()] }));
    const result = runCli(
      finalizeArgs({ candidates, date: '2026-12-23', outDir }),
      { HARNESS_RADAR_DIR: outDir },
    );
    assertSuccess(result, 'first run finalize');

    const state = readJson(path.join(outDir, 'harness-radar-state.json'));
    assert.equal(state.lastSuccessfulRun, '2026-12-23');
    assert.ok(Array.isArray(state.runs) && state.runs.length === 1, 'first run records one run');
    const run = state.runs[0];
    assert.equal(run.date, '2026-12-23');
    assert.equal(run.window.firstRun, true);
    assert.equal(run.window.endDate, '2026-12-23');
    assert.equal(run.window.startDate, '2026-12-16', 'first run uses the 7-day recent lookback');
    assert.equal(diffDays(run.window.startDate, run.window.endDate), 7);
    assert.equal(run.window.capped, false);
    assert.equal(run.window.capDays, 28);
    assert.equal(run.window.uncoveredInterval, null);

    const itemList = stateItemList(state);
    assert.equal(itemList.length, 1);
    assert.equal(itemList[0].change, 'new', 'first run labels items new');
    assert.equal(itemList[0].firstSeen, '2026-12-23');

    const digest = readFileSync(digestPath(outDir, '2026-12-23'), 'utf8');
    assert.ok(digest.includes('[new]'), 'digest labels the item new');
    assert.ok(digest.includes('Persistent task queue for agent runs'));
    assert.ok(
      digest.includes(INSUFFICIENT_HISTORY),
      'first-run digest states insufficient history with no directional claims',
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('end-to-end long gap discloses cap and uncovered interval', () => {
  const { workDir, outDir } = makeWorkdir();
  try {
    const run1Candidates = writeCandidates(
      workDir,
      candidatePayload({ items: [basicItem()], pageDate: '2026-10-30' }),
      'candidates-run1.json',
    );
    const run1 = runCli(
      finalizeArgs({ candidates: run1Candidates, date: '2026-11-01', outDir }),
      { HARNESS_RADAR_DIR: outDir },
    );
    assertSuccess(run1, 'run1 finalize');
    assert.equal(
      readJson(path.join(outDir, 'harness-radar-state.json')).lastSuccessfulRun,
      '2026-11-01',
    );

    const run2Candidates = writeCandidates(
      workDir,
      candidatePayload({ items: [], pageDate: '2026-12-20' }),
      'candidates-run2.json',
    );
    const run2 = runCli(
      finalizeArgs({ candidates: run2Candidates, date: '2026-12-23', outDir }),
      { HARNESS_RADAR_DIR: outDir },
    );
    assertSuccess(run2, 'run2 finalize');

    const digestFile = digestPath(outDir, '2026-12-23');
    assert.ok(existsSync(digestFile), 'long-gap run writes its dated digest');
    const digest = readFileSync(digestFile, 'utf8');
    assert.ok(digest.includes('28'), 'digest states the applied 28-day lookback cap');
    assert.ok(digest.includes('2026-11-01'), 'digest states the uncovered interval start (last run date)');
    assert.ok(digest.includes('2026-11-25'), 'digest states the uncovered interval end / window start');
    assert.match(digest, /cap/i, 'digest mentions the applied cap');
    assert.match(digest, /uncovered|gap/i, 'digest discloses the uncovered interval');

    const state = readJson(path.join(outDir, 'harness-radar-state.json'));
    assert.equal(state.lastSuccessfulRun, '2026-12-23');
    assert.ok(Array.isArray(state.runs) && state.runs.length === 2, 'both successful runs are recorded');
    const lastRun = state.runs[state.runs.length - 1];
    assert.equal(lastRun.date, '2026-12-23');
    const window = lastRun.window;
    assert.equal(window.capped, true, 'long gap window is capped');
    assert.equal(window.capDays, 28);
    assert.equal(window.endDate, '2026-12-23');
    assert.equal(window.startDate, '2026-11-25', 'window starts 28 days before the run date');
    assert.equal(diffDays(window.startDate, window.endDate), 28);
    assert.ok(window.uncoveredInterval, 'state window records uncovered interval');
    assert.equal(window.uncoveredInterval.from, '2026-11-01');
    assert.equal(window.uncoveredInterval.to, '2026-11-25');
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('finalize on no new items advances last-run date and states no notable change', () => {
  const { workDir, outDir } = makeWorkdir();
  try {
    const item = basicItem();
    const run1Candidates = writeCandidates(
      workDir,
      candidatePayload({ items: [item], pageDate: '2026-12-15' }),
      'candidates-run1.json',
    );
    const run1 = runCli(
      finalizeArgs({ candidates: run1Candidates, date: '2026-12-16', outDir }),
      { HARNESS_RADAR_DIR: outDir },
    );
    assertSuccess(run1, 'run1 finalize');
    const stateAfterRun1 = readJson(path.join(outDir, 'harness-radar-state.json'));
    assert.equal(stateAfterRun1.lastSuccessfulRun, '2026-12-16');
    assert.equal(stateItemList(stateAfterRun1).length, 1);
    assert.equal(stateItemList(stateAfterRun1)[0].eventHistory.length, 1);

    // Same item unchanged on the next run: nothing new to report.
    const run2Candidates = writeCandidates(
      workDir,
      candidatePayload({ items: [item], pageDate: '2026-12-22' }),
      'candidates-run2.json',
    );
    const run2 = runCli(
      finalizeArgs({ candidates: run2Candidates, date: '2026-12-23', outDir }),
      { HARNESS_RADAR_DIR: outDir },
    );
    assertSuccess(run2, 'run2 finalize');

    const digestFile = digestPath(outDir, '2026-12-23');
    assert.ok(existsSync(digestFile), 'no-change run still produces a digest');
    const digest = readFileSync(digestFile, 'utf8');
    assert.ok(
      digest.includes('No notable change found.'),
      'no-change digest must state the exact sentence "No notable change found."',
    );

    const stateAfterRun2 = readJson(path.join(outDir, 'harness-radar-state.json'));
    assert.equal(
      stateAfterRun2.lastSuccessfulRun,
      '2026-12-23',
      'no-new-items run still advances last-run date',
    );
    const items = stateItemList(stateAfterRun2);
    assert.equal(items.length, 1, 'seen item is kept');
    assert.equal(items[0].eventHistory.length, 1, 'unchanged item adds no history event');

    const seen = readFileSync(path.join(outDir, 'seen-items.md'), 'utf8');
    assert.ok(seen.includes('Persistent task queue for agent runs'), 'seen-items lookup keeps the old item');
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});
