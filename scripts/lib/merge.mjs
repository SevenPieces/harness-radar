// Idea identity, merge across sources, change labels, and compact event history.
import { createHash } from 'node:crypto';
import { unionAspects } from './aspects.mjs';
import { normalizeSources } from './sources.mjs';

export function normalizeIdea(title) {
  return String(title ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function sourceUrl(source) {
  if (typeof source === 'string') return source;
  if (source && typeof source === 'object') return source.url;
  return '';
}

function hostOf(source) {
  const url = sourceUrl(source);
  if (!url) return '';
  try {
    return new URL(String(url)).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function primarySourceHost(item) {
  const sources = Array.isArray(item?.sources) ? item.sources : [];
  const primary = sources.find(
    (source) => source && typeof source === 'object' && source.role === 'primary',
  );
  return hostOf(primary ?? sources[0]);
}

export function ideaKey(item) {
  if (
    item &&
    item.ideaKey !== undefined &&
    item.ideaKey !== null &&
    String(item.ideaKey).trim().length > 0
  ) {
    return String(item.ideaKey);
  }
  const host = primarySourceHost(item);
  return createHash('sha256')
    .update(`${normalizeIdea(item?.title)}|${host}`)
    .digest('hex')
    .slice(0, 12);
}

function hasPrimarySource(item) {
  return (
    Array.isArray(item?.sources) &&
    item.sources.some(
      (source) => source && typeof source === 'object' && source.role === 'primary',
    )
  );
}

function mergeSourceList(candidates) {
  const byUrl = new Map();
  const order = [];
  for (const candidate of candidates) {
    for (const raw of Array.isArray(candidate.sources) ? candidate.sources : []) {
      const source = typeof raw === 'string' ? { url: raw, role: 'primary' } : raw;
      if (!source || typeof source !== 'object' || typeof source.url !== 'string') continue;
      const existing = byUrl.get(source.url);
      if (!existing) {
        byUrl.set(source.url, {
          ...source,
          role: source.role === 'secondary' ? 'secondary' : 'primary',
          flags: Array.isArray(source.flags) ? [...source.flags] : [],
        });
        order.push(source.url);
      } else {
        if (source.role === 'primary') existing.role = 'primary';
        if (Array.isArray(source.flags)) {
          for (const flag of source.flags) {
            if (!existing.flags.includes(flag)) existing.flags.push(flag);
          }
        }
        if (existing.date === undefined && source.date !== undefined) existing.date = source.date;
        if (existing.status === undefined && source.status !== undefined) {
          existing.status = source.status;
        }
        if (existing.claim === undefined && source.claim !== undefined) existing.claim = source.claim;
      }
    }
  }
  return order.map((url) => byUrl.get(url));
}

export function mergeItems(items) {
  const list = Array.isArray(items) ? items.filter((item) => item && typeof item === 'object') : [];
  const groups = new Map();
  const order = [];
  for (const item of list) {
    const key = ideaKey(item);
    if (!groups.has(key)) {
      groups.set(key, []);
      order.push(key);
    }
    groups.get(key).push(item);
  }

  const merged = [];
  for (const key of order) {
    const candidates = groups.get(key);
    const primary = candidates.find(hasPrimarySource) ?? candidates[0];
    const first = candidates[0];

    let aspects = [];
    for (const candidate of candidates) {
      aspects = unionAspects(aspects, candidate.aspects);
    }

    const combinedSources = mergeSourceList(candidates);
    const normalized = normalizeSources(combinedSources);
    const candidateFlags = [];
    for (const candidate of candidates) {
      if (Array.isArray(candidate.flags)) {
        for (const flag of candidate.flags) {
          if (!candidateFlags.includes(flag)) candidateFlags.push(flag);
        }
      }
    }
    const flags = [...new Set([...candidateFlags, ...normalized.flags])];

    merged.push({
      id: key,
      ideaKey: key,
      kind: primary.kind ?? first.kind,
      title: primary.title ?? first.title,
      description: primary.description ?? first.description,
      valueRationale: primary.valueRationale ?? first.valueRationale,
      scores: primary.scores ?? first.scores,
      aspects,
      status: primary.status ?? first.status,
      sources: normalized.usable ? normalized.sources : combinedSources,
      flags,
      conflicting:
        Boolean(primary.conflicting) ||
        candidates.some((candidate) => Boolean(candidate.conflicting)) ||
        normalized.conflicting,
    });
  }
  return merged;
}

export function changeLabel(previous, candidate) {
  if (!previous) return 'new';
  const previousStatus = String(previous.status ?? '');
  const candidateStatus = String(candidate?.status ?? '');
  if (previousStatus !== candidateStatus) return 'follow-up';
  const descriptionChanged =
    String(previous.description ?? '') !== String(candidate?.description ?? '');
  const rationaleChanged =
    String(previous.valueRationale ?? '') !== String(candidate?.valueRationale ?? '');
  if (descriptionChanged || rationaleChanged) return 'changed';
  return 'unchanged';
}

function cloneStored(item) {
  return {
    ...item,
    aspects: Array.isArray(item.aspects) ? [...item.aspects] : [],
    sources: Array.isArray(item.sources)
      ? item.sources.map((source) => ({
          ...source,
          flags: Array.isArray(source.flags) ? [...source.flags] : [],
        }))
      : [],
    eventHistory: Array.isArray(item.eventHistory)
      ? item.eventHistory.map((event) => ({
          date: event.date,
          status: event.status,
          change: event.change,
          sources: Array.isArray(event.sources)
            ? event.sources.map((source) => ({
                url: sourceUrl(source),
                role: source && source.role === 'secondary' ? 'secondary' : 'primary',
              }))
            : [],
        }))
      : [],
  };
}

export function applyRun({ state, items, date } = {}) {
  const previousItems =
    state && state.items && typeof state.items === 'object' && !Array.isArray(state.items)
      ? state.items
      : {};

  const nextItems = {};
  for (const [id, item] of Object.entries(previousItems)) {
    if (item && typeof item === 'object') nextItems[id] = cloneStored(item);
  }

  const reportItems = [];
  const events = [];
  const merged = mergeItems(items);

  for (const candidate of merged) {
    const id = candidate.id ?? ideaKey(candidate);
    const previous = previousItems[id] ?? null;
    const change = changeLabel(previous, candidate);

    if (previous && change === 'unchanged') {
      if (!nextItems[id]) nextItems[id] = cloneStored(previous);
      continue;
    }

    const storedSources = Array.isArray(candidate.sources)
      ? candidate.sources.map((source) => ({
          ...source,
          role: source.role === 'secondary' ? 'secondary' : 'primary',
          flags: Array.isArray(source.flags) ? [...source.flags] : [],
        }))
      : [];
    const eventSources = storedSources.map((source) => ({
      url: source.url,
      role: source.role,
    }));
    const event = {
      date,
      status: candidate.status,
      change,
      sources: eventSources,
    };

    const stored = {
      id,
      title: candidate.title,
      description: candidate.description,
      valueRationale: candidate.valueRationale,
      aspects: Array.isArray(candidate.aspects) ? [...candidate.aspects] : [],
      status: candidate.status,
      change,
      sources: storedSources,
      firstSeen: previous ? previous.firstSeen : date,
      lastSeen: date,
      eventHistory: [...(Array.isArray(previous?.eventHistory) ? previous.eventHistory : []), event],
    };

    nextItems[id] = stored;
    events.push(event);
    reportItems.push({
      ...stored,
      kind: candidate.kind,
      scores: candidate.scores,
      flags: Array.isArray(candidate.flags) ? [...candidate.flags] : [],
      conflicting: Boolean(candidate.conflicting),
    });
  }

  return { nextItems, reportItems, events };
}
