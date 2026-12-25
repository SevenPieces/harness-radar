// Acceptance checks for scripts/lib/window.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';

import { resolveCaps, formatDate, computeWindow } from '../scripts/lib/window.mjs';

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

function toUtcMs(dateStr) {
  const [year, month, day] = dateStr.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

function diffDays(fromDate, toDate) {
  return Math.round((toUtcMs(toDate) - toUtcMs(fromDate)) / 86400000);
}

test('first run uses the 7-day recent lookback', () => {
  const window = computeWindow({ lastSuccessfulRun: null, today: '2026-12-23', settings: SETTINGS });
  assert.equal(window.firstRun, true, 'missing last run must be a first run');
  assert.equal(window.endDate, '2026-12-23', 'window must end at the current run date');
  assert.equal(
    diffDays(window.startDate, window.endDate),
    7,
    `first run must use the configured 7-day recent lookback (got ${window.startDate}..${window.endDate})`,
  );
  assert.equal(window.capped, false);
  assert.equal(window.uncoveredInterval, null);
  assert.equal(window.capDays, 28);
});

test('window starts at last successful run date', () => {
  const window = computeWindow({
    lastSuccessfulRun: '2026-12-16',
    today: '2026-12-23',
    settings: SETTINGS,
  });
  assert.equal(window.firstRun, false);
  assert.equal(window.startDate, '2026-12-16', 'window must start at last successful run date');
  assert.equal(window.endDate, '2026-12-23');
  assert.equal(window.capped, false);
  assert.equal(window.uncoveredInterval, null);
  assert.equal(window.capDays, 28);
});

test('window is bounded by the 28-day lookback cap', () => {
  const window = computeWindow({
    lastSuccessfulRun: '2026-11-01',
    today: '2026-12-23',
    settings: SETTINGS,
  });
  assert.equal(window.firstRun, false);
  assert.equal(window.endDate, '2026-12-23');
  assert.equal(window.capDays, 28);
  assert.equal(window.capped, true, 'a gap beyond the cap must mark the window capped');
  assert.equal(
    diffDays(window.startDate, window.endDate),
    28,
    `window must be bounded by the 28-day cap (got ${window.startDate}..${window.endDate})`,
  );
  assert.ok(window.startDate > '2026-11-01', 'capped window must start after the stale last-run date');

  // A gap of exactly the cap is not capped.
  const atCap = computeWindow({
    lastSuccessfulRun: '2026-11-25',
    today: '2026-12-23',
    settings: SETTINGS,
  });
  assert.equal(diffDays(atCap.startDate, atCap.endDate), 28);
  assert.equal(atCap.capped, false, 'a gap equal to the cap must not be reported as capped');
  assert.equal(atCap.startDate, '2026-11-25');
  assert.equal(atCap.uncoveredInterval, null);
});

test('long gap discloses applied cap and uncovered interval', () => {
  const window = computeWindow({
    lastSuccessfulRun: '2026-11-01',
    today: '2026-12-23',
    settings: SETTINGS,
  });
  assert.equal(window.capped, true);
  assert.equal(window.capDays, 28);
  assert.equal(window.startDate, '2026-11-25');
  assert.ok(window.uncoveredInterval, 'a capped gap must report the uncovered interval');
  assert.equal(window.uncoveredInterval.from, '2026-11-01');
  assert.equal(
    window.uncoveredInterval.to,
    window.startDate,
    'uncovered interval runs from the last run date to the start of the applied window',
  );
  assert.ok(
    diffDays(window.uncoveredInterval.from, window.uncoveredInterval.to) > 0,
    'uncovered interval must be non-empty',
  );
});

test('resolveCaps maps configured settings values', () => {
  assert.deepEqual(resolveCaps(SETTINGS), {
    linksPerSource: 5,
    examinedItemsPerRun: 40,
    fullItemCap: 40,
    shortlistSize: 5,
    directionStatementCap: 5,
  });
  assert.deepEqual(
    resolveCaps({
      ...SETTINGS,
      links_per_source: 3,
      examined_items_per_run: 12,
      full_item_cap: 10,
      shortlist_size: 2,
      direction_statement_cap: 4,
    }),
    {
      linksPerSource: 3,
      examinedItemsPerRun: 12,
      fullItemCap: 10,
      shortlistSize: 2,
      directionStatementCap: 4,
    },
    'caps must be driven by the configured settings values',
  );
});

test('formats dates in configured timezone at a day boundary', () => {
  // 16:30 UTC is 00:30 the next day in Asia/Shanghai (UTC+8).
  assert.equal(formatDate(new Date('2026-12-23T16:30:00Z'), 'Asia/Shanghai'), '2026-12-24');
  assert.equal(formatDate(new Date('2026-12-23T15:59:59Z'), 'Asia/Shanghai'), '2026-12-23');
  assert.equal(formatDate(new Date('2026-12-23T16:00:00Z'), 'Asia/Shanghai'), '2026-12-24');
  assert.equal(formatDate(new Date('2026-12-23T23:30:00Z'), 'UTC'), '2026-12-23');
  assert.equal(formatDate(new Date('2026-12-24T00:30:00Z'), 'UTC'), '2026-12-24');
  // 03:30 UTC on Dec 24 is 22:30 on Dec 23 in New York (EST, UTC-5).
  assert.equal(formatDate(new Date('2026-12-24T03:30:00Z'), 'America/New_York'), '2026-12-23');
});
