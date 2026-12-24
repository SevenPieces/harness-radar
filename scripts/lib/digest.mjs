// Dated English Markdown digest, seen-items list, and coverage note renderer.
// English, offline, plain Markdown only; untrusted text is sanitized and inert.
import { ASPECTS } from './aspects.mjs';
import { sanitizeText, classifyStatus, isUsablePublicLink } from './sources.mjs';

const ASPECT_KEYS = ASPECTS.map((aspect) => aspect.key);
const ALLOWED_FLAGS = new Set(['unverified', 'promotional', 'security-sensitive']);

export const INSUFFICIENT_HISTORY =
  'Not enough history yet — direction analysis requires at least 3 successful runs spanning at least 14 days.';
export const NO_SUPPORTED_THEME = 'No supported trajectory or recurring theme found.';
export const NO_CHANGE = 'No notable change found.';

export function renderDirectionSection(directionResult) {
  if (!directionResult || typeof directionResult !== 'object') return INSUFFICIENT_HISTORY;
  if (directionResult.available !== true) return INSUFFICIENT_HISTORY;
  const statements = Array.isArray(directionResult.statements) ? directionResult.statements : [];
  if (statements.length === 0) return NO_SUPPORTED_THEME;

  const lines = [];
  for (const statement of statements) {
    if (!statement || typeof statement !== 'object') continue;
    const text = sanitizeText(statement.text ?? '');
    const confidence = ['high', 'medium', 'low'].includes(statement.confidence)
      ? statement.confidence
      : 'low';
    const count =
      Number.isInteger(statement.independentSourceCount) && statement.independentSourceCount >= 1
        ? statement.independentSourceCount
        : 1;
    lines.push(`- ${text} [confidence: ${confidence} — ${count} independent source(s)]`);
    const itemIds = Array.isArray(statement.itemIds)
      ? statement.itemIds.map((id) => sanitizeText(String(id))).filter((id) => id.length > 0)
      : [];
    if (itemIds.length > 0) {
      lines.push(`  - Tracked items: ${itemIds.map((id) => `\`${id}\``).join(', ')}`);
    }
    const sourceUrls = Array.isArray(statement.sourceUrls)
      ? statement.sourceUrls.filter((url) => isUsablePublicLink(url))
      : [];
    if (sourceUrls.length > 0) {
      lines.push(
        `  - Sources: ${sourceUrls
          .map((url) => {
            const safeUrl = sanitizeText(url);
            return `[${safeUrl}](${safeUrl})`;
          })
          .join('; ')}`,
      );
    }
  }
  return lines.length > 0 ? lines.join('\n') : NO_SUPPORTED_THEME;
}

function flagsOf(value) {
  if (Array.isArray(value)) return value.map(String);
  if (value && typeof value === 'object') return Object.keys(value).filter((key) => value[key]);
  if (typeof value === 'string' && value.trim().length > 0) return [value];
  return [];
}

function sourceObject(source) {
  if (typeof source === 'string') return { url: source, role: 'primary', flags: [] };
  if (!source || typeof source !== 'object') return null;
  return source;
}

function sourceUrl(source) {
  const object = sourceObject(source);
  return object ? object.url : '';
}

function renderSourceLink(source) {
  const object = sourceObject(source);
  const url = object.url;
  const role = object.role === 'secondary' ? 'secondary' : 'primary';
  const flags = flagsOf(object.flags)
    .filter((flag) => ALLOWED_FLAGS.has(String(flag).toLowerCase()))
    .map((flag) => ` [${flag}]`)
    .join('');
  return `[${url}](${url}) [${role}]${flags}`;
}

function renderItem(item) {
  const lines = [];
  const title = sanitizeText(item.title ?? item.id ?? 'Untitled item');
  const description = sanitizeText(item.description ?? '');
  const rationale = sanitizeText(item.valueRationale ?? '');

  const aspects = Array.isArray(item.aspects)
    ? item.aspects.filter((aspect) => ASPECT_KEYS.includes(aspect))
    : [];
  const status = classifyStatus(item.status);
  const change = ['new', 'changed', 'follow-up'].includes(item.change)
    ? item.change
    : item.change
      ? String(item.change)
      : '';

  const rawSources = Array.isArray(item.sources) ? item.sources : [];
  const usableSources = rawSources.filter((source) => isUsablePublicLink(sourceUrl(source)));

  const itemFlags = flagsOf(item.flags);
  const sourceFlags = [];
  for (const source of usableSources) {
    const object = sourceObject(source);
    if (object) sourceFlags.push(...flagsOf(object.flags));
  }
  const allFlags = [...new Set([...itemFlags, ...sourceFlags].map(String))];
  const conflicting =
    Boolean(item.conflicting) || allFlags.some((flag) => /conflict/i.test(flag));

  const markers = [];
  for (const aspect of aspects) markers.push(`[${aspect}]`);
  markers.push(`[status: ${status}]`);
  if (change) markers.push(`[${change}]`);
  for (const flag of allFlags) {
    if (ALLOWED_FLAGS.has(flag.toLowerCase())) markers.push(`[${flag}]`);
  }
  if (conflicting) markers.push('[conflicting sources]');

  lines.push(`### ${title}`);
  lines.push(markers.join(' '));
  if (description) lines.push(description);
  if (rationale) lines.push(`Value rationale: ${rationale}`);
  if (usableSources.length > 0) {
    lines.push(`Sources: ${usableSources.map(renderSourceLink).join('; ')}`);
  }
  return lines.join('\n');
}

export function renderDigest({
  date,
  window,
  shortlist = [],
  items = [],
  coverageNote = '',
  directionSection = null,
  disclosures = [],
} = {}) {
  const lines = [];
  lines.push(`# Harness Radar — ${sanitizeText(date ?? '')}`);
  lines.push('');

  if (window && typeof window === 'object') {
    const parts = [];
    if (window.firstRun) parts.push('first run');
    if (window.startDate && window.endDate) {
      parts.push(`coverage window ${window.startDate} to ${window.endDate}`);
    }
    if (window.capDays !== undefined) parts.push(`lookback cap ${window.capDays} days`);
    if (window.capped && window.uncoveredInterval) {
      parts.push(
        `uncovered interval ${window.uncoveredInterval.from} to ${window.uncoveredInterval.to}`,
      );
    }
    if (parts.length > 0) {
      lines.push(`Coverage window: ${parts.join('; ')}.`);
      lines.push('');
    }
  }

  const shortlistItems = Array.isArray(shortlist) ? shortlist : [];
  const fullItems = Array.isArray(items) ? items : [];

  lines.push('## Shortlist');
  lines.push('');
  if (shortlistItems.length === 0) {
    lines.push('No shortlist items this run.');
    lines.push('');
  } else {
    for (const item of shortlistItems) {
      lines.push(renderItem(item));
      lines.push('');
    }
  }

  lines.push('## Full item list');
  lines.push('');
  if (fullItems.length === 0) {
    lines.push(NO_CHANGE);
    lines.push('');
  } else {
    for (const item of fullItems) {
      lines.push(renderItem(item));
      lines.push('');
    }
  }

  lines.push('## What’s shifting');
  lines.push('');
  if (directionSection === null || directionSection === undefined) {
    lines.push(INSUFFICIENT_HISTORY);
  } else if (typeof directionSection === 'string') {
    lines.push(directionSection);
  } else if (Array.isArray(directionSection)) {
    lines.push(directionSection.map(String).join('\n'));
  } else if (typeof directionSection === 'object') {
    lines.push(renderDirectionSection(directionSection));
  } else {
    lines.push(String(directionSection));
  }
  lines.push('');

  lines.push('## Coverage note');
  lines.push('');
  lines.push(String(coverageNote ?? '').trim());
  if (Array.isArray(disclosures) && disclosures.length > 0) {
    lines.push('');
    for (const disclosure of disclosures) {
      lines.push(`- ${sanitizeText(disclosure)}`);
    }
  }
  lines.push('');

  return lines.join('\n');
}

function normalizeEntries(value) {
  if (!Array.isArray(value)) return [];
  const result = [];
  for (const entry of value) {
    if (typeof entry === 'string') {
      if (entry.trim().length > 0) result.push({ url: entry });
    } else if (entry && typeof entry === 'object') {
      result.push(entry);
    }
  }
  return result;
}

function formatSourceLine(entry) {
  const parts = [];
  if (entry.entry) parts.push(String(entry.entry));
  if (entry.url) parts.push(String(entry.url));
  if (entry.reason) parts.push(`(${entry.reason})`);
  if (entry.count !== undefined && entry.count !== null) parts.push(`count ${entry.count}`);
  return parts.length > 0 ? parts.join(' ') : '(unnamed source)';
}

export function renderCoverageNote({
  checked = [],
  skipped = [],
  failed = [],
  cutByCap = [],
  gap = null,
  aspectCoverage = [],
  appliedCaps = {},
} = {}) {
  const lines = [];
  const lists = [
    ['Sources checked', normalizeEntries(checked)],
    ['Skipped sources', normalizeEntries(skipped)],
    ['Failed sources', normalizeEntries(failed)],
    ['Sources cut by cap', normalizeEntries(cutByCap)],
  ];
  for (const [label, entries] of lists) {
    lines.push(`${label} (${entries.length}):`);
    if (entries.length === 0) {
      lines.push('- none');
    } else {
      for (const entry of entries) lines.push(`- ${formatSourceLine(entry)}`);
    }
  }

  if (gap && typeof gap === 'object') {
    const from = gap.from ?? gap.start ?? '';
    const to = gap.to ?? gap.end ?? '';
    const capDays = gap.capDays ?? gap.cap ?? '';
    lines.push(
      `Lookback gap: uncovered interval ${from} to ${to} (applied lookback cap ${capDays} days; earlier time left uncovered).`,
    );
  }

  if (appliedCaps && typeof appliedCaps === 'object') {
    const labels = {
      linksPerSource: 'links per source',
      examinedItemsPerRun: 'examined items per run',
      fullItemCap: 'full item cap',
      shortlistSize: 'shortlist size',
      directionStatementCap: 'direction statements',
    };
    const parts = [];
    for (const [key, label] of Object.entries(labels)) {
      if (appliedCaps[key] !== undefined) parts.push(`${label} ${appliedCaps[key]}`);
    }
    for (const [key, value] of Object.entries(appliedCaps)) {
      if (key in labels || key === 'hitCaps' || key === 'hit') continue;
      parts.push(`${key} ${typeof value === 'object' ? JSON.stringify(value) : value}`);
    }
    if (parts.length > 0) lines.push(`Applied caps: ${parts.join('; ')}.`);
  }

  const coverage = Array.isArray(aspectCoverage) ? aspectCoverage : [];
  lines.push('Aspect coverage:');
  if (coverage.length === 0) {
    lines.push('- not recorded');
  } else {
    for (const aspect of coverage) {
      const label = aspect.label ?? aspect.key ?? 'aspect';
      const status = aspect.status ?? 'missing';
      const reason = aspect.reason ? ` — ${aspect.reason}` : '';
      lines.push(`- ${label}: ${status}${reason}`);
    }
  }

  return lines.join('\n');
}

export function renderSeenItems(state) {
  const items =
    state && state.items && typeof state.items === 'object' && !Array.isArray(state.items)
      ? Object.values(state.items).filter((item) => item && typeof item === 'object')
      : [];
  const lines = [];
  lines.push('# Seen items');
  lines.push('');
  lines.push('Simple local lookup list rebuilt from the state on each successful run.');
  lines.push('');

  if (items.length === 0) {
    lines.push('No seen items recorded yet.');
    lines.push('');
    return lines.join('\n');
  }

  const sorted = [...items].sort((a, b) => {
    const lastA = String(a.lastSeen ?? '');
    const lastB = String(b.lastSeen ?? '');
    if (lastA !== lastB) return lastA < lastB ? 1 : -1;
    return String(a.title ?? '').localeCompare(String(b.title ?? ''));
  });

  for (const item of sorted) {
    lines.push(`## ${sanitizeText(item.title ?? item.id ?? 'Untitled item')}`);
    lines.push('');
    const history = Array.isArray(item.eventHistory) ? item.eventHistory : [];
    const firstSeen = item.firstSeen ?? (history[0] && history[0].date) ?? '';
    const lastSeen =
      item.lastSeen ?? (history.length > 0 ? history[history.length - 1].date : '') ?? '';
    lines.push(`- Dates: first seen ${firstSeen}; last seen ${lastSeen}`);
    const status = classifyStatus(item.status);
    const change = item.change ? `[${item.change}]` : '';
    lines.push(`- Status: ${status}${change ? ` ${change}` : ''}`);
    const aspects = Array.isArray(item.aspects) ? item.aspects : [];
    if (aspects.length > 0) {
      lines.push(`- Aspects: ${aspects.map((aspect) => `[${aspect}]`).join(' ')}`);
    }
    const sources = Array.isArray(item.sources) ? item.sources : [];
    const usableSources = sources.filter((source) => isUsablePublicLink(sourceUrl(source)));
    if (usableSources.length > 0) {
      lines.push(`- Sources: ${usableSources.map(renderSourceLink).join('; ')}`);
    }
    if (history.length > 0) {
      lines.push('- History:');
      for (const event of history) {
        const eventStatus = classifyStatus(event.status);
        const eventSources = Array.isArray(event.sources)
          ? event.sources.filter((source) => isUsablePublicLink(sourceUrl(source)))
          : [];
        const sourceLinks = eventSources
          .map((source) => {
            const url = sourceUrl(source);
            return `[${url}](${url})`;
          })
          .join(' ');
        lines.push(
          `  - ${event.date ?? ''} [status: ${eventStatus}] [${event.change ?? ''}]${sourceLinks ? ` ${sourceLinks}` : ''}`,
        );
      }
    }
    lines.push('');
  }

  return lines.join('\n');
}
