// Acceptance checks for scripts/lib/scan.mjs (bounded, single-pass scanning).
//
// Input shape (pinned by the Plan's module interface):
//   pages = [{entry, url, date, requiresAuth, links: [{url, date, requiresAuth}]}]
//   robotsByUrl = { [sourcePageUrl]: {status, body} }   // robots.txt fetch result per source
// A configured source that is absent from `pages` is a failed fetch; it is skipped
// for the run and reported in `skipped`, while other sources continue.
// `examined` entries are the followed link items ({url, date, ...}), ordered
// newest-first; `unexamined` is {count, urls} naming the remainder left by a cap.
import test from 'node:test';
import assert from 'node:assert/strict';

import { planScan, boundedScan } from '../scripts/lib/scan.mjs';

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

const ALLOW = { status: 200, body: 'User-agent: *\nAllow: /\n' };
const DISALLOW = { status: 200, body: 'User-agent: *\nDisallow: /\n' };

function watchEntry(entry, url) {
  return { entry, harness: entry, pages: [url], note: '' };
}

function link(url, date, requiresAuth = false) {
  return { url, date, requiresAuth };
}

function page(entry, url, date, links = [], requiresAuth = false) {
  return { entry, url, date, requiresAuth, links };
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return Object.values(value);
  return [];
}

function urlOf(raw) {
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object') {
    return raw.url ?? raw.link ?? raw.pageUrl ?? raw.href;
  }
  return undefined;
}

function urlsOf(collection) {
  return asArray(collection).map(urlOf).filter(Boolean);
}

function dateOf(entry) {
  if (!entry || typeof entry !== 'object') return undefined;
  return entry.date ?? entry.published ?? entry.publishedDate;
}

function asDateString(entry) {
  const d = dateOf(entry);
  if (d instanceof Date) return d.toISOString().slice(0, 10);
  return d;
}

function skippedUrl(entry) {
  return urlOf(entry);
}

function skippedReason(entry) {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object') {
    const base = [entry.reason, entry.status, entry.error, entry.message, entry.note]
      .filter(Boolean)
      .join(' ');
    return base || JSON.stringify(entry);
  }
  return String(entry ?? '');
}

function getPassCount(passCountBySource, key) {
  if (passCountBySource == null) return undefined;
  if (Array.isArray(passCountBySource)) {
    const hit = passCountBySource.find(
      (x) =>
        x === key ||
        (x && typeof x === 'object' && (x.entry === key || x.url === key || x.source === key || x.key === key)),
    );
    if (hit && typeof hit === 'object') return hit.count ?? hit.passes ?? hit.passCount ?? hit.n;
    if (typeof hit === 'number') return hit;
    return undefined;
  }
  if (typeof passCountBySource === 'object') {
    if (Object.prototype.hasOwnProperty.call(passCountBySource, key)) {
      const v = passCountBySource[key];
      return typeof v === 'number' ? v : (v && (v.count ?? v.passes ?? v.passCount));
    }
  }
  return undefined;
}

function passCountFor(scan, entry, url) {
  const direct = getPassCount(scan.passCountBySource, entry);
  if (direct !== undefined) return direct;
  return getPassCount(scan.passCountBySource, url);
}

function dateForIndex(index) {
  // 2026-11-01 + index days
  return new Date(Date.UTC(2026, 10, 1) + index * 86400000).toISOString().slice(0, 10);
}

test('scans each configured source once', () => {
  const watchList = [
    watchEntry('Harness A', 'https://a.example.com/releases'),
    watchEntry('Harness B', 'https://b.example.com/changelog'),
  ];
  const pages = [
    page('Harness A', 'https://a.example.com/releases', '2026-12-20', [
      link('https://a.example.com/releases/v2', '2026-12-20'),
      link('https://a.example.com/releases/v3', '2026-12-21'),
      link('https://a.example.com/docs/start', '2026-12-18'),
    ]),
    page('Harness B', 'https://b.example.com/changelog', '2026-12-19', [
      link('https://b.example.com/changelog/2026-12', '2026-12-19'),
    ]),
  ];
  const robotsByUrl = {
    'https://a.example.com/releases': ALLOW,
    'https://b.example.com/changelog': ALLOW,
  };

  const planned = planScan({ watchList, settings: SETTINGS });
  assert.ok(Array.isArray(planned.sources), 'planScan must return a sources array');
  assert.equal(planned.caps.linksPerSource, 5);
  assert.equal(planned.caps.examinedItemsPerRun, 40);
  assert.equal(planned.caps.fullItemCap, 40);
  assert.equal(planned.caps.shortlistSize, 5);
  assert.equal(planned.caps.directionStatementCap, 5);
  assert.deepEqual(
    urlsOf(planned.sources).sort(),
    ['https://a.example.com/releases', 'https://b.example.com/changelog'],
    'planScan sources must be exactly the configured public source pages',
  );

  const scan = boundedScan({ watchList, pages, settings: SETTINGS, robotsByUrl });
  assert.equal(
    passCountFor(scan, 'Harness A', 'https://a.example.com/releases'),
    1,
    'Harness A must be scanned exactly once',
  );
  assert.equal(
    passCountFor(scan, 'Harness B', 'https://b.example.com/changelog'),
    1,
    'Harness B must be scanned exactly once',
  );

  const examinedUrls = urlsOf(scan.examined);
  assert.equal(examinedUrls.length, 4, 'all four dated links from the two sources must be examined');
  for (const expected of [
    'https://a.example.com/releases/v2',
    'https://a.example.com/releases/v3',
    'https://a.example.com/docs/start',
    'https://b.example.com/changelog/2026-12',
  ]) {
    assert.ok(examinedUrls.includes(expected), `expected link to be examined: ${expected}`);
  }
});

test('follows at most the fixture five-link cap per source', () => {
  const sourceUrl = 'https://a.example.com/releases';
  const linkUrls = Array.from({ length: 8 }, (_, i) => `https://a.example.com/releases/item-${i + 1}`);
  const links = linkUrls.map((url, i) => link(url, dateForIndex(i)));
  const watchList = [watchEntry('Harness A', sourceUrl)];
  const pages = [page('Harness A', sourceUrl, '2026-12-20', links)];
  const robotsByUrl = { [sourceUrl]: ALLOW };

  const scan = boundedScan({ watchList, pages, settings: SETTINGS, robotsByUrl });
  const examinedUrls = urlsOf(scan.examined);
  assert.equal(examinedUrls.length, 5, 'at most five links may be followed per source with the fixture cap');
  assert.ok(
    examinedUrls.every((u) => linkUrls.includes(u)),
    'examined items must be links from the configured source',
  );

  const unexaminedUrls = asArray(scan.unexamined?.urls);
  assert.equal(
    unexaminedUrls.length,
    3,
    'the three links not followed by the link cap must be named as the unexamined remainder',
  );
  assert.equal(scan.unexamined.count, 3);
  const union = new Set([...examinedUrls, ...unexaminedUrls]);
  assert.equal(union.size, 8, 'examined plus unexamined must account for all eight links');
  assert.equal(
    examinedUrls.filter((u) => unexaminedUrls.includes(u)).length,
    0,
    'examined and unexamined links must not overlap',
  );

  const capsJson = JSON.stringify(scan.appliedCaps ?? {});
  assert.match(capsJson, /5/, 'appliedCaps must disclose the applied links-per-source cap value');
  assert.match(capsJson, /link/i, 'appliedCaps must identify the link cap');
});

test('orders dated content newest-first', () => {
  const watchList = [
    watchEntry('Harness A', 'https://a.example.com/releases'),
    watchEntry('Harness B', 'https://b.example.com/changelog'),
  ];
  const pages = [
    page('Harness A', 'https://a.example.com/releases', '2026-12-20', [
      link('https://a.example.com/releases/old', '2026-12-18'),
      link('https://a.example.com/releases/new', '2026-12-22'),
    ]),
    page('Harness B', 'https://b.example.com/changelog', '2026-12-19', [
      link('https://b.example.com/changelog/old', '2026-12-10'),
      link('https://b.example.com/changelog/new', '2026-12-23'),
    ]),
  ];
  const robotsByUrl = {
    'https://a.example.com/releases': ALLOW,
    'https://b.example.com/changelog': ALLOW,
  };

  const scan = boundedScan({ watchList, pages, settings: SETTINGS, robotsByUrl });
  const examined = asArray(scan.examined);
  assert.equal(examined.length, 4);
  const dates = examined.map((entry) => asDateString(entry));
  assert.ok(
    dates.every((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)),
    `examined entries must carry their dates, got: ${JSON.stringify(dates)}`,
  );
  assert.deepEqual(
    dates,
    ['2026-12-23', '2026-12-22', '2026-12-18', '2026-12-10'],
    'dated content must be ordered newest-first across sources',
  );
});

test('stops at the fixture cap of forty examined items and names the unexamined remainder', () => {
  const sourceCount = 9;
  const linksPer = 5;
  const watchList = [];
  const pages = [];
  const robotsByUrl = {};
  const dateByUrl = new Map();
  let index = 0;
  // 2026-11-01 .. (45 items, oldest first as index grows)
  for (let s = 0; s < sourceCount; s += 1) {
    const entry = `Harness ${s}`;
    const sourceUrl = `https://h${s}.example.com/releases`;
    watchList.push(watchEntry(entry, sourceUrl));
    robotsByUrl[sourceUrl] = ALLOW;
    const links = [];
    for (let j = 0; j < linksPer; j += 1) {
      const url = `https://h${s}.example.com/releases/item-${j}`;
      const date = dateForIndex(index);
      index += 1;
      dateByUrl.set(url, date);
      links.push(link(url, date));
    }
    pages.push(page(entry, sourceUrl, '2026-12-20', links));
  }

  const scan = boundedScan({ watchList, pages, settings: SETTINGS, robotsByUrl });
  const examinedUrls = urlsOf(scan.examined);
  assert.equal(examinedUrls.length, 40, 'examined items must stop at the fixture cap of 40');
  assert.equal(scan.unexamined.count, 5, 'the five items cut by the cap must be counted');
  const unexaminedUrls = asArray(scan.unexamined?.urls);
  assert.equal(unexaminedUrls.length, 5, 'the unexamined remainder must be named by URL');
  assert.equal(new Set(examinedUrls).size, 40, 'examined items must be unique');
  const all = new Set([...examinedUrls, ...unexaminedUrls]);
  assert.equal(all.size, 45, 'examined plus unexamined must account for all 45 eligible links');

  // Newest-first order: the oldest five are the unexamined remainder.
  const examinedDates = examinedUrls.map((u) => dateByUrl.get(u)).sort();
  const unexaminedDates = unexaminedUrls.map((u) => dateByUrl.get(u)).sort();
  assert.ok(
    examinedDates[0] >= unexaminedDates[unexaminedDates.length - 1],
    'the cap must cut the oldest items after newest-first ordering',
  );

  const capsJson = JSON.stringify(scan.appliedCaps ?? {});
  assert.match(capsJson, /40/, 'appliedCaps must disclose the applied examined-items cap value');
  assert.match(capsJson, /examin/i, 'appliedCaps must identify the examined-items cap');
});

test('never scans pages requiring authentication', () => {
  const watchList = [
    watchEntry('Harness A', 'https://a.example.com/members/releases'),
    watchEntry('Harness B', 'https://b.example.com/releases'),
  ];
  const pages = [
    page(
      'Harness A',
      'https://a.example.com/members/releases',
      '2026-12-20',
      [link('https://a.example.com/members/releases/v2', '2026-12-20')],
      true, // requires auth
    ),
    page('Harness B', 'https://b.example.com/releases', '2026-12-21', [
      link('https://b.example.com/releases/public', '2026-12-21'),
      link('https://b.example.com/members/secret', '2026-12-20', true),
    ]),
  ];
  const robotsByUrl = {
    'https://a.example.com/members/releases': ALLOW,
    'https://b.example.com/releases': ALLOW,
  };

  const scan = boundedScan({ watchList, pages, settings: SETTINGS, robotsByUrl });
  const examinedUrls = urlsOf(scan.examined);
  assert.ok(
    !examinedUrls.includes('https://a.example.com/members/releases'),
    'an auth-required source page must never be examined',
  );
  assert.ok(
    !examinedUrls.includes('https://a.example.com/members/releases/v2'),
    'links from an auth-required source must never be fetched',
  );
  assert.ok(
    !examinedUrls.includes('https://b.example.com/members/secret'),
    'an auth-required link must never be examined',
  );
  assert.deepEqual(
    examinedUrls,
    ['https://b.example.com/releases/public'],
    'only the public page link may be examined',
  );

  const skippedUrls = urlsOf(scan.skipped);
  assert.ok(
    skippedUrls.includes('https://a.example.com/members/releases'),
    'the auth-required source must be reported as skipped',
  );
  const authSkip = asArray(scan.skipped).find(
    (entry) => skippedUrl(entry) === 'https://a.example.com/members/releases',
  );
  assert.match(
    skippedReason(authSkip),
    /auth|login|sign.?in|credential|401/i,
    'skip reason should identify the authentication requirement',
  );
});

test('skips failed or restricted sources while others continue', () => {
  const watchList = [
    watchEntry('Harness A', 'https://a.example.com/releases'), // failed: absent from pages
    watchEntry('Harness B', 'https://b.example.com/releases'), // restricted by robots
    watchEntry('Harness C', 'https://c.example.com/releases'), // healthy
  ];
  const pages = [
    page('Harness B', 'https://b.example.com/releases', '2026-12-20', [
      link('https://b.example.com/releases/v1', '2026-12-20'),
    ]),
    page('Harness C', 'https://c.example.com/releases', '2026-12-21', [
      link('https://c.example.com/releases/v2', '2026-12-21'),
      link('https://c.example.com/releases/v3', '2026-12-22'),
    ]),
  ];
  const robotsByUrl = {
    'https://a.example.com/releases': ALLOW,
    'https://b.example.com/releases': DISALLOW,
    'https://c.example.com/releases': ALLOW,
  };

  const scan = boundedScan({ watchList, pages, settings: SETTINGS, robotsByUrl });
  const examinedUrls = urlsOf(scan.examined);
  assert.deepEqual(
    examinedUrls.sort(),
    ['https://c.example.com/releases/v2', 'https://c.example.com/releases/v3'],
    'healthy sources continue while failed/restricted sources are skipped',
  );

  const skipped = asArray(scan.skipped);
  const skippedUrls = skipped.map(skippedUrl);
  assert.ok(
    skippedUrls.includes('https://b.example.com/releases'),
    'robots-restricted source must be listed as skipped',
  );
  assert.ok(
    skippedUrls.includes('https://a.example.com/releases'),
    'failed source must be listed as skipped',
  );
  const restricted = skipped.find((e) => skippedUrl(e) === 'https://b.example.com/releases');
  assert.match(skippedReason(restricted), /robot|restrict|disallow|access/i);
  const failed = skipped.find((e) => skippedUrl(e) === 'https://a.example.com/releases');
  assert.match(skippedReason(failed), /fail|unavail|missing|error|fetch|absent/i);

  assert.equal(
    passCountFor(scan, 'Harness C', 'https://c.example.com/releases'),
    1,
    'the healthy source is scanned once',
  );
});

test('new watch-list entry is included next run and removed entry is not scanned', () => {
  const baseWatchList = [watchEntry('Harness A', 'https://a.example.com/releases')];
  const addedWatchList = [
    ...baseWatchList,
    watchEntry('Harness D', 'https://d.example.com/releases'),
  ];
  const removedWatchList = [watchEntry('Harness D', 'https://d.example.com/releases')];

  const basePlan = planScan({ watchList: baseWatchList, settings: SETTINGS });
  const addedPlan = planScan({ watchList: addedWatchList, settings: SETTINGS });
  const removedPlan = planScan({ watchList: removedWatchList, settings: SETTINGS });

  assert.ok(!urlsOf(basePlan.sources).includes('https://d.example.com/releases'));
  assert.ok(
    urlsOf(addedPlan.sources).includes('https://d.example.com/releases'),
    'a new watch-list entry must be included in configured sources on the next run',
  );
  assert.ok(
    !urlsOf(removedPlan.sources).includes('https://a.example.com/releases'),
    'a removed watch-list entry must not be a configured source',
  );

  const aPage = page('Harness A', 'https://a.example.com/releases', '2026-12-20', [
    link('https://a.example.com/releases/v2', '2026-12-20'),
  ]);
  const dPage = page('Harness D', 'https://d.example.com/releases', '2026-12-21', [
    link('https://d.example.com/releases/v1', '2026-12-21'),
  ]);
  const robotsByUrl = {
    'https://a.example.com/releases': ALLOW,
    'https://d.example.com/releases': ALLOW,
  };

  const addedScan = boundedScan({
    watchList: addedWatchList,
    pages: [aPage, dPage],
    settings: SETTINGS,
    robotsByUrl,
  });
  assert.ok(
    urlsOf(addedScan.examined).includes('https://d.example.com/releases/v1'),
    'links from a newly added watch-list entry must be scanned on the next run',
  );

  const removedScan = boundedScan({
    watchList: removedWatchList,
    pages: [aPage, dPage],
    settings: SETTINGS,
    robotsByUrl,
  });
  const removedExamined = urlsOf(removedScan.examined);
  assert.deepEqual(
    removedExamined,
    ['https://d.example.com/releases/v1'],
    'a removed watch-list entry must not be scanned even if page data is present',
  );
  assert.notEqual(
    passCountFor(removedScan, 'Harness A', 'https://a.example.com/releases'),
    1,
    'the removed entry must not receive a scan pass',
  );
});
