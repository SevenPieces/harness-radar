// Coverage window and cap resolution for Harness Radar.
// Dates are YYYY-MM-DD calendar days in the configured time zone.

const DAY_MS = 86400000;

export function resolveCaps(settings = {}) {
  return {
    linksPerSource: Number(settings.links_per_source ?? 8),
    examinedItemsPerRun: Number(settings.examined_items_per_run ?? 160),
    fullItemCap: Number(settings.full_item_cap ?? 60),
    shortlistSize: Number(settings.shortlist_size ?? 5),
    directionStatementCap: Number(settings.direction_statement_cap ?? 5),
  };
}

export function formatDate(date, timeZone = 'UTC') {
  const value = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(value.getTime())) {
    throw new Error('formatDate: invalid date');
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value);
  const byType = {};
  for (const part of parts) {
    if (part.type === 'year' || part.type === 'month' || part.type === 'day') {
      byType[part.type] = part.value;
    }
  }
  return `${byType.year}-${byType.month}-${byType.day}`;
}

function dateToMs(dateString) {
  if (typeof dateString !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateString)) {
    throw new Error(`invalid date (expected YYYY-MM-DD): ${String(dateString)}`);
  }
  const [year, month, day] = dateString.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

function msToDate(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function addDays(dateString, days) {
  return msToDate(dateToMs(dateString) + days * DAY_MS);
}

function diffDays(fromDate, toDate) {
  return Math.round((dateToMs(toDate) - dateToMs(fromDate)) / DAY_MS);
}

export function computeWindow({ lastSuccessfulRun = null, today, settings = {} } = {}) {
  const timeZone = settings.timezone ?? 'UTC';
  const endDate = today instanceof Date ? formatDate(today, timeZone) : String(today);
  const capDays = Number(settings.lookback_cap_days ?? 28);
  const recentLookbackDays = Number(settings.recent_lookback_days ?? 7);

  if (!lastSuccessfulRun) {
    return {
      firstRun: true,
      startDate: addDays(endDate, -recentLookbackDays),
      endDate,
      capDays,
      capped: false,
      uncoveredInterval: null,
    };
  }

  const lastRun = String(lastSuccessfulRun);
  const gap = diffDays(lastRun, endDate);
  if (gap > capDays) {
    const startDate = addDays(endDate, -capDays);
    return {
      firstRun: false,
      startDate,
      endDate,
      capDays,
      capped: true,
      uncoveredInterval: { from: lastRun, to: startDate },
    };
  }

  return {
    firstRun: false,
    startDate: lastRun,
    endDate,
    capDays,
    capped: false,
    uncoveredInterval: null,
  };
}
