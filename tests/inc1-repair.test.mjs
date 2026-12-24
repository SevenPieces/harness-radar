// Acceptance checks for INC-1-T17 repair (R-012, R-014, R-030, R-033; findings F-1/F-2/F-3/F-CR-6).
//
// Pinned fixture conventions (current artifact + Plan):
// - CLI: node scripts/harness-radar.mjs finalize --candidates <path> --date YYYY-MM-DD
//     --watch-list <path> --settings <path> --output-dir <path>
// - Candidate input JSON: { items, pages, sourceStatuses } per reference/output-contract.md.
// - Watch lists are Markdown tables; each test writes its own watch list in a temp dir so
//   the configured sources and watch-list stability across runs are controlled.
// - Unreadable-content fixture: a fetched source page whose content could not be read carries
//   `unreadable: true` on its `pages` entry (fetch status `checked`). boundedScan/finalize
//   must skip that source for the run, never follow its links, and note it as unreadable in
//   the coverage note.
// - Temp dirs are created under os.tmpdir() and removed after each test; no network is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { boundedScan } from '../scripts/lib/scan.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'scripts', 'harness-radar.mjs');
const FIXTURE_SETTINGS = path.join(ROOT, 'tests', 'fixtures', 'settings.md');

const SETTINGS = {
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
};

const ALLOW_ROBOTS = { status: 200, body: 'User-agent: *\nAllow: /\n' };
const DISALLOW_ROBOTS = { status: 200, body: 'User-agent: *\nDisallow: /\n' };

const ASPECT_LABELS = {
  capabilities: 'Capabilities and features',
  extensibility: 'Extensibility (plugins, skills, and tools)',
  protocols: 'Protocols and integrations',
  ecosystem: 'Ecosystem and marketplaces',
};

function makeWorkdir() {
  const workDir = mkdtempSync(path.join(tmpdir(), 'hr-inc1-repair-'));
  const outDir = path.join(workDir, 'out');
  mkdirSync(outDir);
  return { workDir, outDir };
}

function runCli(args, env = {}) {
  return spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: 30000,
  });
}

function assertSuccess(result, label) {
  assert.equal(
    result.status,
    0,
    `${label}: expected exit 0, got status=${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
}

function runFinalize({ candidates, date, watchList, outDir }) {
  return runCli(
    [
      'finalize',
      '--candidates',
      candidates,
      '--date',
      date,
      '--watch-list',
      watchList,
      '--settings',
      FIXTURE_SETTINGS,
      '--output-dir',
      outDir,
    ],
    { HARNESS_RADAR_DIR: outDir },
  );
}

function writeWatchList(workDir, entries, fileName = 'watch-list.md') {
  const lines = [
    '# Harness Radar watch list (INC-1-T17 repair test)',
    '',
    '| entry | harness | pages | note |',
    '|---|---|---|---|',
  ];
  for (const entry of entries) {
    const pages = (entry.pages ?? []).join(', ');
    lines.push(
      `| ${entry.entry} | ${entry.harness ?? 'Repair Harness'} | ${pages} | ${entry.note ?? 'repair fixture source'} |`,
    );
  }
  const file = path.join(workDir, fileName);
  writeFileSync(file, `${lines.join('\n')}\n`, 'utf8');
  return file;
}

function watchEntriesForScan(entries) {
  return entries.map((entry) => ({
    entry: entry.entry,
    harness: entry.harness ?? 'Repair Harness',
    pages: entry.pages ?? [],
    note: entry.note ?? 'repair fixture source',
  }));
}

function writeCandidates(workDir, payload, name = 'candidates.json') {
  const file = path.join(workDir, name);
  writeFileSync(file, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  return file;
}

function eligibleItem({ title, aspects = ['capabilities'], sourceUrl }) {
  return {
    kind: 'feature',
    title,
    description: `${title} described as a paraphrased capability.`,
    valueRationale: `Substantive novel and useful mechanism with primary evidence; score basis for ${title}.`,
    scores: { novelty: 2, usefulness: 2, evidence: 2 },
    aspects,
    status: 'shipped',
    sources: [{ url: sourceUrl, role: 'primary' }],
  };
}

function linkEntry(url, date, requiresAuth = false) {
  return { url, date, requiresAuth };
}

function pageEntry({ entry, url, links = [], unreadable = false }) {
  const page = {
    entry,
    url,
    date: '2026-12-20',
    requiresAuth: false,
    links,
  };
  if (unreadable) page.unreadable = true;
  return page;
}

function sourceStatusEntry({ entry, url, status, robots = ALLOW_ROBOTS }) {
  return { entry, url, status, robots };
}

function readDigest(outDir, date) {
  const file = path.join(outDir, `harness-radar-${date}.md`);
  assert.ok(existsSync(file), `expected digest file to exist: ${path.basename(file)}`);
  return readFileSync(file, 'utf8');
}

function readState(outDir) {
  return JSON.parse(readFileSync(path.join(outDir, 'harness-radar-state.json'), 'utf8'));
}

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function sectionBetween(text, startHeading, endHeading) {
  const start = text.indexOf(startHeading);
  if (start === -1) return '';
  const end = endHeading ? text.indexOf(endHeading, start + startHeading.length) : -1;
  return text.slice(start, end === -1 ? text.length : end);
}

function coverageNoteOf(digest) {
  return sectionBetween(digest, '## Coverage note', null);
}

function coverageList(note, label) {
  const lines = String(note).split('\n');
  const start = lines.findIndex((line) =>
    new RegExp(`^${escapeRegex(label)}\\s*\\(`).test(line.trim()),
  );
  if (start === -1) return '';
  const out = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^\s*-\s+/.test(lines[i])) out.push(lines[i]);
    else break;
  }
  return out.join('\n');
}

function aspectStatus(note, label) {
  for (const line of String(note).split('\n')) {
    if (!line.includes(label)) continue;
    const match = line.match(/\b(covered|partial|missing)\b/);
    if (match) return { status: match[1], line };
  }
  return null;
}

// Unique titles with no digits so count assertions cannot be confused by item text.
function letterSuffix(index) {
  const high = Math.floor(index / 26);
  const low = index % 26;
  return `${String.fromCharCode(97 + high)}${String.fromCharCode(97 + low)}`;
}

function ideaTitle(index) {
  return `Eligible idea ${letterSuffix(index)}`;
}

test('retries a failed source on the next run and reports its items', () => {
  const { workDir, outDir } = makeWorkdir();
  try {
    const healthyUrl = 'https://healthy.example.com/releases';
    const flakyUrl = 'https://flaky.example.com/releases';
    const healthyLink = 'https://healthy.example.com/releases/v1';
    const flakyLink = 'https://flaky.example.com/releases/v1';
    const watchList = writeWatchList(workDir, [
      { entry: 'Healthy Source', pages: [healthyUrl] },
      { entry: 'Flaky Source', pages: [flakyUrl] },
    ]);
    const healthyItem = eligibleItem({ title: 'Healthy source item', sourceUrl: healthyLink });

    // Run 1: the configured flaky source fails (status failed, no fetched page).
    const run1Candidates = writeCandidates(
      workDir,
      {
        items: [healthyItem],
        pages: [
          pageEntry({
            entry: 'Healthy Source',
            url: healthyUrl,
            links: [linkEntry(healthyLink, '2026-12-20')],
          }),
        ],
        sourceStatuses: [
          sourceStatusEntry({ entry: 'Healthy Source', url: healthyUrl, status: 'checked' }),
          sourceStatusEntry({ entry: 'Flaky Source', url: flakyUrl, status: 'failed' }),
        ],
      },
      'candidates-run1.json',
    );
    const run1 = runFinalize({ candidates: run1Candidates, date: '2026-12-23', watchList, outDir });
    assertSuccess(run1, 'run 1 finalize with failed source');
    const digest1 = readDigest(outDir, '2026-12-23');
    const note1 = coverageNoteOf(digest1);
    assert.ok(
      coverageList(note1, 'Sources checked').includes(healthyUrl),
      'healthy source is checked and named in the run 1 coverage note',
    );
    const failedRun1 = coverageList(note1, 'Failed sources');
    assert.ok(failedRun1.includes(flakyUrl), 'failed source is named under failed sources in run 1');
    assert.match(failedRun1, /fail/i, 'run 1 coverage note gives the failure reason');
    assert.ok(
      !coverageList(note1, 'Sources checked').includes(flakyUrl),
      'failed source is not reported as checked in run 1',
    );
    assert.ok(digest1.includes(healthyItem.title), 'other sources continue and report items on run 1');
    const state1 = readState(outDir);
    assert.equal(state1.runs[0].counts.failed, 1, 'run 1 records one failed source');
    assert.equal(state1.runs[0].counts.checked, 1, 'run 1 records one checked source');

    // Run 2: same watch list, same output dir, source now returns content.
    const flakyItem = eligibleItem({
      title: 'Recovered flaky source capability',
      sourceUrl: flakyLink,
    });
    const run2Candidates = writeCandidates(
      workDir,
      {
        items: [flakyItem],
        pages: [
          pageEntry({
            entry: 'Healthy Source',
            url: healthyUrl,
            links: [linkEntry(healthyLink, '2026-12-23')],
          }),
          pageEntry({
            entry: 'Flaky Source',
            url: flakyUrl,
            links: [linkEntry(flakyLink, '2026-12-24')],
          }),
        ],
        sourceStatuses: [
          sourceStatusEntry({ entry: 'Healthy Source', url: healthyUrl, status: 'checked' }),
          sourceStatusEntry({ entry: 'Flaky Source', url: flakyUrl, status: 'checked' }),
        ],
      },
      'candidates-run2.json',
    );
    const run2 = runFinalize({ candidates: run2Candidates, date: '2026-12-24', watchList, outDir });
    assertSuccess(run2, 'run 2 finalize retrying failed source');
    const digest2 = readDigest(outDir, '2026-12-24');
    const note2 = coverageNoteOf(digest2);
    assert.ok(
      coverageList(note2, 'Sources checked').includes(flakyUrl),
      'previously failed source is retried and scanned on the next run, not permanently dropped',
    );
    assert.ok(
      !coverageList(note2, 'Failed sources').includes(flakyUrl),
      'recovered source is no longer listed as failed on run 2',
    );
    assert.ok(
      !/https?:\/\//.test(coverageList(note2, 'Failed sources')),
      'run 2 records no failed sources after recovery',
    );
    assert.ok(
      digest2.includes(flakyItem.title),
      'items from the recovered source are reported in the run 2 digest',
    );
    assert.ok(digest2.includes(flakyLink), 'recovered source item links its source');
    const state2 = readState(outDir);
    assert.equal(state2.runs[1].counts.failed, 0, 'run 2 records no failed source');
    assert.equal(state2.runs[1].counts.checked, 2, 'run 2 scans both configured sources');
    assert.equal(state2.lastSuccessfulRun, '2026-12-24');
    const seen2 = readFileSync(path.join(outDir, 'seen-items.md'), 'utf8');
    assert.ok(seen2.includes(flakyItem.title), 'recovered item is recorded in the seen-items list');
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('retries a robots-restricted source on the next run and never bypasses it', () => {
  const { workDir, outDir } = makeWorkdir();
  try {
    const healthyUrl = 'https://healthy.example.com/releases';
    const restrictedUrl = 'https://restricted.example.com/releases';
    const healthyLink = 'https://healthy.example.com/releases/v1';
    const restrictedLink = 'https://restricted.example.com/releases/v1';
    const restrictedAlternate = 'https://restricted.example.com/releases/alternate';
    const recoveredLink = 'https://restricted.example.com/releases/v2';
    const watchListEntries = [
      { entry: 'Healthy Source', harness: 'Healthy', pages: [healthyUrl] },
      { entry: 'Restricted Source', harness: 'Restricted', pages: [restrictedUrl] },
    ];
    const watchList = writeWatchList(workDir, watchListEntries);
    const healthyItem = eligibleItem({ title: 'Healthy source item', sourceUrl: healthyLink });

    // Scan layer: a robots-disallowed source page and all its links are never followed.
    const scan = boundedScan({
      watchList: watchEntriesForScan(watchListEntries),
      pages: [
        pageEntry({
          entry: 'Healthy Source',
          url: healthyUrl,
          links: [linkEntry(healthyLink, '2026-12-20')],
        }),
        pageEntry({
          entry: 'Restricted Source',
          url: restrictedUrl,
          links: [
            linkEntry(restrictedLink, '2026-12-20'),
            linkEntry(restrictedAlternate, '2026-12-19'),
          ],
        }),
      ],
      settings: SETTINGS,
      robotsByUrl: {
        [healthyUrl]: ALLOW_ROBOTS,
        [restrictedUrl]: DISALLOW_ROBOTS,
      },
    });
    const examinedUrls = scan.examined.map((entry) => entry.url);
    assert.deepEqual(
      examinedUrls,
      [healthyLink],
      'only the healthy source link is examined; robots-restricted links are never bypassed',
    );
    assert.ok(
      !scan.checked.some((entry) => entry.url === restrictedUrl),
      'robots-restricted source is not checked',
    );
    const restrictedSkip = scan.skipped.find((entry) => entry.url === restrictedUrl);
    assert.ok(restrictedSkip, 'robots-restricted source is listed as skipped');
    assert.match(
      `${restrictedSkip.reason} ${restrictedSkip.status}`,
      /robot|restrict|disallow/i,
      'skip reason identifies the robots restriction',
    );

    // Run 1: restricted source skipped and named in the coverage note; healthy source continues.
    const run1Candidates = writeCandidates(
      workDir,
      {
        items: [healthyItem],
        pages: [
          pageEntry({
            entry: 'Healthy Source',
            url: healthyUrl,
            links: [linkEntry(healthyLink, '2026-12-20')],
          }),
          pageEntry({
            entry: 'Restricted Source',
            url: restrictedUrl,
            links: [linkEntry(restrictedLink, '2026-12-20')],
          }),
        ],
        sourceStatuses: [
          sourceStatusEntry({ entry: 'Healthy Source', url: healthyUrl, status: 'checked' }),
          sourceStatusEntry({
            entry: 'Restricted Source',
            url: restrictedUrl,
            status: 'restricted',
            robots: DISALLOW_ROBOTS,
          }),
        ],
      },
      'candidates-run1.json',
    );
    const run1 = runFinalize({ candidates: run1Candidates, date: '2026-12-23', watchList, outDir });
    assertSuccess(run1, 'run 1 finalize with restricted source');
    const digest1 = readDigest(outDir, '2026-12-23');
    const note1 = coverageNoteOf(digest1);
    const skippedRun1 = coverageList(note1, 'Skipped sources');
    assert.ok(skippedRun1.includes(restrictedUrl), 'restricted source is named under skipped sources');
    assert.match(skippedRun1, /robot|restrict|disallow/i, 'run 1 skip reason identifies restriction');
    assert.ok(
      !coverageList(note1, 'Sources checked').includes(restrictedUrl),
      'restricted source is not reported as checked',
    );
    assert.ok(digest1.includes(healthyItem.title), 'other sources continue to be scanned on run 1');
    assert.ok(!digest1.includes(restrictedLink), 'restricted source links are not examined or reported');
    const state1 = readState(outDir);
    assert.equal(state1.runs[0].counts.skipped, 1, 'run 1 records one skipped source');
    assert.equal(state1.runs[0].counts.failed, 0, 'a restricted source is not counted as failed');

    // Run 2: same watch list, source now allowed by robots and returns content.
    const recoveredItem = eligibleItem({
      title: 'Restricted source recovered item',
      sourceUrl: recoveredLink,
    });
    const run2Candidates = writeCandidates(
      workDir,
      {
        items: [recoveredItem],
        pages: [
          pageEntry({
            entry: 'Healthy Source',
            url: healthyUrl,
            links: [linkEntry(healthyLink, '2026-12-23')],
          }),
          pageEntry({
            entry: 'Restricted Source',
            url: restrictedUrl,
            links: [linkEntry(recoveredLink, '2026-12-24')],
          }),
        ],
        sourceStatuses: [
          sourceStatusEntry({ entry: 'Healthy Source', url: healthyUrl, status: 'checked' }),
          sourceStatusEntry({ entry: 'Restricted Source', url: restrictedUrl, status: 'checked' }),
        ],
      },
      'candidates-run2.json',
    );
    const run2 = runFinalize({ candidates: run2Candidates, date: '2026-12-24', watchList, outDir });
    assertSuccess(run2, 'run 2 finalize retrying restricted source');
    const digest2 = readDigest(outDir, '2026-12-24');
    const note2 = coverageNoteOf(digest2);
    assert.ok(
      coverageList(note2, 'Sources checked').includes(restrictedUrl),
      'previously restricted source is retried and checked on the next run',
    );
    assert.ok(
      digest2.includes(recoveredItem.title),
      'items from the previously restricted source are reported after retry',
    );
    const state2 = readState(outDir);
    assert.equal(state2.runs[1].counts.checked, 2, 'run 2 scans both configured sources');
    assert.equal(state2.runs[1].counts.skipped, 0, 'run 2 skips no source');
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('skips a source with unreadable content and notes it in the coverage note', () => {
  const { workDir, outDir } = makeWorkdir();
  try {
    const healthyUrl = 'https://healthy.example.com/releases';
    const unreadableUrl = 'https://unreadable.example.com/releases';
    const healthyLink = 'https://healthy.example.com/releases/v1';
    const unreadableLink = 'https://unreadable.example.com/releases/v1';
    const watchListEntries = [
      { entry: 'Healthy Source', harness: 'Healthy', pages: [healthyUrl] },
      { entry: 'Unreadable Source', harness: 'Unreadable', pages: [unreadableUrl] },
    ];
    const watchList = writeWatchList(workDir, watchListEntries);
    const pages = [
      pageEntry({
        entry: 'Healthy Source',
        url: healthyUrl,
        links: [linkEntry(healthyLink, '2026-12-20')],
      }),
      pageEntry({
        entry: 'Unreadable Source',
        url: unreadableUrl,
        unreadable: true,
        links: [linkEntry(unreadableLink, '2026-12-20')],
      }),
    ];

    // Scan layer: unreadable content is skipped and its links are never followed.
    const scan = boundedScan({
      watchList: watchEntriesForScan(watchListEntries),
      pages,
      settings: SETTINGS,
      robotsByUrl: {
        [healthyUrl]: ALLOW_ROBOTS,
        [unreadableUrl]: ALLOW_ROBOTS,
      },
    });
    assert.ok(
      !scan.checked.some((entry) => entry.url === unreadableUrl),
      'unreadable source must not be marked checked',
    );
    assert.ok(
      !scan.examined.some((entry) => entry.url === unreadableLink),
      'links from unreadable content are never examined',
    );
    const unreadableSkip = scan.skipped.find((entry) => entry.url === unreadableUrl);
    assert.ok(unreadableSkip, 'unreadable source is listed as skipped');
    assert.match(
      `${unreadableSkip.reason} ${unreadableSkip.status}`,
      /unread|read|parse|decode|malformed/i,
      'unreadable skip reason identifies unreadable content',
    );
    assert.equal(
      scan.passCountBySource['Unreadable Source'] ?? 0,
      0,
      'unreadable source receives no scan pass',
    );
    assert.deepEqual(
      scan.examined.map((entry) => entry.url),
      [healthyLink],
      'healthy source still scans while the unreadable source is skipped',
    );

    // CLI run: the coverage note names the unreadable source as skipped/unreadable.
    const healthyItem = eligibleItem({ title: 'Healthy source item', sourceUrl: healthyLink });
    const candidates = writeCandidates(workDir, {
      items: [healthyItem],
      pages,
      sourceStatuses: [
        sourceStatusEntry({ entry: 'Healthy Source', url: healthyUrl, status: 'checked' }),
        sourceStatusEntry({ entry: 'Unreadable Source', url: unreadableUrl, status: 'checked' }),
      ],
    });
    const result = runFinalize({ candidates, date: '2026-12-23', watchList, outDir });
    assertSuccess(result, 'finalize with unreadable source');
    const digest = readDigest(outDir, '2026-12-23');
    const note = coverageNoteOf(digest);
    const unreadableLine = note.split('\n').find((line) => line.includes(unreadableUrl));
    assert.ok(unreadableLine, 'coverage note names the unreadable source URL');
    assert.match(
      unreadableLine,
      /unread|read|parse|decode|malformed/i,
      'coverage note records the source as unreadable/skipped',
    );
    assert.ok(
      !coverageList(note, 'Sources checked').includes(unreadableUrl),
      'unreadable source is not reported as checked in the coverage note',
    );
    assert.ok(digest.includes(healthyItem.title), 'other sources continue and report items');
    assert.ok(!digest.includes(unreadableLink), 'unreadable content links are never followed');
    const state = readState(outDir);
    assert.equal(state.runs[0].counts.checked, 1, 'only the healthy source is counted checked');
    assert.ok(
      state.runs[0].counts.skipped + state.runs[0].counts.failed >= 1,
      'unreadable source is counted as skipped or failed',
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('coverage note states checked, skipped, failed and cut-by-cap sources and per-aspect statuses', () => {
  const { workDir, outDir } = makeWorkdir();
  try {
    const checkedUrl = 'https://checked.example.com/releases';
    const restrictedUrl = 'https://restricted.example.com/releases';
    const failedUrl = 'https://failed.example.com/releases';
    const linkUrls = Array.from(
      { length: 7 },
      (_, index) => `https://checked.example.com/releases/item-${index + 1}`,
    );
    const links = linkUrls.map((url, index) =>
      linkEntry(url, `2026-12-${String(10 + index).padStart(2, '0')}`),
    );
    const watchList = writeWatchList(workDir, [
      { entry: 'Checked Source', pages: [checkedUrl] },
      { entry: 'Restricted Source', pages: [restrictedUrl] },
      { entry: 'Failed Source', pages: [failedUrl] },
    ]);
    const item = eligibleItem({
      title: 'Integrated coverage item',
      aspects: ['capabilities'],
      sourceUrl: linkUrls[6],
    });
    const candidates = writeCandidates(workDir, {
      items: [item],
      pages: [
        pageEntry({ entry: 'Checked Source', url: checkedUrl, links }),
        pageEntry({
          entry: 'Restricted Source',
          url: restrictedUrl,
          links: [linkEntry('https://restricted.example.com/releases/v1', '2026-12-20')],
        }),
      ],
      sourceStatuses: [
        sourceStatusEntry({ entry: 'Checked Source', url: checkedUrl, status: 'checked' }),
        sourceStatusEntry({
          entry: 'Restricted Source',
          url: restrictedUrl,
          status: 'restricted',
          robots: DISALLOW_ROBOTS,
        }),
        sourceStatusEntry({ entry: 'Failed Source', url: failedUrl, status: 'failed' }),
      ],
    });
    const result = runFinalize({ candidates, date: '2026-12-23', watchList, outDir });
    assertSuccess(result, 'finalize with checked/skipped/failed/cut-by-cap sources');
    const digest = readDigest(outDir, '2026-12-23');
    const note = coverageNoteOf(digest);

    // Four source categories are each labelled and populated.
    for (const label of ['Sources checked', 'Skipped sources', 'Failed sources', 'Sources cut by cap']) {
      assert.match(
        note,
        new RegExp(`^${escapeRegex(label)}\\s*\\(`, 'm'),
        `coverage note must carry the "${label}" list`,
      );
    }
    assert.ok(
      coverageList(note, 'Sources checked').includes(checkedUrl),
      'checked source is named under sources checked',
    );
    const skippedList = coverageList(note, 'Skipped sources');
    assert.ok(skippedList.includes(restrictedUrl), 'restricted source is named under skipped sources');
    assert.match(skippedList, /robot|restrict|disallow/i, 'skipped source reason identifies restriction');
    const failedList = coverageList(note, 'Failed sources');
    assert.ok(failedList.includes(failedUrl), 'failed source is named under failed sources');
    assert.match(failedList, /fail/i, 'failed source reason identifies failure');
    const cutList = coverageList(note, 'Sources cut by cap');
    // Newest-first keeps item-7..item-3; the two oldest links (item-1, item-2) are cut.
    assert.ok(cutList.includes(linkUrls[0]), 'cut-by-cap list names the oldest cut link');
    assert.ok(cutList.includes(linkUrls[1]), 'cut-by-cap list names the second cut link');
    assert.match(cutList, /cap/i, 'cut-by-cap entries state they were cut by a cap');
    assert.ok(!cutList.includes(linkUrls[6]), 'examined links are not listed as cut by cap');

    assert.match(note, /Applied caps:/, 'coverage note discloses applied caps');
    assert.match(note, /links per source 5/, 'links-per-source cap is disclosed');
    assert.match(note, /examined items per run 40/, 'examined-items cap is disclosed');
    assert.match(note, /full item cap 40/, 'full-item cap is disclosed');
    assert.match(note, /shortlist size 5/, 'shortlist-size cap is disclosed');
    assert.match(note, /direction statements 5/, 'direction-statement cap is disclosed');

    // Per-aspect coverage statuses use the full labels and a valid status each.
    const statuses = [];
    for (const label of Object.values(ASPECT_LABELS)) {
      const entry = aspectStatus(note, label);
      assert.ok(entry, `coverage note must state a status for aspect "${label}"`);
      assert.ok(
        ['covered', 'partial', 'missing'].includes(entry.status),
        `status for "${label}" must be covered/partial/missing, got ${entry.status}`,
      );
      statuses.push(entry.status);
    }
    assert.ok(
      statuses.includes('partial'),
      'a run with skipped/failed/cut-by-cap sources marks affected aspect coverage partial',
    );
    assert.ok(digest.includes(item.title), 'reported item appears in the digest');
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('discloses the full item cap and names and counts the unreported remainder', () => {
  const { workDir, outDir } = makeWorkdir();
  try {
    const sourceUrl = 'https://selection.example.com/releases';
    const linkUrl = 'https://selection.example.com/releases/v1';
    const watchList = writeWatchList(workDir, [{ entry: 'Selection Source', pages: [sourceUrl] }]);
    const items = Array.from({ length: 45 }, (_, index) =>
      eligibleItem({
        title: ideaTitle(index),
        aspects: ['capabilities'],
        sourceUrl: `https://selection.example.com/idea/${letterSuffix(index)}`,
      }),
    );
    const candidates = writeCandidates(workDir, {
      items,
      pages: [
        pageEntry({
          entry: 'Selection Source',
          url: sourceUrl,
          links: [linkEntry(linkUrl, '2026-12-20')],
        }),
      ],
      sourceStatuses: [
        sourceStatusEntry({ entry: 'Selection Source', url: sourceUrl, status: 'checked' }),
      ],
    });
    const result = runFinalize({ candidates, date: '2026-12-23', watchList, outDir });
    assertSuccess(result, 'finalize with 45 eligible items');
    const digest = readDigest(outDir, '2026-12-23');

    const fullSection = sectionBetween(digest, '## Full item list', '## What’s shifting');
    for (let index = 0; index < 40; index += 1) {
      assert.ok(
        fullSection.includes(ideaTitle(index)),
        `full item list includes reported eligible item ${index}`,
      );
    }
    for (let index = 40; index < 45; index += 1) {
      assert.ok(
        !fullSection.includes(ideaTitle(index)),
        `item selection stops at the full item cap of 40 (unreported item ${index})`,
      );
    }

    const note = coverageNoteOf(digest);
    assert.match(note, /full item cap/i, 'coverage note discloses the applied full item cap');
    assert.match(note, /\b40\b/, 'coverage note states the full item cap value 40');
    const remainderLines = note
      .split('\n')
      .filter((line) => /unreport|not reported|unselected|remainder/i.test(line));
    assert.ok(remainderLines.length > 0, 'coverage note discloses the unreported remainder');
    const remainderText = remainderLines.join('\n');
    assert.match(
      remainderText,
      /(?:^|\D)5(?:\D|$)/,
      'coverage note states the count of unreported items (5)',
    );
    for (let index = 40; index < 45; index += 1) {
      assert.ok(
        remainderText.includes(ideaTitle(index)),
        `coverage note names unreported item "${ideaTitle(index)}"`,
      );
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('marks aspects cut by the full item cap partial and never covered beyond the cap', () => {
  const { workDir, outDir } = makeWorkdir();
  try {
    const sourceUrl = 'https://aspect-cap.example.com/releases';
    const linkUrl = 'https://aspect-cap.example.com/releases/v1';
    const watchList = writeWatchList(workDir, [{ entry: 'Aspect Source', pages: [sourceUrl] }]);
    // Indices 0-9 capabilities, 10-24 protocols, 25-39 ecosystem (all reported),
    // indices 40-44 capabilities (cut by the full item cap of 40).
    const aspectFor = (index) => {
      if (index < 10) return 'capabilities';
      if (index < 25) return 'protocols';
      if (index < 40) return 'ecosystem';
      return 'capabilities';
    };
    const items = Array.from({ length: 45 }, (_, index) =>
      eligibleItem({
        title: ideaTitle(index),
        aspects: [aspectFor(index)],
        sourceUrl: `https://aspect-cap.example.com/idea/${letterSuffix(index)}`,
      }),
    );
    const candidates = writeCandidates(workDir, {
      items,
      pages: [
        pageEntry({
          entry: 'Aspect Source',
          url: sourceUrl,
          links: [linkEntry(linkUrl, '2026-12-20')],
        }),
      ],
      sourceStatuses: [
        sourceStatusEntry({ entry: 'Aspect Source', url: sourceUrl, status: 'checked' }),
      ],
    });
    const result = runFinalize({ candidates, date: '2026-12-23', watchList, outDir });
    assertSuccess(result, 'finalize with capped aspects');
    const digest = readDigest(outDir, '2026-12-23');
    const note = coverageNoteOf(digest);

    const capabilities = aspectStatus(note, ASPECT_LABELS.capabilities);
    assert.ok(capabilities, 'coverage note states capabilities coverage');
    assert.equal(
      capabilities.status,
      'partial',
      'an aspect cut by the full item cap is reported partial, not covered',
    );
    assert.match(
      capabilities.line,
      /cap|cut|unreport|remainder/i,
      'capabilities partial reason identifies the full item cap cause',
    );
    assert.doesNotMatch(
      note,
      /Capabilities and features\s*:\s*covered/i,
      'no aspect is claimed covered beyond the full item cap',
    );

    const protocols = aspectStatus(note, ASPECT_LABELS.protocols);
    assert.ok(protocols, 'coverage note states protocols coverage');
    assert.equal(protocols.status, 'covered', 'an aspect with items and no cap cut remains covered');
    const ecosystem = aspectStatus(note, ASPECT_LABELS.ecosystem);
    assert.ok(ecosystem, 'coverage note states ecosystem coverage');
    assert.equal(ecosystem.status, 'covered', 'an unaffected covered aspect remains covered');
    const extensibility = aspectStatus(note, ASPECT_LABELS.extensibility);
    assert.ok(extensibility, 'coverage note states extensibility coverage');
    assert.equal(extensibility.status, 'missing', 'an aspect with no items and no cap effect is missing');
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('artifact .gitignore ignores seen-items.md and not a stale harness-radar-seen-items.md name', () => {
  const gitignorePath = path.join(ROOT, '.gitignore');
  assert.ok(existsSync(gitignorePath), 'artifact root must contain .gitignore');
  const raw = readFileSync(gitignorePath, 'utf8');
  const patterns = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));
  assert.ok(
    patterns.some((pattern) => /^(?:\/|\*\*\/)?seen-items\.md$/.test(pattern)),
    'artifact .gitignore must ignore the actual seen-items.md output file',
  );
  assert.ok(
    !raw.includes('harness-radar-seen-items.md'),
    'artifact .gitignore must not name the non-existent harness-radar-seen-items.md file',
  );
});
