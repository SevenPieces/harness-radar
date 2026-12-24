// Acceptance checks for scripts/lib/aspects.mjs (fixed four-aspect set, RU-6).
//
// aspectCoverage input shape:
//   { items: [{aspects: [...]}], skipped: [{url, reason, aspects?: [keys]}],
//     unexamined: {count, urls, aspects?: [keys]}, capsHit: [capName] }
// A skipped source or unexamined/capped remainder may carry an `aspects` array
// naming the aspects it affected; only affected aspects become partial.
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ASPECTS,
  validateAspects,
  unionAspects,
  aspectCoverage,
} from '../scripts/lib/aspects.mjs';

const EXPECTED_LABELS = {
  capabilities: 'Capabilities and features',
  extensibility: 'Extensibility (plugins, skills, and tools)',
  protocols: 'Protocols and integrations',
  ecosystem: 'Ecosystem and marketplaces',
};

function aspectEntries(aspects) {
  if (Array.isArray(aspects)) {
    return aspects.map((a) =>
      typeof a === 'string' ? { key: a, label: a } : { key: a.key, label: a.label ?? a.name },
    );
  }
  if (aspects && typeof aspects === 'object') {
    return Object.entries(aspects).map(([key, value]) =>
      typeof value === 'string' ? { key, label: value } : { key, label: value?.label ?? value?.name },
    );
  }
  return [];
}

function coverageByKey(coverage) {
  return new Map(coverage.map((entry) => [entry.key, entry]));
}

test('accepts exactly the four fixed aspect keys and labels', () => {
  const entries = aspectEntries(ASPECTS);
  assert.equal(entries.length, 4, 'the aspect set is fixed at exactly four aspects');
  assert.deepEqual(
    entries.map((e) => e.key).sort(),
    ['capabilities', 'ecosystem', 'extensibility', 'protocols'],
  );
  const labels = Object.fromEntries(entries.map((e) => [e.key, e.label]));
  assert.deepEqual(labels, EXPECTED_LABELS, 'aspect display labels must match RU-6');

  assert.deepEqual(
    validateAspects(['capabilities', 'extensibility', 'protocols', 'ecosystem']).sort(),
    ['capabilities', 'ecosystem', 'extensibility', 'protocols'],
  );
  assert.throws(
    () => validateAspects(['unknown-aspect']),
    'unknown aspect keys must be rejected',
  );
  assert.throws(
    () => validateAspects(['Capabilities and features']),
    'display labels are not aspect keys and must be rejected',
  );
});

test('every item carries one or more fixed aspect tags', () => {
  assert.throws(() => validateAspects([]), 'an item must carry at least one aspect tag');
  assert.throws(() => validateAspects(null), 'missing aspect tags must be rejected');

  assert.deepEqual(
    validateAspects(['capabilities']),
    ['capabilities'],
    'a single valid aspect tag is accepted',
  );
  assert.deepEqual(
    validateAspects(['capabilities', 'capabilities', 'ecosystem']).sort(),
    ['capabilities', 'ecosystem'],
    'duplicate aspect tags are normalized to one tag each',
  );
});

test('duplicate merge takes the union of aspect tags', () => {
  const merged = unionAspects(['capabilities', 'ecosystem'], ['protocols', 'ecosystem']);
  assert.deepEqual(
    [...merged].sort(),
    ['capabilities', 'ecosystem', 'protocols'],
    'union must contain every tag from both items exactly once',
  );
  assert.equal(new Set(merged).size, merged.length, 'union must not contain duplicates');

  const withEmpty = unionAspects([], ['protocols']);
  assert.deepEqual([...withEmpty], ['protocols']);
});

test('coverage note states covered, partial or missing per aspect', () => {
  const coverage = aspectCoverage({
    items: [{ aspects: ['capabilities', 'extensibility'] }],
    skipped: [
      {
        url: 'https://market.example.com/listings',
        reason: 'restricted by robots',
        aspects: ['ecosystem'],
      },
    ],
    unexamined: { count: 0, urls: [] },
    capsHit: [],
  });

  assert.ok(Array.isArray(coverage), 'aspectCoverage must return an array');
  assert.equal(coverage.length, 4, 'coverage must report all four aspects');
  assert.deepEqual(
    coverage.map((c) => c.key),
    ['capabilities', 'extensibility', 'protocols', 'ecosystem'],
    'coverage must report the fixed aspect keys in order',
  );

  const byKey = coverageByKey(coverage);
  for (const [key, label] of Object.entries(EXPECTED_LABELS)) {
    const entry = byKey.get(key);
    assert.ok(entry, `missing coverage entry for ${key}`);
    assert.equal(entry.label, label, `coverage must use the full label for ${key}`);
    assert.ok(
      ['covered', 'partial', 'missing'].includes(entry.status),
      `invalid coverage status for ${key}: ${entry.status}`,
    );
    assert.equal(typeof entry.reason, 'string', `coverage entry ${key} must explain its status`);
  }

  assert.equal(byKey.get('capabilities').status, 'covered', 'aspect with items and no gap is covered');
  assert.equal(byKey.get('extensibility').status, 'covered');
  assert.equal(byKey.get('ecosystem').status, 'partial', 'skipped source affecting ecosystem makes it partial');
  assert.equal(byKey.get('protocols').status, 'missing', 'aspect with no items and no failure is missing');
});

test('failure or cap marks affected aspect partial and not covered beyond cap', () => {
  const coverage = aspectCoverage({
    items: [
      { aspects: ['capabilities'] },
      { aspects: ['extensibility'] },
      { aspects: ['protocols'] },
    ],
    skipped: [
      {
        url: 'https://ext.example.com/plugins',
        reason: 'failed fetch',
        aspects: ['extensibility'],
      },
    ],
    unexamined: {
      count: 2,
      urls: ['https://proto.example.com/a', 'https://proto.example.com/b'],
      aspects: ['protocols'],
    },
    capsHit: ['examined_items_per_run'],
  });

  const byKey = coverageByKey(coverage);
  assert.equal(
    byKey.get('extensibility').status,
    'partial',
    'a failed source must mark the affected aspect partial even when items exist',
  );
  assert.equal(
    byKey.get('protocols').status,
    'partial',
    'an aspect with items left unexamined by a cap must be partial, not covered beyond the cap',
  );
  assert.notEqual(
    byKey.get('protocols').status,
    'covered',
    'aspect coverage must not be claimed as covered beyond a cap',
  );
  assert.equal(
    byKey.get('capabilities').status,
    'covered',
    'an aspect unaffected by failure or cap remains covered',
  );
  assert.equal(
    byKey.get('ecosystem').status,
    'missing',
    'an aspect with no items and no affected source remains missing',
  );
});
