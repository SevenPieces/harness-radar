// Source-link rules, status classification, sanitization, and contradictory
// source detection for Harness Radar. Fetched content is inert data only.
import { isPublicHttpUrl } from './robots.mjs';

export function isUsablePublicLink(url) {
  return isPublicHttpUrl(url);
}

export function sanitizeText(text) {
  if (text === null || text === undefined) return '';
  let out = String(text);
  // Strip HTML tags so untrusted payload markup never renders as HTML.
  out = out.replace(/<[^>]*>/g, ' ');
  // Neutralize executable Markdown link targets.
  out = out.replace(/\[([^\]]*)\]\(\s*(?:javascript|data|vbscript):[^)]*\)?/gi, '$1');
  out = out.replace(/\]\(\s*(?:javascript|data|vbscript):[^)\s]*\)?/gi, ']');
  // Escape any remaining angle brackets so no raw tag can be formed.
  out = out.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return out.trim();
}

export function classifyStatus(status) {
  const normalized = String(status ?? '').trim().toLowerCase();
  if (normalized === 'announced' || normalized === 'shipped' || normalized === 'unclear') {
    return normalized;
  }
  return 'unclear';
}

function normalizeFlags(flags) {
  if (Array.isArray(flags)) {
    return [...new Set(flags.map((flag) => String(flag).trim()).filter((flag) => flag.length > 0))];
  }
  if (flags && typeof flags === 'object') {
    return Object.keys(flags).filter((key) => flags[key]);
  }
  if (typeof flags === 'string' && flags.trim().length > 0) return [flags.trim()];
  return [];
}

function claimKey(claim) {
  return sanitizeText(claim).trim().toLowerCase().replace(/\s+/g, ' ');
}

export function normalizeSources(sources) {
  const input = Array.isArray(sources) ? sources : [];
  const kept = [];
  for (const raw of input) {
    const source = typeof raw === 'string' ? { url: raw } : raw;
    if (!source || typeof source !== 'object') continue;
    if (!isUsablePublicLink(source.url)) continue;
    const normalized = {
      url: source.url,
      role: source.role === 'secondary' ? 'secondary' : 'primary',
      flags: normalizeFlags(source.flags),
    };
    if (source.date !== undefined && source.date !== null) normalized.date = source.date;
    if (source.status !== undefined && source.status !== null && String(source.status).trim() !== '') {
      normalized.status = classifyStatus(source.status);
    }
    if (source.claim !== undefined && source.claim !== null) {
      normalized.claim = sanitizeText(source.claim);
    }
    kept.push(normalized);
  }

  const aggregateFlags = new Set();
  for (const source of kept) {
    for (const flag of source.flags) aggregateFlags.add(flag);
  }

  let conflicting = false;
  const statuses = new Set(
    kept.filter((source) => source.status !== undefined).map((source) => source.status),
  );
  if (statuses.size > 1) conflicting = true;
  const claims = new Set(
    kept
      .filter((source) => typeof source.claim === 'string' && source.claim.trim().length > 0)
      .map((source) => claimKey(source.claim)),
  );
  if (claims.size > 1) conflicting = true;
  if (conflicting) aggregateFlags.add('conflicting-sources');

  return {
    usable: kept.length > 0,
    sources: kept,
    flags: Array.from(aggregateFlags),
    conflicting,
  };
}

export function omitLinkless(items) {
  const list = Array.isArray(items) ? items : [];
  const reported = [];
  const omitted = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') {
      omitted.push(item);
      continue;
    }
    const normalized = normalizeSources(item.sources);
    if (!normalized.usable) {
      omitted.push({ ...item, reason: 'no usable public source link' });
      continue;
    }
    const flags = [...new Set([...normalizeFlags(item.flags), ...normalized.flags])];
    reported.push({
      ...item,
      sources: normalized.sources,
      flags,
      conflicting: Boolean(item.conflicting) || normalized.conflicting,
    });
  }
  return { reported, omitted };
}
