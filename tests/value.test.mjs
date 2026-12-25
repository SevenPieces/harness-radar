// Acceptance checks for scripts/lib/value.mjs (RU-8 value rubric).
import test from 'node:test';
import assert from 'node:assert/strict';

import { IDEA_KINDS, isAboveThreshold, judgeValue } from '../scripts/lib/value.mjs';

const CAPS = { shortlistSize: 5, fullItemCap: 40 };

function makeItem(id, scores, extra = {}) {
  return {
    kind: 'feature',
    title: `Item ${id}`,
    description: `Description for item ${id}.`,
    valueRationale: `Item ${id} is notable because it adds a new mechanism and is supported by a primary source.`,
    scores,
    aspects: ['capabilities'],
    status: 'shipped',
    sources: [{ url: `https://harness-a.example.com/items/${id}`, role: 'primary' }],
    ...extra,
  };
}

function titlesOf(list) {
  return (Array.isArray(list) ? list : []).map((it) => (typeof it === 'string' ? it : it.title));
}

function allReturnedTitles(result) {
  return [...titlesOf(result.reported), ...titlesOf(result.omitted), ...titlesOf(result.unreported)];
}

test('accepts every listed idea kind', () => {
  assert.deepEqual(
    [...IDEA_KINDS],
    ['capability', 'feature', 'plugin', 'skill', 'tool', 'protocol', 'marketplace-addition', 'approach'],
    'IDEA_KINDS must list the eight idea kinds in FR-6',
  );

  const items = IDEA_KINDS.map((kind, i) =>
    makeItem(`kind-${i}`, { novelty: 2, usefulness: 2, evidence: 2 }, { kind }),
  );
  const result = judgeValue(items, CAPS);
  const reported = titlesOf(result.reported);
  for (const item of items) {
    assert.ok(reported.includes(item.title), `idea kind must be accepted: ${item.kind}`);
  }
  assert.equal(result.omitted.length, 0, 'no well-scored item of a listed kind should be omitted');
});

test('every reported item states a value rationale', () => {
  const items = [
    makeItem('good', { novelty: 2, usefulness: 2, evidence: 2 }),
    makeItem('empty', { novelty: 2, usefulness: 2, evidence: 2 }, { valueRationale: '' }),
    makeItem('blank', { novelty: 2, usefulness: 2, evidence: 2 }, { valueRationale: '   ' }),
    makeItem('missing', { novelty: 2, usefulness: 2, evidence: 2 }, { valueRationale: undefined }),
  ];
  const result = judgeValue(items, CAPS);
  assert.deepEqual(titlesOf(result.reported), ['Item good']);
  for (const reported of result.reported) {
    assert.equal(typeof reported.valueRationale, 'string');
    assert.ok(
      reported.valueRationale.trim().length > 0,
      'every reported item must state a non-empty value rationale',
    );
  }
  const omitted = titlesOf(result.omitted);
  for (const title of ['Item empty', 'Item blank', 'Item missing']) {
    assert.ok(omitted.includes(title), `item without a value rationale must be omitted: ${title}`);
  }
});

test('includes only items with total score at least 4 and evidence at least 1 and a usable link', () => {
  const items = [
    makeItem('good4', { novelty: 2, usefulness: 1, evidence: 1 }),
    makeItem('good6', { novelty: 2, usefulness: 2, evidence: 2 }),
    makeItem('lowEvidence', { novelty: 2, usefulness: 2, evidence: 0 }),
    makeItem('lowTotal', { novelty: 1, usefulness: 1, evidence: 1 }),
    makeItem('badLink', { novelty: 2, usefulness: 1, evidence: 1 }, {
      sources: [{ url: 'javascript:alert(1)', role: 'primary' }],
    }),
    makeItem('credentialedLink', { novelty: 2, usefulness: 1, evidence: 1 }, {
      sources: [{ url: 'https://user:pass@example.com/x', role: 'primary' }],
    }),
    makeItem('noLink', { novelty: 2, usefulness: 1, evidence: 1 }, { sources: [] }),
  ];
  const result = judgeValue(items, CAPS);
  assert.deepEqual(
    titlesOf(result.reported).sort(),
    ['Item good4', 'Item good6'],
    'only items meeting total>=4, evidence>=1 and a usable public link may be reported',
  );

  assert.equal(isAboveThreshold(makeItem('a', { novelty: 2, usefulness: 1, evidence: 1 })), true);
  assert.equal(isAboveThreshold(makeItem('b', { novelty: 2, usefulness: 2, evidence: 0 })), false);
  assert.equal(isAboveThreshold(makeItem('c', { novelty: 1, usefulness: 1, evidence: 1 })), false);
  assert.equal(
    isAboveThreshold(makeItem('d', { novelty: 2, usefulness: 1, evidence: 1 }, { sources: [] })),
    false,
    'isAboveThreshold requires a usable public link',
  );
});

test('scores popularity, mention volume, announcement activity and setup fit as excluded', () => {
  const popularityFields = {
    popularity: 99,
    mentionVolume: 1000,
    mentions: 1000,
    announcementActivity: 'high',
    announcementActivityScore: 2,
    setupFit: 2,
    fitForSetup: 2,
    fit: 2,
  };

  const lowScores = { novelty: 1, usefulness: 1, evidence: 0 };
  const belowThreshold = makeItem('hype', lowScores, popularityFields);
  assert.equal(
    isAboveThreshold(belowThreshold),
    false,
    'popularity, mentions, announcement activity and setup fit must never lift an item over the threshold',
  );

  const items = [
    belowThreshold,
    makeItem('plain', { novelty: 2, usefulness: 1, evidence: 1 }),
    makeItem('hyped', { novelty: 2, usefulness: 1, evidence: 1 }, popularityFields),
    makeItem('hypedLowTotal', { novelty: 1, usefulness: 1, evidence: 1 }, popularityFields),
  ];
  const result = judgeValue(items, CAPS);
  const reported = titlesOf(result.reported) ?? [];
  assert.ok(!reported.includes('Item hype'), 'hype-only item must remain omitted');
  assert.ok(!reported.includes('Item hypedLowTotal'), 'hype must not raise a below-threshold item');
  assert.ok(reported.includes('Item plain'), 'plain item meeting the rubric must be reported');
  assert.ok(reported.includes('Item hyped'), 'the same rubric scores must include both plain and hyped');
  assert.ok(!titlesOf(result.omitted).includes('Item plain'));
});

test('omits items below the inclusion threshold', () => {
  const items = [
    makeItem('good', { novelty: 2, usefulness: 2, evidence: 2 }),
    makeItem('low1', { novelty: 1, usefulness: 1, evidence: 1 }),
    makeItem('low2', { novelty: 2, usefulness: 2, evidence: 0 }),
    makeItem('low3', { novelty: 2, usefulness: 1, evidence: 0 }),
  ];
  const result = judgeValue(items, CAPS);
  assert.deepEqual(titlesOf(result.reported), ['Item good']);
  const reportedTitles = titlesOf(result.reported);
  for (const title of ['Item low1', 'Item low2', 'Item low3']) {
    assert.ok(!reportedTitles.includes(title), `below-threshold item must not be reported: ${title}`);
    assert.ok(
      [...titlesOf(result.omitted), ...titlesOf(result.unreported)].includes(title),
      `below-threshold item must be accounted for as omitted: ${title}`,
    );
  }
  assert.equal(result.omitted.length, 3, 'all three below-threshold items must be omitted');
  for (const reported of result.reported) {
    assert.equal(
      isAboveThreshold(reported),
      true,
      'every reported item must satisfy the inclusion threshold',
    );
  }
});

test('shortlist has at most five items above the full list with ties by evidence then novelty', () => {
  const items = [
    makeItem('i1', { novelty: 2, usefulness: 2, evidence: 2 }), // total 6, ev 2, nov 2
    makeItem('i2', { novelty: 2, usefulness: 2, evidence: 1 }), // total 5, ev 1, nov 2
    makeItem('i3', { novelty: 2, usefulness: 1, evidence: 2 }), // total 5, ev 2, nov 2
    makeItem('i4', { novelty: 1, usefulness: 2, evidence: 2 }), // total 5, ev 2, nov 1
    makeItem('i5', { novelty: 2, usefulness: 2, evidence: 0 }), // evidence 0: excluded
    makeItem('i6', { novelty: 1, usefulness: 1, evidence: 1 }), // total 3: excluded
    makeItem('i7', { novelty: 1, usefulness: 2, evidence: 1 }), // total 4, ev 1, nov 1
    makeItem('i8', { novelty: 2, usefulness: 1, evidence: 1 }), // total 4, ev 1, nov 2
  ];
  const result = judgeValue(items, CAPS);
  const reported = titlesOf(result.reported);
  const shortlist = titlesOf(result.shortlist);

  assert.equal(reported.length, 6, 'six items meet the inclusion threshold');
  assert.ok(shortlist.length <= 5, 'shortlist must be at most five items');
  assert.equal(shortlist.length, 5, 'with six reportable items the shortlist is five');
  for (const title of shortlist) {
    assert.ok(reported.includes(title), 'every shortlist item must be in the full item list');
  }
  assert.deepEqual(
    shortlist,
    ['Item i1', 'Item i3', 'Item i4', 'Item i2', 'Item i8'],
    'shortlist orders by total score, ties broken by evidence then novelty',
  );
  assert.ok(!shortlist.includes('Item i7'), 'lowest-ranked item is not shortlisted');
  assert.ok(reported.includes('Item i7'), 'the full list still includes all reportable items');
});

test('full item list is bounded by the configured full item cap', () => {
  const items = Array.from({ length: 45 }, (_, i) => {
    const even = i % 2 === 0;
    return makeItem(`n${String(i).padStart(2, '0')}`, {
      novelty: even ? 2 : 1,
      usefulness: 2,
      evidence: even ? 1 : 2,
    });
  });
  const result = judgeValue(items, CAPS);
  const reported = titlesOf(result.reported);
  assert.equal(reported.length, 40, 'full item list must be bounded at the fixture cap of 40');
  assert.equal(new Set(reported).size, 40, 'reported items must not be duplicated');
  const cut = [...titlesOf(result.omitted), ...titlesOf(result.unreported)];
  assert.equal(cut.length, 5, 'the five items beyond the full-list cap must be accounted for');
  assert.equal(
    new Set([...reported, ...cut]).size,
    45,
    'every candidate must be either reported or accounted for as omitted/unreported',
  );
  for (const title of reported) {
    assert.ok(!cut.includes(title), 'an item cannot be both reported and cut');
  }
  for (const item of result.reported) {
    assert.equal(isAboveThreshold(item), true);
  }

  const small = judgeValue(items.slice(0, 5), { shortlistSize: 2, fullItemCap: 3 });
  assert.equal(
    titlesOf(small.reported).length,
    3,
    'fullItemCap setting bounds the full item list',
  );
  assert.equal(titlesOf(small.shortlist).length, 2, 'shortlistSize setting bounds the shortlist');
  assert.equal(allReturnedTitles(small).length >= 5, true);
});

test('full item list defaults to the 60 item cap without an explicit cap', () => {
  const items = Array.from({ length: 65 }, (_, i) => {
    const even = i % 2 === 0;
    return makeItem(`d${String(i).padStart(2, '0')}`, {
      novelty: even ? 2 : 1,
      usefulness: 2,
      evidence: even ? 1 : 2,
    });
  });
  const result = judgeValue(items);
  assert.equal(titlesOf(result.reported).length, 60, 'the default full item cap is 60');
  assert.equal(titlesOf(result.shortlist).length, 5, 'the default shortlist cap is 5');
  assert.equal(titlesOf(result.unreported).length, 5, 'items beyond the default cap are unreported');
});
