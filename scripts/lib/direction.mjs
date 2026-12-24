// History-based "What's shifting" direction analysis (FR-11, RU-7, RU-9, RU-15).
// Reports only evidence-linked idea trajectories and recurring themes with a
// confidence label. It never forecasts, speculates, claims history-wide first
// occurrence, mutates state/items, or changes item selection or change labels.
import { normalizeIdea } from './merge.mjs';
import { classifyStatus, isUsablePublicLink, sanitizeText } from './sources.mjs';

const DAY_MS = 86400000;

function parseCalendarDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const ms = Date.UTC(year, month - 1, day);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return ms;
}

function normalizeDateValue(value) {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? '');
}

function positiveNumber(value, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return fallback;
  return number;
}

function sourceUrl(source) {
  if (typeof source === 'string') return source;
  if (source && typeof source === 'object' && typeof source.url === 'string') return source.url;
  return '';
}

function flagsOf(value) {
  const raw = value && typeof value === 'object' ? value.flags : null;
  if (Array.isArray(raw)) return raw.map(String);
  if (raw && typeof raw === 'object') return Object.keys(raw).filter((key) => raw[key]);
  if (typeof raw === 'string' && raw.trim().length > 0) return [raw];
  return [];
}

function hasConflictFlag(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.conflicting === true) return true;
  if (flagsOf(item).some((flag) => /conflict/i.test(flag))) return true;
  const sources = Array.isArray(item.sources) ? item.sources : [];
  if (sources.some((source) => flagsOf(source).some((flag) => /conflict/i.test(flag)))) {
    return true;
  }
  const events = Array.isArray(item.eventHistory) ? item.eventHistory : [];
  return events.some(
    (event) =>
      Array.isArray(event?.sources) &&
      event.sources.some((source) => flagsOf(source).some((flag) => /conflict/i.test(flag))),
  );
}

function orderedEvents(item) {
  const events = Array.isArray(item?.eventHistory) ? item.eventHistory : [];
  return events
    .filter((event) => event && typeof event === 'object' && typeof event.date === 'string')
    .map((event, index) => ({ event, index }))
    .sort((a, b) => {
      if (a.event.date !== b.event.date) return a.event.date < b.event.date ? -1 : 1;
      return a.index - b.index;
    })
    .map((entry) => entry.event);
}

function hasStatusRegression(item) {
  let sawShipped = false;
  for (const event of orderedEvents(item)) {
    const status = classifyStatus(event.status);
    if (status === 'shipped') {
      sawShipped = true;
    } else if (sawShipped) {
      return true;
    }
  }
  return false;
}

function isConflicting(item) {
  return hasConflictFlag(item) || hasStatusRegression(item);
}

function usableHttpUrls(sources) {
  const urls = [];
  for (const source of Array.isArray(sources) ? sources : []) {
    const url = sourceUrl(source).trim();
    if (url.length > 0 && !urls.includes(url) && isUsablePublicLink(url)) urls.push(url);
  }
  return urls;
}

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function hostCountOf(urls) {
  const hosts = new Set();
  for (const url of urls) {
    const host = hostOf(url);
    if (host) hosts.add(host);
  }
  return hosts.size;
}

function cloneItem(item) {
  return {
    ...item,
    aspects: Array.isArray(item.aspects) ? [...item.aspects] : [],
    sources: Array.isArray(item.sources)
      ? item.sources.map((source) =>
          typeof source === 'string' ? source : { ...source, flags: [...flagsOf(source)] },
        )
      : [],
    eventHistory: Array.isArray(item.eventHistory)
      ? item.eventHistory.map((event) => ({
          ...event,
          sources: Array.isArray(event?.sources)
            ? event.sources.map((source) => (typeof source === 'string' ? source : { ...source }))
            : [],
        }))
      : [],
  };
}

function itemIdOf(item) {
  return item && typeof item.id === 'string' ? item.id : '';
}

function collectWorkingItems({ items, state }) {
  const byId = new Map();
  const order = [];
  const stateItems =
    state && state.items && typeof state.items === 'object' && !Array.isArray(state.items)
      ? state.items
      : {};

  const absorb = (raw, fromState) => {
    if (!raw || typeof raw !== 'object') return;
    const id = itemIdOf(raw);
    if (!id) return;
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, cloneItem(raw));
      order.push(id);
      return;
    }
    if (!fromState) {
      if (raw.conflicting === true) existing.conflicting = true;
      const incomingSources = Array.isArray(raw.sources) ? raw.sources : [];
      const knownUrls = new Set(usableHttpUrls(existing.sources));
      for (const source of incomingSources) {
        const url = sourceUrl(source).trim();
        if (url && !knownUrls.has(url)) {
          existing.sources.push(typeof source === 'string' ? source : { ...source });
          knownUrls.add(url);
        }
      }
      const incomingEvents = Array.isArray(raw.eventHistory) ? raw.eventHistory : [];
      const existingEvents = Array.isArray(existing.eventHistory) ? existing.eventHistory : [];
      if (incomingEvents.length > existingEvents.length) {
        const cloned = cloneItem(raw);
        existing.eventHistory = cloned.eventHistory;
        existing.status = raw.status ?? existing.status;
        existing.lastSeen = raw.lastSeen ?? existing.lastSeen;
        existing.change = raw.change ?? existing.change;
      }
    }
  };

  for (const item of Object.values(stateItems)) absorb(item, true);
  for (const item of Array.isArray(items) ? items : []) absorb(item, false);
  return order.map((id) => byId.get(id));
}

function confidenceForTrajectory({ conflict, sourceUrls }) {
  if (conflict) return 'low';
  const hosts = hostCountOf(sourceUrls);
  if (hosts >= 2) return 'high';
  if (sourceUrls.length >= 2) return 'medium';
  return 'low';
}

function confidenceForTheme({ conflict, sourceUrls }) {
  if (conflict) return 'low';
  const hosts = hostCountOf(sourceUrls);
  if (hosts >= 3) return 'high';
  if (hosts >= 2) return 'medium';
  return 'low';
}

function independentCountFor(sourceUrls) {
  const hosts = hostCountOf(sourceUrls);
  if (hosts >= 1) return hosts;
  return sourceUrls.length >= 1 ? sourceUrls.length : 1;
}

function trajectoryCandidate(item) {
  const id = itemIdOf(item);
  const sourceUrls = usableHttpUrls(item.sources);
  if (!id || sourceUrls.length === 0) return null;
  const events = orderedEvents(item);
  if (events.length < 2) return null;
  const first = events[0];
  const firstStatus = classifyStatus(first.status);
  if (firstStatus === 'shipped') return null;
  const later = events.slice(1).find((event) => classifyStatus(event.status) === 'shipped');
  if (!later) return null;

  const conflict = isConflicting(item);
  const title = sanitizeText(String(item.title ?? item.id ?? 'Untitled item'));
  const hosts = hostCountOf(sourceUrls);
  const crossEntry = hosts >= 2;
  const text = conflict
    ? `Conflicting history for "${title}": tracked reports include both announced and shipped statuses, so no single availability outcome is asserted.`
    : `Idea "${title}" was tracked as ${firstStatus} on ${first.date} and later shipped on ${later.date}${
        crossEntry ? `, reported across ${hosts} watch-list entries` : ''
      }.`;
  const confidence = confidenceForTrajectory({ conflict, sourceUrls });
  return {
    kind: 'trajectory',
    text,
    itemIds: [id],
    sourceUrls,
    confidence,
    independentSourceCount: independentCountFor(sourceUrls),
    _order: first.date,
  };
}

function themeCandidates(items) {
  const groups = new Map();
  const groupOrder = [];
  for (const item of items) {
    const id = itemIdOf(item);
    if (!id) continue;
    const key = normalizeIdea(item.title ?? '');
    if (!key) continue;
    if (!groups.has(key)) {
      groups.set(key, []);
      groupOrder.push(key);
    }
    groups.get(key).push(item);
  }

  const statements = [];
  for (const key of groupOrder) {
    const rawGroup = groups.get(key);
    const group = rawGroup.filter(
      (item) => itemIdOf(item) && usableHttpUrls(item.sources).length > 0,
    );
    if (group.length < 2) continue;
    const sourceUrls = [];
    for (const item of group) {
      for (const url of usableHttpUrls(item.sources)) {
        if (!sourceUrls.includes(url)) sourceUrls.push(url);
      }
    }
    const hosts = hostCountOf(sourceUrls);
    if (hosts < 2) continue;
    const itemIds = group.map((item) => itemIdOf(item));
    const conflict = group.some((item) => isConflicting(item));
    const title = sanitizeText(String(group[0].title ?? itemIds[0] ?? 'Untitled item'));
    const dates = group
      .map((item) => String(item.firstSeen ?? orderedEvents(item)[0]?.date ?? ''))
      .filter((date) => parseCalendarDate(date) !== null)
      .sort();
    const firstDate = dates[0] ?? '';
    const lastDates = group
      .map((item) => String(item.lastSeen ?? orderedEvents(item).slice(-1)[0]?.date ?? ''))
      .filter((date) => parseCalendarDate(date) !== null)
      .sort();
    const lastDate = lastDates[lastDates.length - 1] ?? '';
    const dateRange =
      firstDate && lastDate && firstDate !== lastDate
        ? ` (records dated ${firstDate} to ${lastDate})`
        : firstDate
          ? ` (records dated ${firstDate})`
          : '';
    const text = conflict
      ? `Conflicting history for recurring theme "${title}": ${itemIds.length} tracked items report it, but their sources conflict; reported with low confidence.`
      : `Recurring theme: "${title}" appears in ${itemIds.length} tracked items across ${hosts} independent watch-list entries${dateRange}.`;
    const confidence = confidenceForTheme({ conflict, sourceUrls });
    statements.push({
      kind: 'theme',
      text,
      itemIds,
      sourceUrls,
      confidence,
      independentSourceCount: independentCountFor(sourceUrls),
      _order: firstDate,
    });
  }
  return statements;
}

const CONFIDENCE_RANK = { high: 3, medium: 2, low: 1 };

export function minimumHistoryMet({ runs, today, settings } = {}) {
  const list = Array.isArray(runs)
    ? runs.filter(
        (run) => run && typeof run === 'object' && parseCalendarDate(run.date) !== null,
      )
    : [];
  const runDates = list.map((run) => run.date).sort();
  const minRuns = Math.ceil(positiveNumber(settings?.min_history_runs, 3));
  const minDays = positiveNumber(settings?.min_history_days, 14);
  const todayDate = normalizeDateValue(today);
  const todayMs = parseCalendarDate(todayDate);

  if (runDates.length === 0 || todayMs === null) {
    return { met: false, runCount: runDates.length, spanDays: 0 };
  }

  // RU-15: the span is anchored on the earliest recorded successful run date,
  // never on the min_history_runs most recent dates, so minimum history is
  // monotone: once met it stays met as history accumulates.
  const earliest = runDates[0];
  const spanDays = Math.round((todayMs - parseCalendarDate(earliest)) / DAY_MS);
  const met = runDates.length >= minRuns && spanDays >= minDays;
  return { met, runCount: runDates.length, spanDays };
}

export function deriveDirection({ items, state, today, settings } = {}) {
  const notes = [];
  const todayDate = normalizeDateValue(today);
  const rawRuns = Array.isArray(state?.runs)
    ? state.runs.filter((run) => run && typeof run === 'object' && typeof run.date === 'string')
    : [];
  const runs = rawRuns.map((run) => ({ date: run.date }));
  if (todayDate && parseCalendarDate(todayDate) !== null && !runs.some((run) => run.date === todayDate)) {
    runs.push({ date: todayDate });
  }

  const history = minimumHistoryMet({ runs, today: todayDate, settings });
  const minRuns = Math.ceil(positiveNumber(settings?.min_history_runs, 3));
  const minDays = positiveNumber(settings?.min_history_days, 14);

  if (!history.met) {
    notes.push(
      `Direction unavailable: not enough history yet (${history.runCount} successful run(s), ${history.spanDays} day(s) span; minimum ${minRuns} runs spanning at least ${minDays} days).`,
    );
    return { available: false, statements: [], notes };
  }

  const working = collectWorkingItems({ items, state });
  const candidates = [];
  for (const item of working) {
    const trajectory = trajectoryCandidate(item);
    if (trajectory) candidates.push(trajectory);
  }
  candidates.push(...themeCandidates(working));

  candidates.sort((a, b) => {
    const rankDiff =
      (CONFIDENCE_RANK[b.confidence] ?? 0) - (CONFIDENCE_RANK[a.confidence] ?? 0);
    if (rankDiff !== 0) return rankDiff;
    const countDiff = b.independentSourceCount - a.independentSourceCount;
    if (countDiff !== 0) return countDiff;
    if (a.kind !== b.kind) return a.kind === 'trajectory' ? -1 : 1;
    if (a._order !== b._order) return a._order < b._order ? -1 : 1;
    return a.text.localeCompare(b.text);
  });

  const capValue = positiveNumber(settings?.direction_statement_cap, 5);
  const cap = Math.max(0, Math.floor(capValue));
  const statements = candidates.slice(0, cap).map((candidate) => ({
    kind: candidate.kind,
    text: candidate.text,
    itemIds: candidate.itemIds,
    sourceUrls: candidate.sourceUrls,
    confidence: candidate.confidence,
    independentSourceCount: candidate.independentSourceCount,
  }));

  if (statements.length === 0) {
    notes.push('No supported trajectory or recurring theme found.');
  } else if (candidates.length > statements.length) {
    notes.push(`Direction statements capped at ${cap}.`);
  }
  if (candidates.some((candidate) => candidate.confidence === 'low')) {
    notes.push('Statements with one supporting source or conflicting evidence carry low confidence.');
  }
  return { available: true, statements, notes };
}
