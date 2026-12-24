// Bounded single-pass scan planning and execution for Harness Radar.
// Each configured source page is scanned once; at most links_per_source links
// per source are followed, dated content is ordered newest-first, and at most
// examined_items_per_run items are examined. Auth-required, restricted,
// unreadable, and failed sources are skipped and reported; other sources
// continue.
import { resolveCaps } from './window.mjs';
import { isPublicHttpUrl, evaluateRobots } from './robots.mjs';

export function planScan({ watchList = [], settings = {} } = {}) {
  const sources = [];
  for (const entry of Array.isArray(watchList) ? watchList : []) {
    if (!entry || !Array.isArray(entry.pages)) continue;
    for (const pageUrl of entry.pages) {
      if (!isPublicHttpUrl(pageUrl)) continue;
      sources.push({
        entry: entry.entry,
        harness: entry.harness,
        url: pageUrl,
        note: entry.note ?? '',
      });
    }
  }
  return { sources, caps: resolveCaps(settings) };
}

function normalizeDate(date) {
  if (date instanceof Date) return date.toISOString().slice(0, 10);
  if (typeof date === 'string' && date.length > 0) return date;
  return '';
}

function compareNewestFirst(a, b) {
  const dateA = a.date || '';
  const dateB = b.date || '';
  if (dateA !== dateB) return dateA < dateB ? 1 : -1;
  return a.order - b.order;
}

export function boundedScan({ watchList = [], pages = [], settings = {}, robotsByUrl = {} } = {}) {
  const caps = resolveCaps(settings);
  const { sources } = planScan({ watchList, settings });
  const pagesInput = Array.isArray(pages) ? pages : [];
  const robotsMap = robotsByUrl && typeof robotsByUrl === 'object' ? robotsByUrl : {};

  const passCountBySource = {};
  const checked = [];
  const skipped = [];
  const consideredLinks = [];
  const linkCapCut = [];
  let order = 0;

  for (const source of sources) {
    const key = source.entry || source.url;
    const page = pagesInput.find(
      (candidate) => candidate && typeof candidate === 'object' && candidate.url === source.url,
    );

    if (!page) {
      skipped.push({
        entry: source.entry,
        url: source.url,
        status: 'failed',
        reason: 'failed: source page absent from fetched results',
      });
      continue;
    }

    if (page.requiresAuth === true) {
      skipped.push({
        entry: source.entry,
        url: source.url,
        status: 'auth-required',
        reason: 'auth-required: source requires authentication and is never fetched',
      });
      continue;
    }

    const robots = Object.prototype.hasOwnProperty.call(robotsMap, source.url)
      ? robotsMap[source.url]
      : page.robots;
    const decision = evaluateRobots({ url: source.url, robots });
    if (!decision.allowed) {
      const status = decision.status === 'auth-required' ? 'auth-required' : 'restricted';
      const reason =
        status === 'auth-required'
          ? `auth-required: ${decision.reason}`
          : `restricted by robots: ${decision.reason}`;
      skipped.push({ entry: source.entry, url: source.url, status, reason });
      continue;
    }

    if (page.unreadable === true) {
      skipped.push({
        entry: source.entry,
        url: source.url,
        status: 'skipped',
        reason: 'unreadable: source content could not be read',
      });
      continue;
    }

    passCountBySource[key] = (passCountBySource[key] ?? 0) + 1;
    checked.push({ entry: source.entry, url: source.url });

    const sourceLinks = [];
    for (const rawLink of Array.isArray(page.links) ? page.links : []) {
      if (!rawLink) continue;
      const linkUrl = typeof rawLink === 'string' ? rawLink : rawLink.url;
      if (!isPublicHttpUrl(linkUrl)) continue;
      if (typeof rawLink === 'object' && rawLink.requiresAuth === true) continue;
      const date = typeof rawLink === 'string' ? '' : normalizeDate(rawLink.date);
      sourceLinks.push({
        entry: source.entry,
        url: linkUrl,
        date,
        sourceUrl: source.url,
        order: order++,
      });
    }

    sourceLinks.sort(compareNewestFirst);
    const allowedForSource = sourceLinks.slice(0, caps.linksPerSource);
    const cutForSource = sourceLinks.slice(caps.linksPerSource);
    consideredLinks.push(...allowedForSource);
    for (const cut of cutForSource) {
      linkCapCut.push(cut);
    }
  }

  consideredLinks.sort(compareNewestFirst);
  const examinedRaw = consideredLinks.slice(0, caps.examinedItemsPerRun);
  const examinedCapCut = consideredLinks.slice(caps.examinedItemsPerRun);

  const examined = examinedRaw.map((link) => ({
    entry: link.entry,
    url: link.url,
    date: link.date,
    sourceUrl: link.sourceUrl,
  }));

  const unexaminedEntries = [...linkCapCut, ...examinedCapCut];
  const unexamined = {
    count: unexaminedEntries.length,
    urls: unexaminedEntries.map((link) => link.url),
    details: unexaminedEntries.map((link) => ({
      entry: link.entry,
      url: link.url,
      date: link.date,
      sourceUrl: link.sourceUrl,
    })),
  };

  const hitCaps = [];
  if (linkCapCut.length > 0) hitCaps.push('links_per_source');
  if (examinedCapCut.length > 0) hitCaps.push('examined_items_per_run');

  const appliedCaps = {
    linksPerSource: caps.linksPerSource,
    examinedItemsPerRun: caps.examinedItemsPerRun,
    fullItemCap: caps.fullItemCap,
    shortlistSize: caps.shortlistSize,
    directionStatementCap: caps.directionStatementCap,
    hitCaps,
  };

  return {
    examined,
    skipped,
    checked,
    unexamined,
    appliedCaps,
    passCountBySource,
  };
}
