// Acceptance checks for scripts/lib/merge.mjs (RU-10 identity, merge, change labels, event history).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
  normalizeIdea,
  ideaKey,
  mergeItems,
  changeLabel,
  applyRun,
} from '../scripts/lib/merge.mjs';

function emptyState() {
  return { version: 1, updatedAt: null, lastSuccessfulRun: null, runs: [], items: {} };
}

function cand(opts = {}) {
  const title = opts.title ?? 'Feature X';
  const host = opts.host ?? 'a.example.com';
  const sources = opts.sources ?? [{ url: `https://${host}/releases/x`, role: 'primary' }];
  const item = {
    kind: opts.kind ?? 'feature',
    title,
    description: opts.description ?? `Description of ${title}.`,
    valueRationale: opts.valueRationale ?? `Why ${title} is valuable.`,
    scores: opts.scores ?? { novelty: 2, usefulness: 2, evidence: 2 },
    aspects: opts.aspects ?? ['capabilities'],
    status: opts.status ?? 'shipped',
    sources,
  };
  if (opts.ideaKey !== undefined) item.ideaKey = opts.ideaKey;
  return item;
}

function storedFrom(candidate, extra = {}) {
  return {
    id: ideaKey(candidate),
    title: candidate.title,
    description: candidate.description,
    valueRationale: candidate.valueRationale,
    aspects: [...candidate.aspects],
    status: candidate.status,
    change: 'new',
    sources: candidate.sources.map((s) => ({ ...s })),
    firstSeen: '2026-12-09',
    lastSeen: '2026-12-09',
    eventHistory: [
      {
        date: '2026-12-09',
        status: candidate.status,
        change: 'new',
        sources: candidate.sources.map((s) => ({ ...s })),
      },
    ],
    ...extra,
  };
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return Object.values(value);
  return [];
}

function titlesOf(list) {
  return asArray(list).map((it) => (typeof it === 'string' ? it : it.title));
}

function toItemsMap(nextItems) {
  if (nextItems && !Array.isArray(nextItems) && typeof nextItems === 'object') {
    const values = Object.values(nextItems);
    if (values.length === 0 || values.every((v) => v && typeof v === 'object')) {
      return { ...nextItems };
    }
  }
  const map = {};
  for (const it of asArray(nextItems)) {
    const id = it.id ?? it.ideaKey ?? it.key;
    if (id !== undefined) map[String(id)] = it;
  }
  return map;
}

function advanceState(state, run, date) {
  const items = toItemsMap(run.nextItems);
  const reportItems = asArray(run.reportItems);
  const runs = [
    ...asArray(state.runs),
    {
      date,
      window: {
        firstRun: false,
        startDate: date,
        endDate: date,
        capDays: 28,
        capped: false,
        uncoveredInterval: null,
      },
      counts: {
        checked: 0,
        skipped: 0,
        failed: 0,
        cutByCap: 0,
        reported: reportItems.length,
      },
    },
  ];
  return {
    ...state,
    version: 1,
    updatedAt: `${date}T00:00:00.000Z`,
    lastSuccessfulRun: date,
    runs,
    items,
  };
}

function singleByTitle(nextItems, title) {
  return asArray(toItemsMap(nextItems) && Object.values(toItemsMap(nextItems))).find(
    (it) => it && it.title === title,
  );
}

function sourcesUrls(item) {
  return (item.sources ?? []).map((s) => (typeof s === 'string' ? s : s.url));
}

test('derives idea key from normalized title and primary source host', () => {
  assert.equal(
    normalizeIdea('  New: "Plugin" (Beta)!  '),
    'new plugin beta',
    'normalizeIdea lowercases, strips punctuation and collapses whitespace',
  );
  assert.equal(normalizeIdea('NEW   plugin   beta'), 'new plugin beta');

  const item = cand({
    title: 'New: "Plugin" (Beta)!',
    host: 'docs.example.com',
    sources: [
      { url: 'https://docs.example.com/releases/v1', role: 'primary' },
      { url: 'https://news.other.example/post', role: 'secondary' },
    ],
  });
  const expected = createHash('sha256')
    .update(`${normalizeIdea(item.title)}|docs.example.com`)
    .digest('hex')
    .slice(0, 12);
  const key = ideaKey(item);
  assert.equal(key, expected, 'ideaKey must be first 12 lowercase hex of sha256(normalized title|primary host)');
  assert.match(key, /^[0-9a-f]{12}$/);

  const variant = cand({
    title: '  new: "plugin" (beta)! ',
    host: 'docs.example.com',
    sources: [
      { url: 'https://docs.example.com/releases/v2', role: 'primary' },
      { url: 'https://news.other.example/other', role: 'secondary' },
    ],
  });
  assert.equal(ideaKey(variant), key, 'normalized title and primary host derive the same key');
});

test('uses explicit ideaKey when present', () => {
  const item = cand({ title: 'Anything At All', host: 'x.example.com', ideaKey: 'custom-key-123' });
  assert.equal(ideaKey(item), 'custom-key-123', 'explicit ideaKey must be used verbatim');

  const again = cand({ title: 'Different Title', host: 'y.example.com', ideaKey: 'custom-key-123' });
  assert.equal(ideaKey(again), 'custom-key-123');
});

test('merges same idea across sources into one record with all sources and aspect union', () => {
  const primaryDescription = 'Primary description of the shared capability.';
  const itemA = cand({
    title: 'Shared Capability',
    host: 'a.example.com',
    aspects: ['capabilities'],
    description: primaryDescription,
    valueRationale: 'Primary rationale.',
    ideaKey: 'shared-idea-1',
    sources: [{ url: 'https://a.example.com/releases/shared', role: 'primary' }],
  });
  const itemB = cand({
    title: 'Shared Capability',
    host: 'b.example.com',
    aspects: ['protocols', 'capabilities'],
    description: 'Secondary description from another source.',
    valueRationale: 'Secondary rationale.',
    ideaKey: 'shared-idea-1',
    sources: [{ url: 'https://b.example.com/blog/shared', role: 'secondary' }],
  });

  const merged = mergeItems([itemA, itemB]);
  assert.ok(Array.isArray(merged), 'mergeItems must return an array');
  assert.equal(merged.length, 1, 'candidates sharing an idea key are one idea');
  const record = merged[0];
  const urls = sourcesUrls(record).sort();
  assert.deepEqual(
    urls,
    ['https://a.example.com/releases/shared', 'https://b.example.com/blog/shared'],
    'merged record must list all sources',
  );
  assert.deepEqual(
    [...record.aspects].sort(),
    ['capabilities', 'protocols'],
    'merged record aspect tags must be the union of the tags',
  );
  assert.equal(
    record.description,
    primaryDescription,
    'description must be taken from a primary source when one is present',
  );
});

test('same normalized title on different hosts are distinct ideas', () => {
  const itemA = cand({ title: 'Cross Host Idea', host: 'a.example.com' });
  const itemB = cand({ title: 'Cross Host Idea', host: 'b.example.com' });
  assert.notEqual(ideaKey(itemA), ideaKey(itemB), 'same title on different hosts must derive distinct keys');
  const merged = mergeItems([itemA, itemB]);
  assert.equal(merged.length, 2, 'same normalized title on different hosts are distinct ideas');
  const urls = merged.map((it) => sourcesUrls(it)[0]).sort();
  assert.deepEqual(urls, ['https://a.example.com/releases/x', 'https://b.example.com/releases/x']);
});

test('explicit ideaKey merges unrelated titles', () => {
  const itemA = cand({
    title: 'Alpha Feature',
    host: 'a.example.com',
    ideaKey: 'merged-key-77',
    sources: [{ url: 'https://a.example.com/releases/alpha', role: 'primary' }],
  });
  const itemB = cand({
    title: 'Completely Unrelated Wording',
    host: 'b.example.com',
    ideaKey: 'merged-key-77',
    sources: [{ url: 'https://b.example.com/blog/other', role: 'secondary' }],
  });
  const merged = mergeItems([itemA, itemB]);
  assert.equal(merged.length, 1, 'explicit ideaKey merges otherwise unrelated titles');
  assert.deepEqual(
    sourcesUrls(merged[0]).sort(),
    ['https://a.example.com/releases/alpha', 'https://b.example.com/blog/other'],
  );
});

test('labels first appearance new, substantive change changed, status change follow-up', () => {
  const base = cand({
    title: 'Tracked Feature',
    host: 'a.example.com',
    status: 'announced',
    description: 'Original description.',
    valueRationale: 'Original rationale.',
  });
  const prev = storedFrom(base);

  assert.equal(changeLabel(null, base), 'new', 'no previous record means new');
  assert.equal(changeLabel(undefined, base), 'new');

  const same = cand({
    title: 'Tracked Feature',
    host: 'a.example.com',
    status: 'announced',
    description: 'Original description.',
    valueRationale: 'Original rationale.',
  });
  assert.equal(changeLabel(prev, same), 'unchanged', 'identical record is unchanged');

  const statusChanged = cand({
    title: 'Tracked Feature',
    host: 'a.example.com',
    status: 'shipped',
    description: 'Original description.',
    valueRationale: 'Original rationale.',
  });
  assert.equal(changeLabel(prev, statusChanged), 'follow-up', 'status change is a follow-up');

  const statusAndDescriptionChanged = cand({
    title: 'Tracked Feature',
    host: 'a.example.com',
    status: 'shipped',
    description: 'Now with extra capability details.',
    valueRationale: 'Original rationale.',
  });
  assert.equal(
    changeLabel(prev, statusAndDescriptionChanged),
    'follow-up',
    'a previously reported item with a status change is a follow-up even if other fields changed',
  );

  const substantiveChanged = cand({
    title: 'Tracked Feature',
    host: 'a.example.com',
    status: 'announced',
    description: 'A different substantive description.',
    valueRationale: 'Original rationale.',
  });
  assert.equal(changeLabel(prev, substantiveChanged), 'changed', 'substantive change is changed');

  const rationaleChanged = cand({
    title: 'Tracked Feature',
    host: 'a.example.com',
    status: 'announced',
    description: 'Original description.',
    valueRationale: 'A different value rationale.',
  });
  assert.equal(changeLabel(prev, rationaleChanged), 'changed', 'rationale change is substantive');
});

test('unchanged items are not repeated in digest', () => {
  const item = cand({ title: 'Steady Idea', host: 'a.example.com', status: 'shipped' });
  const state0 = emptyState();
  const run1 = applyRun({ state: state0, items: [item], date: '2026-12-16' });
  assert.equal(asArray(run1.reportItems).length, 1, 'first run reports the item');
  assert.equal(run1.reportItems[0].change, 'new');

  const state1 = advanceState(state0, run1, '2026-12-16');
  const run2 = applyRun({ state: state1, items: [item], date: '2026-12-23' });
  assert.equal(
    asArray(run2.reportItems).length,
    0,
    'unchanged items must not be repeated in the digest report',
  );
  const itemOnDisk = singleByTitle(run2.nextItems, 'Steady Idea');
  assert.ok(itemOnDisk, 'seen record must remain in the state');
  assert.equal(
    itemOnDisk.eventHistory.length,
    1,
    'an unchanged run must not add a history event',
  );
});

test('event history records date, status, change label and sources with no content snapshots', () => {
  const descriptionMarker = 'UNIQUE_FULL_DESCRIPTION_MARKER_ABC123';
  const rationaleMarker = 'UNIQUE_RATIONALE_MARKER_XYZ789';
  const item = cand({
    title: 'History Idea',
    host: 'a.example.com',
    status: 'announced',
    description: `${descriptionMarker} long body text that must not be snapshotted.`,
    valueRationale: `${rationaleMarker} notable because reasons.`,
    sources: [{ url: 'https://a.example.com/releases/history', role: 'primary' }],
  });
  const run = applyRun({ state: emptyState(), items: [item], date: '2026-12-16' });
  const stored = singleByTitle(run.nextItems, 'History Idea');
  assert.ok(stored, 'stored item must be present after a run');

  for (const field of [
    'id',
    'title',
    'description',
    'valueRationale',
    'aspects',
    'status',
    'change',
    'sources',
    'firstSeen',
    'lastSeen',
    'eventHistory',
  ]) {
    assert.ok(field in stored, `stored item must carry the RU-10 field: ${field}`);
  }
  assert.equal(stored.firstSeen, '2026-12-16');
  assert.equal(stored.lastSeen, '2026-12-16');
  assert.equal(stored.change, 'new');

  assert.ok(Array.isArray(stored.eventHistory) && stored.eventHistory.length === 1);
  const event = stored.eventHistory[0];
  assert.deepEqual(
    Object.keys(event).sort(),
    ['change', 'date', 'sources', 'status'],
    'an event history entry holds date, status, change label and sources only',
  );
  assert.equal(event.date, '2026-12-16');
  assert.equal(event.status, 'announced');
  assert.equal(event.change, 'new');
  const eventSourceUrls = (event.sources ?? []).map((s) => (typeof s === 'string' ? s : s.url));
  assert.ok(eventSourceUrls.includes('https://a.example.com/releases/history'));
  assert.ok(
    !JSON.stringify(event).includes(descriptionMarker),
    'event history must not store a content snapshot of the description',
  );
  assert.ok(
    !JSON.stringify(event).includes(rationaleMarker),
    'event history must not store a content snapshot of the rationale',
  );
  assert.ok(Array.isArray(run.events) && run.events.length === 1, 'applyRun reports the new event');
});

test('status change adds a follow-up event', () => {
  const first = cand({
    title: 'Followup Idea',
    host: 'a.example.com',
    status: 'announced',
    description: 'Same description.',
    valueRationale: 'Same rationale.',
    sources: [{ url: 'https://a.example.com/releases/followup', role: 'primary' }],
  });
  const state0 = emptyState();
  const run1 = applyRun({ state: state0, items: [first], date: '2026-12-16' });
  const state1 = advanceState(state0, run1, '2026-12-16');

  const second = cand({
    title: 'Followup Idea',
    host: 'a.example.com',
    status: 'shipped',
    description: 'Same description.',
    valueRationale: 'Same rationale.',
    sources: [{ url: 'https://a.example.com/releases/followup', role: 'primary' }],
  });
  const run2 = applyRun({ state: state1, items: [second], date: '2026-12-23' });
  const report = asArray(run2.reportItems);
  assert.equal(report.length, 1, 'the status change must be reported');
  assert.equal(report[0].change, 'follow-up', 'a status change is labelled follow-up, not new');
  assert.notEqual(report[0].change, 'new');
  assert.equal(report[0].status, 'shipped');

  const stored = singleByTitle(run2.nextItems, 'Followup Idea');
  assert.equal(stored.eventHistory.length, 2, 'status change adds an event');
  const lastEvent = stored.eventHistory[stored.eventHistory.length - 1];
  assert.equal(lastEvent.date, '2026-12-23');
  assert.equal(lastEvent.status, 'shipped');
  assert.equal(lastEvent.change, 'follow-up');
  assert.ok((lastEvent.sources ?? []).length >= 1, 'follow-up event records its sources');
  assert.equal(stored.eventHistory[0].status, 'announced', 'original event is preserved');

  const events = asArray(run2.events);
  assert.equal(events.length, 1, 'one event is appended for the follow-up');
  assert.equal(events[0].date, '2026-12-23');
  assert.equal(events[0].change, 'follow-up');
});

test('repeated and immediate re-runs do not duplicate items', () => {
  const item = cand({ title: 'Repeat Idea', host: 'a.example.com', status: 'shipped' });
  const merged = mergeItems([item, { ...item, description: 'Same idea re-described.' }]);
  assert.equal(merged.length, 1, 'the same idea reported twice in one run is one record');

  const state0 = emptyState();
  const run1 = applyRun({ state: state0, items: [item, { ...item }], date: '2026-12-16' });
  assert.equal(asArray(run1.reportItems).length, 1, 'duplicates in one run are reported once');
  const storedOnce = singleByTitle(run1.nextItems, 'Repeat Idea');
  assert.equal(storedOnce.eventHistory.length, 1);
  const state1 = advanceState(state0, run1, '2026-12-16');
  assert.equal(Object.keys(toItemsMap(run1.nextItems)).length, 1, 'one seen record per idea');

  const run2 = applyRun({ state: state1, items: [item], date: '2026-12-16' });
  assert.equal(
    asArray(run2.reportItems).length,
    0,
    'an immediate re-run suppresses duplicates through the seen record',
  );
  assert.equal(Object.keys(toItemsMap(run2.nextItems)).length, 1, 're-run must not duplicate the record');
  const storedAgain = singleByTitle(run2.nextItems, 'Repeat Idea');
  assert.equal(storedAgain.eventHistory.length, 1, 'immediate re-run adds no history event');
});

test('removed watch-list entry keeps old seen items', () => {
  const alpha = cand({ title: 'Alpha Idea', host: 'alpha.example.com', status: 'shipped' });
  const beta = cand({ title: 'Beta Idea', host: 'beta.example.com', status: 'announced' });
  const state0 = emptyState();
  const run1 = applyRun({ state: state0, items: [alpha, beta], date: '2026-12-16' });
  const state1 = advanceState(state0, run1, '2026-12-16');
  assert.equal(Object.keys(toItemsMap(run1.nextItems)).length, 2);

  // Alpha's watch-list entry is removed: the next run carries no alpha candidates.
  const betaShipped = cand({
    title: 'Beta Idea',
    host: 'beta.example.com',
    status: 'shipped',
    description: beta.description,
    valueRationale: beta.valueRationale,
    sources: beta.sources,
  });
  const gamma = cand({ title: 'Gamma Idea', host: 'gamma.example.com', status: 'shipped' });
  const run2 = applyRun({ state: state1, items: [betaShipped, gamma], date: '2026-12-23' });

  const alphaStored = singleByTitle(run2.nextItems, 'Alpha Idea');
  assert.ok(alphaStored, 'seen items from a removed watch-list entry must remain in the record');
  assert.equal(alphaStored.eventHistory.length, 1, 'old seen item history is preserved');

  const reportTitles = titlesOf(run2.reportItems);
  assert.ok(!reportTitles.includes('Alpha Idea'), 'old unchanged alpha item is not re-reported');
  assert.ok(reportTitles.includes('Beta Idea'), 'beta status change is reported');
  assert.ok(reportTitles.includes('Gamma Idea'), 'new item from the current watch list is reported');
  assert.equal(Object.keys(toItemsMap(run2.nextItems)).length, 3, 'old and new seen records coexist');
});

test('first run labels all reported items new', () => {
  const items = [
    cand({ title: 'First Idea', host: 'a.example.com' }),
    cand({ title: 'Second Idea', host: 'b.example.com' }),
  ];
  const run = applyRun({ state: emptyState(), items, date: '2026-12-16' });
  const report = asArray(run.reportItems);
  assert.equal(report.length, 2, 'first run reports every qualifying item');
  for (const item of report) {
    assert.equal(item.change, 'new', 'first run labels every reported item new');
  }
  for (const stored of Object.values(toItemsMap(run.nextItems))) {
    assert.equal(stored.change, 'new');
    assert.ok(stored.eventHistory.length === 1);
    assert.equal(stored.eventHistory[0].change, 'new');
    assert.equal(stored.eventHistory[0].date, '2026-12-16');
  }
  const events = asArray(run.events);
  assert.equal(events.length, 2, 'first run records an event per item');
  for (const event of events) {
    assert.equal(event.change, 'new');
    assert.equal(event.date, '2026-12-16');
  }
});
