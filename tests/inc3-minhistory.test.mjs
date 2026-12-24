// Acceptance checks for the monotone minimum-history rule of "What's shifting" (INC-3, RU-15).
// Hermetic: Node.js stdlib only, temp dirs under os.tmpdir(), no network or external services.
// Pins FR-11 / R-018 and the §9 No-changes edge / R-029: minimum history is met iff at least
// min_history_runs successful runs are recorded including the current run AND the span from the
// earliest recorded successful run date to the current run date is at least min_history_days;
// once met it stays met and later no-change or immediate re-runs use existing history only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { minimumHistoryMet, deriveDirection } from '../scripts/lib/direction.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'scripts', 'harness-radar.mjs');
const FIXTURE_WATCH_LIST = path.join(ROOT, 'tests', 'fixtures', 'watch-list.md');
const FIXTURE_SETTINGS = path.join(ROOT, 'tests', 'fixtures', 'settings.md');

const INSUFFICIENT_HISTORY =
  'Not enough history yet — direction analysis requires at least 3 successful runs spanning at least 14 days.';
const NO_SUPPORTED_THEME = 'No supported trajectory or recurring theme found.';
const CONFIDENCE_LABEL = /\[confidence: (high|medium|low) — (\d+) independent source\(s\)\]/g;
const CONFIDENCE_BULLET = /^- .*\[confidence: (?:high|medium|low) — \d+ independent source\(s\)\]$/gm;

const SETTINGS = Object.freeze({
  recent_lookback_days: 7,
  lookback_cap_days: 28,
  links_per_source: 5,
  examined_items_per_run: 40,
  full_item_cap: 40,
  shortlist_size: 5,
  timezone: 'Asia/Shanghai',
  min_history_runs: 3,
  min_history_days: 14,
  direction_statement_cap: 5,
});

const ALLOW_ROBOTS = { status: 200, body: 'User-agent: *\nAllow: /\n' };
const HARNESS_A_URL = 'https://harness-a.example.com/releases/v2';
const MARKET_URL = 'https://market.example.com/listings/queue';

function makeRun(date) {
  return {
    date,
    window: {
      firstRun: false,
      startDate: date,
      endDate: date,
      capDays: 28,
      capped: false,
      uncoveredInterval: null,
    },
    counts: { checked: 1, skipped: 0, failed: 0, cutByCap: 0, reported: 0 },
  };
}

function makeStoredItem({ id, title, sources, events }) {
  assert.ok(Array.isArray(sources) && sources.length > 0, `fixture item ${id} needs sources`);
  const normalizedSources = sources.map((source) => ({
    url: source.url,
    role: source.role === 'secondary' ? 'secondary' : 'primary',
    flags: Array.isArray(source.flags) ? [...source.flags] : [],
  }));
  const eventHistory = events.map((event) => ({
    date: event.date,
    status: event.status,
    change: event.change,
    sources: event.sources.map((source) => ({
      url: typeof source === 'string' ? source : source.url,
      role: typeof source === 'object' && source && source.role === 'secondary' ? 'secondary' : 'primary',
    })),
  }));
  return {
    id,
    title,
    description: `Paraphrased description of ${title}.`,
    valueRationale: `Why ${title} matters, with the score basis.`,
    aspects: ['capabilities'],
    status: eventHistory[eventHistory.length - 1].status,
    change: eventHistory[eventHistory.length - 1].change,
    sources: normalizedSources,
    firstSeen: eventHistory[0].date,
    lastSeen: eventHistory[eventHistory.length - 1].date,
    eventHistory,
  };
}

function trajectoryItem({
  id,
  title,
  firstDate = '2026-12-01',
  secondDate = '2026-12-08',
}) {
  const url = `https://harness-a.example.com/releases/${id}`;
  return makeStoredItem({
    id,
    title,
    sources: [{ url, role: 'primary' }],
    events: [
      { date: firstDate, status: 'announced', change: 'new', sources: [url] },
      { date: secondDate, status: 'shipped', change: 'follow-up', sources: [url] },
    ],
  });
}

function makeState({ runDates, items = [] }) {
  const itemMap = {};
  for (const item of items) itemMap[item.id] = item;
  const dates = [...runDates];
  return {
    version: 1,
    updatedAt: '2026-12-24T00:00:00.000Z',
    lastSuccessfulRun: dates.length > 0 ? dates[dates.length - 1] : null,
    runs: dates.map(makeRun),
    items: itemMap,
  };
}

function sectionBetween(markdown, startHeading, endHeading) {
  const start = markdown.indexOf(startHeading);
  if (start === -1) return '';
  const end = endHeading ? markdown.indexOf(endHeading, start + startHeading.length) : -1;
  return markdown.slice(start, end === -1 ? markdown.length : end);
}

function confidenceBullets(section) {
  return section.match(CONFIDENCE_BULLET) ?? [];
}

function cliItem({ title, url, status, description }) {
  return {
    kind: 'feature',
    title,
    description,
    valueRationale: `What ${title} is, why it is useful, and the score basis.`,
    scores: { novelty: 2, usefulness: 2, evidence: 2 },
    aspects: ['capabilities'],
    status,
    sources: [{ url, role: 'primary' }],
  };
}

function cliPayload(items, pageDate) {
  return {
    items,
    pages: [
      {
        entry: 'Fixture Harness A',
        url: 'https://harness-a.example.com/releases',
        date: pageDate,
        requiresAuth: false,
        robots: ALLOW_ROBOTS,
        links: [{ url: HARNESS_A_URL, date: pageDate, requiresAuth: false }],
      },
      {
        entry: 'Fixture Marketplace',
        url: 'https://market.example.com/listings',
        date: pageDate,
        requiresAuth: false,
        robots: ALLOW_ROBOTS,
        links: [{ url: MARKET_URL, date: pageDate, requiresAuth: false }],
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

function makeWorkdir() {
  const workDir = mkdtempSync(path.join(tmpdir(), 'hr-inc3-'));
  const outDir = path.join(workDir, 'out');
  mkdirSync(outDir, { recursive: true });
  return { workDir, outDir };
}

function runFinalize({ workDir, outDir, date, items, name }) {
  const candidates = path.join(workDir, `${name}.json`);
  writeFileSync(candidates, `${JSON.stringify(cliPayload(items, date), null, 2)}\n`, 'utf8');
  const result = spawnSync(
    process.execPath,
    [
      CLI,
      'finalize',
      '--candidates',
      candidates,
      '--date',
      date,
      '--watch-list',
      FIXTURE_WATCH_LIST,
      '--settings',
      FIXTURE_SETTINGS,
      '--output-dir',
      outDir,
    ],
    {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, HARNESS_RADAR_DIR: outDir },
      timeout: 30000,
    },
  );
  assert.equal(
    result.status,
    0,
    `${name}: finalize must succeed, got status=${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  return result;
}

function readDigest(outDir, date) {
  return readFileSync(path.join(outDir, `harness-radar-${date}.md`), 'utf8');
}

function readState(outDir) {
  return JSON.parse(readFileSync(path.join(outDir, 'harness-radar-state.json'), 'utf8'));
}

test('minimum history met at three runs spanning at least fourteen days (earliest run anchor)', () => {
  const settings = { ...SETTINGS };

  const runs = [{ date: '2026-12-01' }, { date: '2026-12-08' }, { date: '2026-12-15' }];
  const met = minimumHistoryMet({ runs, today: '2026-12-15', settings });
  assert.equal(met.met, true, 'three runs spanning 14 days from the earliest run meet the minimum');
  assert.equal(met.runCount, 3);
  assert.equal(met.spanDays, 14);

  // The anchor is the earliest recorded run, even when the three most recent runs span only 2 days.
  const anchoredRuns = [
    { date: '2026-11-01' },
    { date: '2026-12-11' },
    { date: '2026-12-12' },
    { date: '2026-12-13' },
  ];
  const anchored = minimumHistoryMet({ runs: anchoredRuns, today: '2026-12-13', settings });
  assert.equal(
    anchored.met,
    true,
    'earliest recorded run 2026-11-01 anchors the span although the three most recent runs span only 2 days',
  );
  assert.equal(anchored.runCount, 4);
  assert.equal(
    anchored.spanDays,
    42,
    'spanDays is measured from the earliest recorded run 2026-11-01 to 2026-12-13',
  );

  // deriveDirection sees the earliest-run anchor and emits supported statements from history.
  const item = trajectoryItem({ id: 'anchor-idea', title: 'Durable task queue' });
  const state = makeState({
    runDates: anchoredRuns.map((run) => run.date),
    items: [item],
  });
  const dir = deriveDirection({ items: [], state, today: '2026-12-13', settings });
  assert.equal(dir.available, true, 'direction is available from the earliest-run anchor');
  assert.ok(dir.statements.length >= 1, 'existing history supports at least one statement');
});

test('minimum history stays met on a later no-change run after it was met', () => {
  const settings = { ...SETTINGS };

  const metBefore = minimumHistoryMet({
    runs: [{ date: '2026-12-01' }, { date: '2026-12-08' }, { date: '2026-12-15' }],
    today: '2026-12-15',
    settings,
  });
  assert.equal(metBefore.met, true, 'minimum history is met on 2026-12-15');

  // A later no-change run on 2026-12-16 is the fourth successful run, spanning 15 days from 2026-12-01.
  const runsAfter = [
    { date: '2026-12-01' },
    { date: '2026-12-08' },
    { date: '2026-12-15' },
    { date: '2026-12-16' },
  ];
  const metAfter = minimumHistoryMet({ runs: runsAfter, today: '2026-12-16', settings });
  assert.equal(metAfter.met, true, 'a later no-change run keeps minimum history met');
  assert.equal(metAfter.runCount, 4);
  assert.equal(metAfter.spanDays, 15, 'spanDays is 15 days from the earliest recorded run 2026-12-01');

  // deriveDirection uses existing history only on the no-change run (0 current items).
  const item = trajectoryItem({ id: 'no-change-idea', title: 'Durable task queue' });
  const state = makeState({
    runDates: runsAfter.map((run) => run.date),
    items: [item],
  });
  const dir = deriveDirection({ items: [], state, today: '2026-12-16', settings });
  assert.equal(dir.available, true, 'direction stays available on a no-change run after minimum history was met');
  assert.ok(dir.statements.length >= 1, 'direction statements are derived from existing history');
  assert.ok(
    !dir.notes.some((note) => /not enough history/i.test(note)),
    'the no-change run must not revert to the insufficient-history note',
  );
  for (const statement of dir.statements) {
    assert.ok(
      statement.kind === 'trajectory' || statement.kind === 'theme',
      `statement kind must be trajectory or theme, got ${String(statement.kind)}`,
    );
    assert.ok(statement.itemIds.length > 0, 'statement links tracked items');
    assert.ok(statement.sourceUrls.length > 0, 'statement links supporting sources');
  }
});

test('minimum history stays met on an immediate re-run after it was met', () => {
  const settings = { ...SETTINGS };

  const metBefore = minimumHistoryMet({
    runs: [{ date: '2026-12-01' }, { date: '2026-12-08' }, { date: '2026-12-15' }],
    today: '2026-12-15',
    settings,
  });
  assert.equal(metBefore.met, true, 'minimum history is met on 2026-12-15');

  // An immediate same-day re-run records a duplicate run date.
  const immediate = minimumHistoryMet({
    runs: [
      { date: '2026-12-01' },
      { date: '2026-12-08' },
      { date: '2026-12-15' },
      { date: '2026-12-15' },
    ],
    today: '2026-12-15',
    settings,
  });
  assert.equal(immediate.met, true, 'an immediate same-day re-run keeps minimum history met');
  assert.equal(immediate.runCount, 4);
  assert.equal(immediate.spanDays, 14, 'spanDays is still anchored on the earliest recorded run');

  const item = trajectoryItem({
    id: 'immediate-rerun-idea',
    title: 'Durable task queue',
    firstDate: '2026-12-01',
    secondDate: '2026-12-08',
  });
  const eventHistoryBefore = JSON.stringify(item.eventHistory);
  const stateBefore = makeState({
    runDates: ['2026-12-01', '2026-12-08', '2026-12-15'],
    items: [item],
  });
  const stateImmediate = makeState({
    runDates: ['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-15'],
    items: [item],
  });

  const dirBefore = deriveDirection({
    items: [],
    state: stateBefore,
    today: '2026-12-15',
    settings,
  });
  const dirImmediate = deriveDirection({
    items: [],
    state: stateImmediate,
    today: '2026-12-15',
    settings,
  });
  assert.equal(dirBefore.available, true, 'direction was available before the immediate re-run');
  assert.equal(
    dirImmediate.available,
    true,
    'direction stays available from existing history on an immediate re-run',
  );
  assert.ok(dirImmediate.statements.length >= 1, 'existing history still yields statements');
  assert.deepEqual(
    dirImmediate.statements,
    dirBefore.statements,
    'the immediate re-run adds no spurious new direction claim',
  );
  assert.equal(
    JSON.stringify(stateImmediate.items['immediate-rerun-idea'].eventHistory),
    eventHistoryBefore,
    'the immediate re-run adds no spurious event history',
  );
});

test('not met with fewer than three runs', () => {
  const settings = { ...SETTINGS };

  const twoLong = minimumHistoryMet({
    runs: [{ date: '2026-11-01' }, { date: '2026-12-15' }],
    today: '2026-12-15',
    settings,
  });
  assert.equal(twoLong.met, false, 'two runs spanning 44 days still do not meet the minimum');
  assert.equal(twoLong.runCount, 2);
  assert.equal(twoLong.spanDays, 44);

  const oneLong = minimumHistoryMet({
    runs: [{ date: '2026-11-01' }],
    today: '2026-12-15',
    settings,
  });
  assert.equal(oneLong.met, false, 'one run never meets the minimum');
  assert.equal(oneLong.runCount, 1);
  assert.equal(oneLong.spanDays, 44);

  const zero = minimumHistoryMet({ runs: [], today: '2026-12-15', settings });
  assert.equal(zero.met, false, 'zero runs never meet the minimum');
  assert.equal(zero.runCount, 0);
  assert.equal(zero.spanDays, 0);

  // Below minimum runs: no directional claim is produced and insufficient history is stated.
  const item = trajectoryItem({ id: 'few-runs-idea', title: 'Durable task queue' });
  const state = makeState({
    runDates: ['2026-11-01', '2026-12-15'],
    items: [item],
  });
  const dir = deriveDirection({
    items: [],
    state,
    today: '2026-12-15',
    settings,
  });
  assert.equal(dir.available, false, 'direction is unavailable with fewer than three runs');
  assert.equal(dir.statements.length, 0, 'no directional claim appears with fewer than three runs');
  assert.ok(
    dir.notes.some((note) => /not enough history/i.test(note)),
    'insufficient history is stated with fewer than three runs',
  );
});

test('not met when the span from the earliest run is under fourteen days', () => {
  const settings = { ...SETTINGS };

  const thirteen = minimumHistoryMet({
    runs: [{ date: '2026-12-02' }, { date: '2026-12-08' }, { date: '2026-12-15' }],
    today: '2026-12-15',
    settings,
  });
  assert.equal(thirteen.met, false, 'span 13 days from earliest run 2026-12-02 is under the minimum');
  assert.equal(thirteen.runCount, 3);
  assert.equal(thirteen.spanDays, 13);

  const twelve = minimumHistoryMet({
    runs: [{ date: '2026-12-01' }, { date: '2026-12-08' }, { date: '2026-12-13' }],
    today: '2026-12-13',
    settings,
  });
  assert.equal(twelve.met, false, 'span 12 days from earliest run 2026-12-01 is under the minimum');
  assert.equal(twelve.runCount, 3);
  assert.equal(twelve.spanDays, 12);

  const item = trajectoryItem({ id: 'short-span-idea', title: 'Durable task queue' });
  const state = makeState({
    runDates: ['2026-12-02', '2026-12-08', '2026-12-15'],
    items: [item],
  });
  const dir = deriveDirection({
    items: [],
    state,
    today: '2026-12-15',
    settings,
  });
  assert.equal(dir.available, false, 'direction is unavailable under 14 days from the earliest run');
  assert.equal(dir.statements.length, 0, 'no directional claim appears under 14 days');
  assert.ok(
    dir.notes.some((note) => /not enough history/i.test(note)),
    'insufficient history is stated under 14 days',
  );
});

test('thresholds come from settings', () => {
  const settings = { ...SETTINGS };

  // Configured lower thresholds: two runs spanning 7 days meet.
  const twoSeven = minimumHistoryMet({
    runs: [{ date: '2026-12-08' }, { date: '2026-12-15' }],
    today: '2026-12-15',
    settings: { ...settings, min_history_runs: 2, min_history_days: 7 },
  });
  assert.equal(twoSeven.met, true, 'configured min_history_runs=2 and min_history_days=7 are honoured');
  assert.equal(twoSeven.runCount, 2);
  assert.equal(twoSeven.spanDays, 7);

  // Configured day threshold is applied to the earliest-run anchor span.
  const anchoredRuns = [
    { date: '2026-11-01' },
    { date: '2026-12-11' },
    { date: '2026-12-12' },
    { date: '2026-12-13' },
  ];
  const anchorForty = minimumHistoryMet({
    runs: anchoredRuns,
    today: '2026-12-13',
    settings: { ...settings, min_history_runs: 3, min_history_days: 40 },
  });
  assert.equal(
    anchorForty.met,
    true,
    'configured min_history_days=40 is measured from the earliest recorded run (span 42)',
  );
  assert.equal(anchorForty.spanDays, 42);

  const anchorFortyThree = minimumHistoryMet({
    runs: anchoredRuns,
    today: '2026-12-13',
    settings: { ...settings, min_history_runs: 3, min_history_days: 43 },
  });
  assert.equal(
    anchorFortyThree.met,
    false,
    'a configured day minimum above the earliest-run anchor span does not meet',
  );

  const threeFourteen = [
    { date: '2026-12-01' },
    { date: '2026-12-08' },
    { date: '2026-12-15' },
  ];

  const higherRuns = minimumHistoryMet({
    runs: threeFourteen,
    today: '2026-12-15',
    settings: { ...settings, min_history_runs: 4 },
  });
  assert.equal(
    higherRuns.met,
    false,
    'a higher configured min_history_runs is honoured even with a 14-day span',
  );
  assert.equal(higherRuns.spanDays, 14);

  const higherDays = minimumHistoryMet({
    runs: threeFourteen,
    today: '2026-12-15',
    settings: { ...settings, min_history_days: 15 },
  });
  assert.equal(higherDays.met, false, 'a higher configured min_history_days is honoured');
  assert.equal(higherDays.spanDays, 14);

  // Settings thresholds drive deriveDirection as well.
  const item = trajectoryItem({ id: 'settings-idea', title: 'Durable task queue' });
  const state = makeState({
    runDates: ['2026-12-08', '2026-12-15'],
    items: [item],
  });
  const dir = deriveDirection({
    items: [],
    state,
    today: '2026-12-15',
    settings: { ...settings, min_history_runs: 2, min_history_days: 7 },
  });
  assert.equal(dir.available, true, 'deriveDirection honours configured minimum-history thresholds');
  assert.ok(dir.statements.length >= 1, 'configured thresholds allow supported statements');
});

test('end-to-end digest keeps What’s shifting on a no-change run after minimum history is met', () => {
  const { workDir, outDir } = makeWorkdir();
  try {
    const ideaX = (status) =>
      cliItem({
        title: 'Durable task queue',
        url: HARNESS_A_URL,
        status,
        description: 'Harnesses can persist queued tasks across restarts.',
      });
    const ideaY = (status) =>
      cliItem({
        title: 'Durable task queue',
        url: MARKET_URL,
        status,
        description: 'Marketplace harness supports persistent queued tasks.',
      });

    runFinalize({
      workDir,
      outDir,
      date: '2026-12-01',
      items: [ideaX('announced')],
      name: 'inc3-run1',
    });
    runFinalize({
      workDir,
      outDir,
      date: '2026-12-08',
      items: [ideaX('announced'), ideaY('announced')],
      name: 'inc3-run2',
    });
    runFinalize({
      workDir,
      outDir,
      date: '2026-12-15',
      items: [ideaX('shipped'), ideaY('shipped')],
      name: 'inc3-run3',
    });

    // Run 3 meets the three-run/14-day minimum and emits direction statements.
    const run3Digest = readDigest(outDir, '2026-12-15');
    const run3Section = sectionBetween(run3Digest, '## What’s shifting', '## Coverage note');
    assert.ok(!run3Section.includes(INSUFFICIENT_HISTORY), 'minimum history is met by run 3');
    const run3Statements = confidenceBullets(run3Section);
    assert.ok(run3Statements.length >= 1, 'run 3 emits evidence-linked direction statements');

    const stateBeforeNoChange = readState(outDir);
    assert.equal(stateBeforeNoChange.runs.length, 3, 'three successful runs are recorded after run 3');

    // Run 4 (2026-12-16) finds nothing new: a successful no-change run.
    runFinalize({
      workDir,
      outDir,
      date: '2026-12-16',
      items: [],
      name: 'inc3-run4-nochange',
    });

    const digest = readDigest(outDir, '2026-12-16');
    assert.ok(digest.includes('# Harness Radar — 2026-12-16'), 'a dated digest is produced for the no-change run');
    assert.ok(digest.includes('## What’s shifting'), 'the no-change digest still has the What’s shifting section');

    const fullListSection = sectionBetween(digest, '## Full item list', '## What’s shifting');
    assert.ok(
      fullListSection.includes('No notable change found.'),
      'the no-change run digest states No notable change found.',
    );

    const section = sectionBetween(digest, '## What’s shifting', '## Coverage note');
    assert.ok(section.trim().length > 0, 'the What’s shifting section has content');
    assert.ok(
      !section.includes(INSUFFICIENT_HISTORY),
      'the no-change run after minimum history was met must not revert to the insufficient-history sentence',
    );
    assert.ok(
      !section.includes(NO_SUPPORTED_THEME),
      'existing history supports statements, so the no-supported-theme sentence is not used',
    );

    const statements = confidenceBullets(section);
    assert.ok(
      statements.length >= 1,
      'the no-change digest emits direction statements from existing history',
    );
    assert.ok(statements.length <= 5, 'the direction section stays within the statement cap');
    const labels = section.match(CONFIDENCE_LABEL) ?? [];
    assert.equal(labels.length, statements.length, 'each direction statement carries its confidence label');
    for (const statement of statements) {
      assert.ok(
        run3Statements.includes(statement),
        `the no-change run statement must come from existing history: ${statement}`,
      );
    }
    assert.ok(section.includes('Tracked items:'), 'statements link the tracked items that support them');
    assert.ok(
      section.includes('https://harness-a.example.com/releases/v2') ||
        section.includes('https://market.example.com/listings/queue'),
      'statements link the supporting public sources',
    );

    const state = readState(outDir);
    assert.equal(state.runs.length, 4, 'the no-change run is the fourth successful run');
    assert.equal(state.lastSuccessfulRun, '2026-12-16', 'the no-change run advances the last-run date');
    assert.deepEqual(
      state.runs.map((run) => run.date),
      ['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-16'],
      'all four successful run dates are recorded',
    );
    assert.deepEqual(
      state.items,
      stateBeforeNoChange.items,
      'the no-change run adds no new items or history events',
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});
