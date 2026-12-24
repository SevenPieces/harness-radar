// Acceptance checks for scripts/lib/direction.mjs and the CLI/digest direction wiring.
// Hermetic: Node.js stdlib only, temp dirs under os.tmpdir(), no network or external services.
// Pins FR-11 / R-018, R-037, R-038, R-044, RU-7, RU-9 and the "What's shifting" contract grammar.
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
const CONFIDENCE_LABEL_ONE = /\[confidence: (high|medium|low) — (\d+) independent source\(s\)\]/;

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

// Wording the direction section must never use: history-wide first-occurrence claims,
// forecasts, or speculation (R-044, R-018, output-contract "What's shifting grammar").
const FORBIDDEN_LANGUAGE = [
  /\bhistory[- ]wide\b/i,
  /\bfirst ever\b/i,
  /\bfirst in history\b/i,
  /\bfirst occurrence\b/i,
  /\bnever before\b/i,
  /\bunprecedented\b/i,
  /\bwill\b/i,
  /\b(?:is|are|was|were)\s+(?:expected|likely|poised|set)\s+to\b/i,
  /\b(?:predict|predicts|predicted|prediction|predictions)\b/i,
  /\b(?:forecast|forecasts|forecasted|forecasting)\b/i,
  /\b(?:project|projects|projected|projection|projections)\b/i,
  /\b(?:speculate|speculates|speculated|speculation|speculative)\b/i,
  /\b(?:anticipate|anticipates|anticipated|anticipation)\b/i,
  /\bupcoming\b/i,
  /\bsoon\b/i,
  /\bin the future\b/i,
  /\bnext (?:week|month|year|release|version)\b/i,
];

function assertNoForbiddenLanguage(text, label) {
  for (const pattern of FORBIDDEN_LANGUAGE) {
    assert.ok(
      !pattern.test(text),
      `${label}: must not contain history-wide first-occurrence/forecast/speculation wording (${pattern}): ${text}`,
    );
  }
}

function sourceUrl(host, slug) {
  return `https://${host}/${slug}`;
}

function makeStoredItem({
  id,
  title,
  status = 'shipped',
  aspects = ['capabilities'],
  sources,
  events,
  description,
  valueRationale,
}) {
  assert.ok(Array.isArray(sources) && sources.length > 0, `fixture item ${id} needs sources`);
  const normalizedSources = sources.map((source) => {
    if (typeof source === 'string') return { url: source, role: 'primary', flags: [] };
    return {
      url: source.url,
      role: source.role === 'secondary' ? 'secondary' : 'primary',
      flags: Array.isArray(source.flags) ? [...source.flags] : [],
    };
  });
  const historyInput =
    Array.isArray(events) && events.length > 0
      ? events
      : [
          {
            date: '2026-12-01',
            status,
            change: 'new',
            sources: normalizedSources.map((source) => ({
              url: source.url,
              role: source.role,
            })),
          },
        ];
  const eventHistory = historyInput.map((event) => ({
    date: event.date,
    status: event.status,
    change: event.change ?? 'new',
    sources: (Array.isArray(event.sources) ? event.sources : normalizedSources).map((source) => {
      const url = typeof source === 'string' ? source : source.url;
      const role =
        typeof source === 'object' && source && source.role === 'secondary'
          ? 'secondary'
          : 'primary';
      return { url, role };
    }),
  }));
  return {
    id,
    title,
    description: description ?? `Paraphrased description of ${title}.`,
    valueRationale: valueRationale ?? `Why ${title} matters, with the score basis.`,
    aspects: [...aspects],
    status,
    change: eventHistory[eventHistory.length - 1].change,
    sources: normalizedSources,
    firstSeen: eventHistory[0].date,
    lastSeen: eventHistory[eventHistory.length - 1].date,
    eventHistory,
  };
}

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

function trajectoryItem({
  id,
  title,
  host = 'harness-a.example.com',
  slug = 'releases/idea',
  firstDate = '2026-12-01',
  secondDate = '2026-12-08',
  secondHost = host,
  secondSlug = slug,
  secondRole = 'secondary',
}) {
  const firstUrl = sourceUrl(host, slug);
  const secondUrl = sourceUrl(secondHost, secondSlug);
  const sameSource = firstUrl === secondUrl;
  return makeStoredItem({
    id,
    title,
    status: 'shipped',
    sources: sameSource
      ? [{ url: firstUrl, role: 'primary' }]
      : [
          { url: firstUrl, role: 'primary' },
          { url: secondUrl, role: secondRole },
        ],
    events: [
      {
        date: firstDate,
        status: 'announced',
        change: 'new',
        sources: [{ url: firstUrl, role: 'primary' }],
      },
      {
        date: secondDate,
        status: 'shipped',
        change: 'follow-up',
        sources: [{ url: secondUrl, role: sameSource ? 'primary' : 'secondary' }],
      },
    ],
  });
}

function knownSourceUrls(state) {
  const urls = new Set();
  for (const item of Object.values(state.items ?? {})) {
    for (const source of Array.isArray(item.sources) ? item.sources : []) {
      if (source && typeof source.url === 'string') urls.add(source.url);
    }
  }
  return urls;
}

function assertStatementShape(statement, state, label) {
  assert.ok(statement && typeof statement === 'object', `${label}: statement must be an object`);
  assert.ok(
    statement.kind === 'trajectory' || statement.kind === 'theme',
    `${label}: statement kind must be trajectory or theme, got ${String(statement.kind)}`,
  );
  assert.equal(typeof statement.text, 'string', `${label}: statement text must be a string`);
  assert.ok(statement.text.trim().length > 0, `${label}: statement text must be non-empty`);
  assert.ok(
    Array.isArray(statement.itemIds) && statement.itemIds.length > 0,
    `${label}: statement must link the tracked items that support it`,
  );
  assert.ok(
    Array.isArray(statement.sourceUrls) && statement.sourceUrls.length > 0,
    `${label}: statement must link the sources that support it`,
  );
  const trackedIds = new Set(Object.keys(state.items));
  for (const id of statement.itemIds) {
    assert.ok(trackedIds.has(id), `${label}: statement itemId ${id} must be a tracked item`);
  }
  const trackedUrls = knownSourceUrls(state);
  for (const url of statement.sourceUrls) {
    assert.ok(trackedUrls.has(url), `${label}: statement source ${url} must belong to a tracked item`);
    assert.match(url, /^https?:\/\//, `${label}: statement source must be a public http(s) URL`);
  }
  assert.ok(
    ['high', 'medium', 'low'].includes(statement.confidence),
    `${label}: confidence must be high, medium or low, got ${String(statement.confidence)}`,
  );
  assert.ok(
    Number.isInteger(statement.independentSourceCount) && statement.independentSourceCount >= 1,
    `${label}: independentSourceCount must be a positive integer, got ${String(statement.independentSourceCount)}`,
  );
}

function statementsFor(directionResult, id) {
  return (Array.isArray(directionResult.statements) ? directionResult.statements : []).filter(
    (statement) => Array.isArray(statement.itemIds) && statement.itemIds.includes(id),
  );
}

function sectionBetween(markdown, startHeading, endHeading) {
  const start = markdown.indexOf(startHeading);
  if (start === -1) return '';
  const end = endHeading ? markdown.indexOf(endHeading, start + startHeading.length) : -1;
  return markdown.slice(start, end === -1 ? markdown.length : end);
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function assertMarkdownLink(markdown, url, context) {
  const pattern = new RegExp(`\\]\\(\\s*${escapeRegex(url)}\\s*\\)|<${escapeRegex(url)}>`);
  assert.match(markdown, pattern, `${context}: URL must be rendered as a Markdown link: ${url}`);
}

function cliItem({
  title,
  url,
  status,
  description,
  scores = { novelty: 2, usefulness: 2, evidence: 2 },
  aspects = ['capabilities'],
  rationale = '',
}) {
  return {
    kind: 'feature',
    title,
    description,
    valueRationale: rationale || `What ${title} is, why it is useful, and the score basis.`,
    scores,
    aspects,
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
        links: [
          {
            url: HARNESS_A_URL,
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
        links: [
          {
            url: MARKET_URL,
            date: pageDate,
            requiresAuth: false,
          },
        ],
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
  const workDir = mkdtempSync(path.join(tmpdir(), 'hr-direction-'));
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

test('shows no directional claims and states insufficient history below the minimum', () => {
  const settings = { ...SETTINGS };
  const item = trajectoryItem({ id: 'short-history-idea', title: 'Durable task queue' });

  // Two successful runs never meet the minimum, however long the span.
  const twoLong = minimumHistoryMet({
    runs: [{ date: '2026-11-01' }, { date: '2026-12-15' }],
    today: '2026-12-15',
    settings,
  });
  assert.equal(twoLong.met, false, 'two runs must not meet the minimum history');
  assert.equal(twoLong.runCount, 2);

  // Three successful runs spanning only 12 days do not meet the minimum.
  const threeShort = minimumHistoryMet({
    runs: [{ date: '2026-12-01' }, { date: '2026-12-08' }, { date: '2026-12-13' }],
    today: '2026-12-13',
    settings,
  });
  assert.equal(threeShort.met, false, 'three runs spanning fewer than 14 days must not meet the minimum');
  assert.equal(threeShort.runCount, 3);
  assert.equal(threeShort.spanDays, 12);

  const noRuns = minimumHistoryMet({ runs: [], today: '2026-12-15', settings });
  assert.equal(noRuns.met, false, 'no recorded runs must not meet the minimum');
  assert.equal(noRuns.runCount, 0);

  // Below minimum runs: no directional claim is produced.
  const stateTwo = makeState({
    runDates: ['2026-12-01', '2026-12-08'],
    items: [item],
  });
  const dirTwo = deriveDirection({
    items: [],
    state: stateTwo,
    today: '2026-12-08',
    settings,
  });
  assert.equal(dirTwo.available, false, 'direction is unavailable with two runs');
  assert.ok(Array.isArray(dirTwo.statements), 'statements must be an array');
  assert.equal(dirTwo.statements.length, 0, 'no directional claim appears below minimum runs');

  // Three runs but under 14 days of history: still no directional claim.
  const stateShortSpan = makeState({
    runDates: ['2026-12-01', '2026-12-08', '2026-12-13'],
    items: [item],
  });
  const dirShortSpan = deriveDirection({
    items: [],
    state: stateShortSpan,
    today: '2026-12-13',
    settings,
  });
  assert.equal(dirShortSpan.available, false, 'direction is unavailable under 14 days of history');
  assert.equal(dirShortSpan.statements.length, 0, 'no directional claim appears below 14 days');
});

test('meets minimum history at three runs spanning at least fourteen days', () => {
  const settings = { ...SETTINGS };
  const runs = [{ date: '2026-12-01' }, { date: '2026-12-08' }, { date: '2026-12-15' }];
  const met = minimumHistoryMet({ runs, today: '2026-12-15', settings });
  assert.equal(met.met, true, 'three runs spanning 14 days meet the minimum history');
  assert.equal(met.runCount, 3);
  assert.equal(met.spanDays, 14);

  // Exactly 13 days is below the minimum.
  const under = minimumHistoryMet({
    runs: [{ date: '2026-12-02' }, { date: '2026-12-08' }, { date: '2026-12-15' }],
    today: '2026-12-15',
    settings,
  });
  assert.equal(under.met, false, 'three runs spanning 13 days must not meet the minimum');
  assert.equal(under.spanDays, 13);

  // Span is anchored on the earliest recorded run date, not the three most recent.
  const fourRuns = [
    { date: '2026-11-01' },
    { date: '2026-12-01' },
    { date: '2026-12-08' },
    { date: '2026-12-15' },
  ];
  const metFour = minimumHistoryMet({ runs: fourRuns, today: '2026-12-15', settings });
  assert.equal(metFour.met, true, 'four runs with the three most recent spanning 14 days meet the minimum');
  assert.equal(metFour.spanDays, 44, 'span is measured from the earliest recorded run, not the three most recent');

  // The current run is included: today minus the earliest recorded run date.
  const todayEarlier = minimumHistoryMet({ runs, today: '2026-12-14', settings });
  assert.equal(todayEarlier.met, false, 'span is measured to the current run date');

  // The minimum thresholds come from settings.
  const customRuns = [{ date: '2026-12-08' }, { date: '2026-12-15' }];
  const customMet = minimumHistoryMet({
    runs: customRuns,
    today: '2026-12-15',
    settings: { ...settings, min_history_runs: 2, min_history_days: 7 },
  });
  assert.equal(customMet.met, true, 'configured minimum-history thresholds are honoured');
  const stricter = minimumHistoryMet({
    runs: [{ date: '2026-12-01' }, { date: '2026-12-08' }, { date: '2026-12-15' }],
    today: '2026-12-15',
    settings: { ...settings, min_history_runs: 4 },
  });
  assert.equal(stricter.met, false, 'a higher configured run minimum is honoured');

  // deriveDirection reports the section available once minimum history is met.
  const item = trajectoryItem({ id: 'met-history-idea', title: 'Durable task queue' });
  const state = makeState({ runDates: ['2026-12-01', '2026-12-08', '2026-12-15'], items: [item] });
  const result = deriveDirection({ items: [], state, today: '2026-12-15', settings });
  assert.equal(result.available, true, 'direction is available once minimum history is met');
  assert.ok(Array.isArray(result.statements), 'statements must be an array');
});

test('emits at most five evidence-linked statements with item and source links', () => {
  const settings = { ...SETTINGS };
  const items = [];
  for (let i = 1; i <= 7; i += 1) {
    items.push(
      makeStoredItem({
        id: `idea-${i}`,
        title: `Distinct idea number ${i}`,
        aspects: ['capabilities'],
        sources: [{ url: sourceUrl(`harness-${i}.example.com`, `releases/idea-${i}`), role: 'primary' }],
        events: [
          {
            date: '2026-12-01',
            status: 'announced',
            change: 'new',
            sources: [sourceUrl(`harness-${i}.example.com`, `releases/idea-${i}`)],
          },
          {
            date: '2026-12-08',
            status: 'shipped',
            change: 'follow-up',
            sources: [sourceUrl(`harness-${i}.example.com`, `releases/idea-${i}`)],
          },
        ],
      }),
    );
  }
  const state = makeState({ runDates: ['2026-12-01', '2026-12-08', '2026-12-15'], items });
  const result = deriveDirection({ items: [], state, today: '2026-12-15', settings });

  assert.equal(result.available, true, 'direction is available with minimum history');
  assert.ok(Array.isArray(result.statements), 'statements must be an array');
  assert.ok(result.statements.length >= 1, 'supported evidence produces at least one statement');
  assert.ok(result.statements.length <= 5, 'the section has at most five statements');
  for (const [index, statement] of result.statements.entries()) {
    assertStatementShape(statement, state, `statement ${index + 1}`);
    assertNoForbiddenLanguage(statement.text, `statement ${index + 1}`);
  }

  // A lower configured direction-statement cap is honoured.
  const capped = deriveDirection({
    items: [],
    state,
    today: '2026-12-15',
    settings: { ...settings, direction_statement_cap: 2 },
  });
  assert.ok(capped.statements.length >= 1, 'capped direction section still reports supported statements');
  assert.ok(capped.statements.length <= 2, 'configured direction statement cap bounds the statements');
});

test('labels confidence high, medium or low from source count and independence', () => {
  const settings = { ...SETTINGS };

  // Low: one source / one watch-list entry only.
  const lowItem = trajectoryItem({
    id: 'low-trajectory',
    title: 'Low confidence idea',
    host: 'harness-a.example.com',
    slug: 'releases/low',
    secondHost: 'harness-a.example.com',
    secondSlug: 'releases/low',
  });
  const lowState = makeState({
    runDates: ['2026-12-01', '2026-12-08', '2026-12-15'],
    items: [lowItem],
  });
  const lowDir = deriveDirection({ items: [], state: lowState, today: '2026-12-15', settings });
  const lowStatements = statementsFor(lowDir, 'low-trajectory');
  const lowTrajectory = lowStatements.find((statement) => statement.kind === 'trajectory');
  assert.ok(lowTrajectory, 'single-entry trajectory produces a trajectory statement');
  assert.equal(lowTrajectory.confidence, 'low', 'one source/entry yields low confidence');
  assert.equal(lowTrajectory.independentSourceCount, 1);

  // Medium: one trajectory with at least two supporting sources (same watch-list entry).
  const mediumItem = trajectoryItem({
    id: 'medium-trajectory',
    title: 'Medium confidence idea',
    host: 'harness-a.example.com',
    slug: 'releases/medium',
    secondHost: 'harness-a.example.com',
    secondSlug: 'docs/medium',
  });
  const mediumState = makeState({
    runDates: ['2026-12-01', '2026-12-08', '2026-12-15'],
    items: [mediumItem],
  });
  const mediumDir = deriveDirection({ items: [], state: mediumState, today: '2026-12-15', settings });
  const mediumStatements = statementsFor(mediumDir, 'medium-trajectory');
  const mediumTrajectory = mediumStatements.find((statement) => statement.kind === 'trajectory');
  assert.ok(mediumTrajectory, 'two-source trajectory produces a trajectory statement');
  assert.equal(
    mediumTrajectory.confidence,
    'medium',
    'one trajectory with at least two supporting sources yields medium confidence',
  );
  assert.ok(mediumTrajectory.independentSourceCount >= 1);

  // High: trajectory corroborated across at least two watch-list entries.
  const highItem = trajectoryItem({
    id: 'high-trajectory',
    title: 'High confidence idea',
    host: 'harness-a.example.com',
    slug: 'releases/high',
    secondHost: 'harness-b.example.com',
    secondSlug: 'releases/high',
  });
  const highState = makeState({
    runDates: ['2026-12-01', '2026-12-08', '2026-12-15'],
    items: [highItem],
  });
  const highDir = deriveDirection({ items: [], state: highState, today: '2026-12-15', settings });
  const highStatements = statementsFor(highDir, 'high-trajectory');
  const highTrajectory = highStatements.find((statement) => statement.kind === 'trajectory');
  assert.ok(highTrajectory, 'cross-entry trajectory produces a trajectory statement');
  assert.equal(
    highTrajectory.confidence,
    'high',
    'trajectory corroborated across at least two watch-list entries yields high confidence',
  );
  assert.ok(
    highTrajectory.independentSourceCount >= 2,
    'cross-entry trajectory counts at least two independent sources/entries',
  );
  assert.ok(
    highTrajectory.sourceUrls.includes(sourceUrl('harness-b.example.com', 'releases/high')),
    'trajectory statement links the corroborating entry source',
  );
});

test('trajectory shows an idea first seen then shipping or available in another watch-list entry', () => {
  const settings = { ...SETTINGS };

  // Shipping trajectory: announced earlier, shipped later.
  const shippingItem = makeStoredItem({
    id: 'durable-queue',
    title: 'Durable task queue',
    status: 'shipped',
    aspects: ['capabilities'],
    sources: [
      { url: sourceUrl('harness-a.example.com', 'releases/queue'), role: 'primary' },
    ],
    events: [
      {
        date: '2026-12-01',
        status: 'announced',
        change: 'new',
        sources: [{ url: sourceUrl('harness-a.example.com', 'releases/queue'), role: 'primary' }],
      },
      {
        date: '2026-12-08',
        status: 'shipped',
        change: 'follow-up',
        sources: [{ url: sourceUrl('harness-a.example.com', 'releases/queue'), role: 'primary' }],
      },
    ],
  });

  // Cross-entry availability: first seen on harness A, later shipped/available in harness B.
  const crossEntryItem = makeStoredItem({
    id: 'plugin-signing',
    title: 'Plugin signing',
    status: 'shipped',
    aspects: ['extensibility'],
    sources: [
      { url: sourceUrl('harness-a.example.com', 'releases/signing'), role: 'primary' },
      { url: sourceUrl('harness-b.example.com', 'releases/signing'), role: 'secondary' },
    ],
    events: [
      {
        date: '2026-12-01',
        status: 'announced',
        change: 'new',
        sources: [{ url: sourceUrl('harness-a.example.com', 'releases/signing'), role: 'primary' }],
      },
      {
        date: '2026-12-08',
        status: 'shipped',
        change: 'follow-up',
        sources: [{ url: sourceUrl('harness-b.example.com', 'releases/signing'), role: 'secondary' }],
      },
    ],
  });

  // Negative control: a single announcement with no later shipping/availability is not a trajectory.
  const announcementOnly = makeStoredItem({
    id: 'single-announcement',
    title: 'Lonely single announcement',
    status: 'announced',
    aspects: ['protocols'],
    sources: [
      { url: sourceUrl('harness-c.example.com', 'releases/announcement'), role: 'primary' },
    ],
    events: [
      {
        date: '2026-12-01',
        status: 'announced',
        change: 'new',
        sources: [
          { url: sourceUrl('harness-c.example.com', 'releases/announcement'), role: 'primary' },
        ],
      },
    ],
  });

  const state = makeState({
    runDates: ['2026-12-01', '2026-12-08', '2026-12-15'],
    items: [shippingItem, crossEntryItem, announcementOnly],
  });
  const result = deriveDirection({ items: [], state, today: '2026-12-15', settings });
  assert.equal(result.available, true);

  const shippingStatements = statementsFor(result, 'durable-queue');
  assert.ok(shippingStatements.length >= 1, 'announced-then-shipped idea yields a trajectory statement');
  const shippingTrajectory = shippingStatements.find((statement) => statement.kind === 'trajectory');
  assert.ok(shippingTrajectory, 'the statement is a trajectory');
  assert.match(
    shippingTrajectory.text,
    /shipp|avail/i,
    'trajectory text states the shipping/availability outcome',
  );
  assertStatementShape(shippingTrajectory, state, 'shipping trajectory');
  assert.ok(
    shippingTrajectory.sourceUrls.includes(sourceUrl('harness-a.example.com', 'releases/queue')),
    'trajectory links the supporting source',
  );

  const crossStatements = statementsFor(result, 'plugin-signing');
  assert.ok(crossStatements.length >= 1, 'cross-entry availability yields a trajectory statement');
  const crossTrajectory = crossStatements.find((statement) => statement.kind === 'trajectory');
  assert.ok(crossTrajectory, 'cross-entry statement is a trajectory');
  assertStatementShape(crossTrajectory, state, 'cross-entry trajectory');
  assert.ok(
    crossTrajectory.sourceUrls.includes(sourceUrl('harness-b.example.com', 'releases/signing')),
    'cross-entry trajectory links the other watch-list entry source',
  );

  assert.equal(
    statementsFor(result, 'single-announcement').length,
    0,
    'a single announcement without later shipping/availability is not a trajectory',
  );
});

test('recurring theme requires multiple independent sources or entries', () => {
  const settings = { ...SETTINGS };
  const themeTitle = 'Sandboxed tool execution';

  // Two independent watch-list entries reporting the same pattern -> medium confidence theme.
  const twoEntries = [
    makeStoredItem({
      id: 'theme-entry-a',
      title: themeTitle,
      status: 'announced',
      aspects: ['capabilities'],
      sources: [{ url: sourceUrl('harness-a.example.com', 'releases/sandbox'), role: 'primary' }],
      events: [
        {
          date: '2026-12-01',
          status: 'announced',
          change: 'new',
          sources: [{ url: sourceUrl('harness-a.example.com', 'releases/sandbox'), role: 'primary' }],
        },
      ],
    }),
    makeStoredItem({
      id: 'theme-entry-b',
      title: themeTitle,
      status: 'announced',
      aspects: ['capabilities'],
      sources: [{ url: sourceUrl('harness-b.example.com', 'releases/sandbox'), role: 'primary' }],
      events: [
        {
          date: '2026-12-08',
          status: 'announced',
          change: 'new',
          sources: [{ url: sourceUrl('harness-b.example.com', 'releases/sandbox'), role: 'primary' }],
        },
      ],
    }),
  ];
  const uniqueItem = makeStoredItem({
    id: 'unique-item',
    title: 'Lonely unique idea',
    status: 'announced',
    aspects: ['protocols'],
    sources: [{ url: sourceUrl('harness-c.example.com', 'releases/unique'), role: 'primary' }],
    events: [
      {
        date: '2026-12-01',
        status: 'announced',
        change: 'new',
        sources: [{ url: sourceUrl('harness-c.example.com', 'releases/unique'), role: 'primary' }],
      },
    ],
  });
  const twoState = makeState({
    runDates: ['2026-12-01', '2026-12-08', '2026-12-15'],
    items: [...twoEntries, uniqueItem],
  });
  const twoDir = deriveDirection({ items: [], state: twoState, today: '2026-12-15', settings });
  const twoStatements = statementsFor(twoDir, 'theme-entry-a');
  const twoTheme = twoStatements.find((statement) => statement.kind === 'theme');
  assert.ok(twoTheme, 'two independent entries reporting the same pattern yield a recurring theme');
  assertStatementShape(twoTheme, twoState, 'two-entry theme');
  assert.ok(twoTheme.itemIds.includes('theme-entry-a') && twoTheme.itemIds.includes('theme-entry-b'), 'theme links both supporting tracked items');
  assert.ok(
    twoTheme.sourceUrls.includes(sourceUrl('harness-a.example.com', 'releases/sandbox')) &&
      twoTheme.sourceUrls.includes(sourceUrl('harness-b.example.com', 'releases/sandbox')),
    'theme links the independent sources behind it',
  );
  assert.equal(twoTheme.confidence, 'medium', 'a theme supported by two independent entries is medium confidence');
  assert.ok(twoTheme.independentSourceCount >= 2, 'theme counts at least two independent sources/entries');
  assert.equal(
    statementsFor(twoDir, 'unique-item').length,
    0,
    'a single independent item without recurrence produces no theme or trajectory',
  );

  // Three independent entries -> high confidence recurring theme.
  const threeEntries = [
    ...twoEntries,
    makeStoredItem({
      id: 'theme-entry-c',
      title: themeTitle,
      status: 'announced',
      aspects: ['capabilities'],
      sources: [{ url: sourceUrl('harness-c.example.com', 'releases/sandbox'), role: 'primary' }],
      events: [
        {
          date: '2026-12-15',
          status: 'announced',
          change: 'new',
          sources: [{ url: sourceUrl('harness-c.example.com', 'releases/sandbox'), role: 'primary' }],
        },
      ],
    }),
  ];
  const threeState = makeState({
    runDates: ['2026-12-01', '2026-12-08', '2026-12-15'],
    items: threeEntries,
  });
  const threeDir = deriveDirection({ items: [], state: threeState, today: '2026-12-15', settings });
  const threeStatements = statementsFor(threeDir, 'theme-entry-a');
  const threeTheme = threeStatements.find((statement) => statement.kind === 'theme');
  assert.ok(threeTheme, 'three independent entries reporting the same pattern yield a recurring theme');
  assertStatementShape(threeTheme, threeState, 'three-entry theme');
  assert.ok(
    threeTheme.itemIds.includes('theme-entry-a') &&
      threeTheme.itemIds.includes('theme-entry-b') &&
      threeTheme.itemIds.includes('theme-entry-c'),
    'theme links all three supporting tracked items',
  );
  assert.equal(threeTheme.confidence, 'high', 'a theme supported by three independent entries is high confidence');
  assert.ok(threeTheme.independentSourceCount >= 3, 'theme counts at least three independent sources/entries');
});

test('states that no supported theme was found when none exists', () => {
  const settings = { ...SETTINGS };

  // Minimum history met, but the records hold no trajectory and no recurring theme.
  const uniqueItems = [
    makeStoredItem({
      id: 'unique-one',
      title: 'Unique protocol feature',
      status: 'announced',
      aspects: ['protocols'],
      sources: [{ url: sourceUrl('harness-a.example.com', 'releases/protocol'), role: 'primary' }],
      events: [
        {
          date: '2026-12-01',
          status: 'announced',
          change: 'new',
          sources: [{ url: sourceUrl('harness-a.example.com', 'releases/protocol'), role: 'primary' }],
        },
      ],
    }),
    makeStoredItem({
      id: 'unique-two',
      title: 'Unique marketplace listing',
      status: 'announced',
      aspects: ['ecosystem'],
      sources: [{ url: sourceUrl('market.example.com', 'listings/one'), role: 'primary' }],
      events: [
        {
          date: '2026-12-08',
          status: 'announced',
          change: 'new',
          sources: [{ url: sourceUrl('market.example.com', 'listings/one'), role: 'primary' }],
        },
      ],
    }),
  ];
  const state = makeState({
    runDates: ['2026-12-01', '2026-12-08', '2026-12-15'],
    items: uniqueItems,
  });
  const result = deriveDirection({ items: [], state, today: '2026-12-15', settings });
  assert.equal(result.available, true, 'direction section is available at minimum history');
  assert.ok(Array.isArray(result.statements), 'statements must be an array');
  assert.equal(result.statements.length, 0, 'unsupported themes are omitted and no statement is invented');

  // End-to-end: the digest states the pinned no-supported-theme sentence.
  const { workDir, outDir } = makeWorkdir();
  try {
    const announcedItem = cliItem({
      title: 'Standalone unique capability',
      url: HARNESS_A_URL,
      status: 'announced',
      description: 'A standalone capability with no later progression or recurrence.',
      aspects: ['protocols'],
    });
    runFinalize({
      workDir,
      outDir,
      date: '2026-12-01',
      items: [announcedItem],
      name: 'no-theme-run1',
    });
    runFinalize({ workDir, outDir, date: '2026-12-08', items: [], name: 'no-theme-run2' });
    runFinalize({ workDir, outDir, date: '2026-12-15', items: [], name: 'no-theme-run3' });

    const digest = readDigest(outDir, '2026-12-15');
    const section = sectionBetween(digest, '## What’s shifting', '## Coverage note');
    assert.ok(
      section.includes(NO_SUPPORTED_THEME),
      `no-supported-theme digest must state exactly: ${NO_SUPPORTED_THEME}`,
    );
    assert.ok(
      !section.includes('[confidence:'),
      'no supported theme: no confidence-labelled directional claim is emitted',
    );
    assert.ok(
      !section.includes(INSUFFICIENT_HISTORY),
      'minimum history was met, so the insufficient-history sentence is not used',
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('reports conflicting history with uncertainty or omits it', () => {
  const settings = { ...SETTINGS };

  // Conflicting trajectory evidence: status regresses (shipped then announced) and sources conflict.
  const conflictTrajectory = makeStoredItem({
    id: 'conflict-trajectory',
    title: 'Conflicting release status',
    status: 'announced',
    aspects: ['capabilities'],
    sources: [
      {
        url: sourceUrl('harness-a.example.com', 'releases/conflict'),
        role: 'primary',
        flags: ['conflicting-sources'],
      },
      {
        url: sourceUrl('harness-b.example.com', 'releases/conflict'),
        role: 'secondary',
        flags: ['conflicting-sources'],
      },
    ],
    events: [
      {
        date: '2026-12-01',
        status: 'announced',
        change: 'new',
        sources: [{ url: sourceUrl('harness-a.example.com', 'releases/conflict'), role: 'primary' }],
      },
      {
        date: '2026-12-08',
        status: 'shipped',
        change: 'follow-up',
        sources: [{ url: sourceUrl('harness-b.example.com', 'releases/conflict'), role: 'secondary' }],
      },
      {
        date: '2026-12-15',
        status: 'announced',
        change: 'changed',
        sources: [{ url: sourceUrl('harness-a.example.com', 'releases/conflict'), role: 'primary' }],
      },
    ],
  });

  // Conflicting theme evidence: same pattern in two entries with conflicting flagged sources.
  const conflictThemeA = makeStoredItem({
    id: 'conflict-theme-a',
    title: 'Conflicting runtime isolation',
    status: 'shipped',
    aspects: ['capabilities'],
    sources: [
      {
        url: sourceUrl('harness-a.example.com', 'releases/isolation'),
        role: 'primary',
        flags: ['conflicting-sources'],
      },
    ],
    events: [
      {
        date: '2026-12-01',
        status: 'shipped',
        change: 'new',
        sources: [{ url: sourceUrl('harness-a.example.com', 'releases/isolation'), role: 'primary' }],
      },
    ],
  });
  const conflictThemeB = makeStoredItem({
    id: 'conflict-theme-b',
    title: 'Conflicting runtime isolation',
    status: 'announced',
    aspects: ['capabilities'],
    sources: [
      {
        url: sourceUrl('harness-b.example.com', 'releases/isolation'),
        role: 'primary',
        flags: ['conflicting-sources'],
      },
    ],
    events: [
      {
        date: '2026-12-08',
        status: 'announced',
        change: 'new',
        sources: [{ url: sourceUrl('harness-b.example.com', 'releases/isolation'), role: 'primary' }],
      },
    ],
  });

  const state = makeState({
    runDates: ['2026-12-01', '2026-12-08', '2026-12-15'],
    items: [conflictTrajectory, conflictThemeA, conflictThemeB],
  });
  const result = deriveDirection({ items: [], state, today: '2026-12-15', settings });
  assert.equal(result.available, true);
  assert.ok(Array.isArray(result.statements), 'statements must be an array');

  const conflictIds = new Set(['conflict-trajectory', 'conflict-theme-a', 'conflict-theme-b']);
  for (const statement of result.statements) {
    assertStatementShape(statement, state, 'conflict statement');
    const referencesConflict =
      Array.isArray(statement.itemIds) && statement.itemIds.some((id) => conflictIds.has(id));
    if (referencesConflict) {
      assert.equal(
        statement.confidence,
        'low',
        'conflicting history must be reported with uncertainty (low confidence) or omitted, never high/medium',
      );
    }
  }
});

test('makes no history-wide first-occurrence claim, forecast or speculation', () => {
  const settings = { ...SETTINGS };
  const items = [
    makeStoredItem({
      id: 'share-first-a',
      title: 'Shared runtime sandbox',
      status: 'announced',
      aspects: ['capabilities'],
      sources: [{ url: sourceUrl('harness-a.example.com', 'releases/sandbox'), role: 'primary' }],
      events: [
        {
          date: '2026-12-01',
          status: 'announced',
          change: 'new',
          sources: [{ url: sourceUrl('harness-a.example.com', 'releases/sandbox'), role: 'primary' }],
        },
      ],
    }),
    makeStoredItem({
      id: 'share-first-b',
      title: 'Shared runtime sandbox',
      status: 'announced',
      aspects: ['capabilities'],
      sources: [{ url: sourceUrl('harness-b.example.com', 'releases/sandbox'), role: 'primary' }],
      events: [
        {
          date: '2026-12-08',
          status: 'announced',
          change: 'new',
          sources: [{ url: sourceUrl('harness-b.example.com', 'releases/sandbox'), role: 'primary' }],
        },
      ],
    }),
    trajectoryItem({
      id: 'ship-progress',
      title: 'Durable task queue',
      host: 'harness-c.example.com',
      slug: 'releases/queue',
      secondHost: 'harness-c.example.com',
      secondSlug: 'docs/queue',
    }),
  ];
  const state = makeState({
    runDates: ['2026-12-01', '2026-12-08', '2026-12-15'],
    items,
  });
  const result = deriveDirection({ items: [], state, today: '2026-12-15', settings });
  assert.equal(result.available, true);
  assert.ok(result.statements.length >= 1, 'supported evidence produces statements to inspect');
  for (const [index, statement] of result.statements.entries()) {
    assertStatementShape(statement, state, `statement ${index + 1}`);
    assert.ok(
      statement.kind === 'trajectory' || statement.kind === 'theme',
      'direction statements are only evidence-linked trajectories or recurring themes',
    );
    assertNoForbiddenLanguage(statement.text, `statement ${index + 1}`);
  }
});

test('leaves item selection and change labels unchanged', () => {
  const settings = { ...SETTINGS };

  // Pure derivation: inputs are not mutated.
  const state = makeState({
    runDates: ['2026-12-01', '2026-12-08', '2026-12-15'],
    items: [
      trajectoryItem({ id: 'immutable-idea', title: 'Durable task queue' }),
      makeStoredItem({
        id: 'immutable-theme-a',
        title: 'Shared signing approach',
        status: 'announced',
        aspects: ['extensibility'],
        sources: [{ url: sourceUrl('harness-a.example.com', 'releases/signing'), role: 'primary' }],
        events: [
          {
            date: '2026-12-01',
            status: 'announced',
            change: 'new',
            sources: [{ url: sourceUrl('harness-a.example.com', 'releases/signing'), role: 'primary' }],
          },
        ],
      }),
      makeStoredItem({
        id: 'immutable-theme-b',
        title: 'Shared signing approach',
        status: 'announced',
        aspects: ['extensibility'],
        sources: [{ url: sourceUrl('harness-b.example.com', 'releases/signing'), role: 'primary' }],
        events: [
          {
            date: '2026-12-08',
            status: 'announced',
            change: 'new',
            sources: [{ url: sourceUrl('harness-b.example.com', 'releases/signing'), role: 'primary' }],
          },
        ],
      }),
    ],
  });
  const stateBefore = JSON.parse(JSON.stringify(state));
  const itemsList = Object.values(JSON.parse(JSON.stringify(state.items)));
  const itemsBefore = JSON.parse(JSON.stringify(itemsList));
  deriveDirection({ items: itemsList, state, today: '2026-12-15', settings });
  assert.deepEqual(state, stateBefore, 'deriveDirection must not mutate the state or its item records');
  assert.deepEqual(itemsList, itemsBefore, 'deriveDirection must not mutate the current items input');

  // End-to-end: same run with direction active (14-day history) vs insufficient history (short span)
  // produces identical item selection, shortlist and change labels.
  const itemA = (status, description) =>
    cliItem({
      title: 'Task queue alpha',
      url: HARNESS_A_URL,
      status,
      description,
      scores: { novelty: 2, usefulness: 2, evidence: 2 },
    });
  const itemB = (status, description) =>
    cliItem({
      title: 'Telemetry export',
      url: HARNESS_A_URL,
      status,
      description,
      scores: { novelty: 1, usefulness: 2, evidence: 2 },
    });
  const itemC = () =>
    cliItem({
      title: 'Plugin signing',
      url: MARKET_URL,
      status: 'shipped',
      description: 'Plugin signing check for marketplace extensions.',
      scores: { novelty: 2, usefulness: 2, evidence: 2 },
      aspects: ['extensibility'],
    });
  const itemD = (description) =>
    cliItem({
      title: 'Change tracker beta',
      url: MARKET_URL,
      status: 'announced',
      description,
      scores: { novelty: 1, usefulness: 2, evidence: 2 },
      aspects: ['ecosystem'],
    });
  const dayItems = {
    1: [
      itemA('announced', 'Task queue alpha announced for upcoming runs.'),
      itemD('Change tracker beta first description.'),
    ],
    2: [
      itemA('announced', 'Task queue alpha announced for upcoming runs.'),
      itemD('Change tracker beta first description.'),
      itemB('announced', 'Telemetry export announced.'),
    ],
    3: [
      itemA('shipped', 'Task queue alpha announced for upcoming runs.'),
      itemD('Change tracker beta second description.'),
      itemB('shipped', 'Telemetry export announced.'),
      itemC(),
    ],
  };
  const snapshots = (stateObject) =>
    Object.values(stateObject.items ?? {})
      .map((item) => ({
        id: item.id,
        title: item.title,
        change: item.change,
        status: item.status,
        aspects: [...(item.aspects ?? [])].sort(),
        sources: (item.sources ?? []).map((source) => source.url).sort(),
      }))
      .sort((a, b) => a.id.localeCompare(b.id));

  const workDir = mkdtempSync(path.join(tmpdir(), 'hr-direction-unchanged-'));
  try {
    const expOut = path.join(workDir, 'active-out');
    const ctrlOut = path.join(workDir, 'below-minimum-out');
    mkdirSync(expOut, { recursive: true });
    mkdirSync(ctrlOut, { recursive: true });

    const expDates = ['2026-12-01', '2026-12-08', '2026-12-15'];
    const ctrlDates = ['2026-12-13', '2026-12-14', '2026-12-15'];
    for (let i = 0; i < 3; i += 1) {
      runFinalize({
        workDir,
        outDir: expOut,
        date: expDates[i],
        items: dayItems[i + 1],
        name: `exp-run-${i + 1}`,
      });
      runFinalize({
        workDir,
        outDir: ctrlOut,
        date: ctrlDates[i],
        items: dayItems[i + 1],
        name: `ctrl-run-${i + 1}`,
      });
    }

    const expDigest = readDigest(expOut, '2026-12-15');
    const ctrlDigest = readDigest(ctrlOut, '2026-12-15');
    const expDirection = sectionBetween(expDigest, '## What’s shifting', '## Coverage note');
    const ctrlDirection = sectionBetween(ctrlDigest, '## What’s shifting', '## Coverage note');
    assert.match(
      expDirection,
      CONFIDENCE_LABEL_ONE,
      'the 14-day-history run has direction analysis active (confidence-labelled statements)',
    );
    assert.ok(
      ctrlDirection.includes(INSUFFICIENT_HISTORY),
      'the short-span control run states insufficient history',
    );

    const itemSections = (digest) => sectionBetween(digest, '## Shortlist', '## What’s shifting');
    assert.equal(
      itemSections(expDigest),
      itemSections(ctrlDigest),
      'item selection, shortlist contents and change labels are unchanged by direction analysis',
    );

    const expState = readState(expOut);
    const ctrlState = readState(ctrlOut);
    assert.deepEqual(
      snapshots(expState),
      snapshots(ctrlState),
      'state item selection and change labels are unchanged by direction analysis',
    );
    assert.deepEqual(
      snapshots(expState).map((entry) => entry.change).sort(),
      ['changed', 'follow-up', 'follow-up', 'new'],
      'run 3 labels are changed, follow-up, follow-up and new',
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('end-to-end digest renders supported What’s shifting section after three runs spanning fourteen days', () => {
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
      name: 'supported-run1',
    });
    runFinalize({
      workDir,
      outDir,
      date: '2026-12-08',
      items: [ideaX('announced'), ideaY('announced')],
      name: 'supported-run2',
    });
    runFinalize({
      workDir,
      outDir,
      date: '2026-12-15',
      items: [ideaX('shipped'), ideaY('shipped')],
      name: 'supported-run3',
    });

    const digest = readDigest(outDir, '2026-12-15');
    for (const heading of ['## Shortlist', '## Full item list', '## What’s shifting', '## Coverage note']) {
      assert.ok(digest.includes(heading), `digest must contain ${heading}`);
    }
    const section = sectionBetween(digest, '## What’s shifting', '## Coverage note');
    assert.ok(section.trim().length > 0, 'What’s shifting section has content');
    assert.ok(!section.includes(INSUFFICIENT_HISTORY), 'minimum history was met');
    assert.ok(!section.includes(NO_SUPPORTED_THEME), 'supported evidence produced statements');

    const labels = section.match(CONFIDENCE_LABEL) ?? [];
    assert.ok(labels.length >= 1, 'digest renders at least one confidence-labelled statement');
    assert.ok(labels.length <= 5, 'digest renders at most five statements with confidence labels');
    for (const label of labels) {
      assert.match(
        label,
        /^\[confidence: (high|medium|low) — \d+ independent source\(s\)\]$/,
        `confidence label must match the pinned grammar: ${label}`,
      );
    }
    assertMarkdownLink(section, HARNESS_A_URL, 'supported direction section');
    assertMarkdownLink(section, MARKET_URL, 'supported direction section');
    assert.ok(
      section.includes('Durable task queue') ||
        Object.values(readState(outDir).items).some((item) => section.includes(item.id)),
      'statements link or name the tracked items that support them',
    );
    assertNoForbiddenLanguage(section, 'end-to-end direction section');
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('end-to-end digest states insufficient history with no directional claims below the minimum', () => {
  const { workDir, outDir } = makeWorkdir();
  try {
    const item = cliItem({
      title: 'Durable task queue',
      url: HARNESS_A_URL,
      status: 'shipped',
      description: 'A shipped capability reported on the first run.',
    });
    runFinalize({
      workDir,
      outDir,
      date: '2026-12-13',
      items: [item],
      name: 'insufficient-run1',
    });
    runFinalize({ workDir, outDir, date: '2026-12-14', items: [], name: 'insufficient-run2' });
    runFinalize({ workDir, outDir, date: '2026-12-15', items: [], name: 'insufficient-run3' });

    const digest = readDigest(outDir, '2026-12-15');
    const section = sectionBetween(digest, '## What’s shifting', '## Coverage note');
    assert.ok(
      section.includes(INSUFFICIENT_HISTORY),
      `digest must state exactly: ${INSUFFICIENT_HISTORY}`,
    );
    assert.ok(
      !section.includes('[confidence:'),
      'insufficient history must carry no confidence-labelled directional claim',
    );
    assert.ok(!section.includes(NO_SUPPORTED_THEME), 'the no-supported-theme sentence is not used');
    assert.ok(
      !/\[(?:new|changed|follow-up)\]/.test(section),
      'the direction section makes no change-label claim',
    );
    assertNoForbiddenLanguage(section, 'insufficient-history direction section');
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});
