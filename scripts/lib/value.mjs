// RU-8 value rubric: novelty/significance, usefulness, and evidence scored 0-2.
// Popularity, mention volume, announcement activity, and setup fit are excluded
// (ignored/zero). Include only total >= 4, evidence >= 1, a non-empty value
// rationale, and at least one usable public source link.
import { isUsablePublicLink } from './sources.mjs';

export const IDEA_KINDS = Object.freeze([
  'capability',
  'feature',
  'plugin',
  'skill',
  'tool',
  'protocol',
  'marketplace-addition',
  'approach',
]);

function clampScore(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  if (n < 0) return 0;
  if (n > 2) return 2;
  return n;
}

function scoreBreakdown(item) {
  const scores = item && typeof item.scores === 'object' && item.scores ? item.scores : {};
  const novelty = clampScore(scores.novelty);
  const usefulness = clampScore(scores.usefulness);
  const evidence = clampScore(scores.evidence);
  return { novelty, usefulness, evidence, total: novelty + usefulness + evidence };
}

function hasUsablePublicLink(item) {
  if (!item || !Array.isArray(item.sources)) return false;
  return item.sources.some((source) => {
    const url = typeof source === 'string' ? source : source && source.url;
    return isUsablePublicLink(url);
  });
}

export function isAboveThreshold(item) {
  if (!item || typeof item !== 'object') return false;
  if (!IDEA_KINDS.includes(item.kind)) return false;
  const { total, evidence } = scoreBreakdown(item);
  if (total < 4) return false;
  if (evidence < 1) return false;
  if (!hasUsablePublicLink(item)) return false;
  if (typeof item.valueRationale !== 'string' || item.valueRationale.trim().length === 0) {
    return false;
  }
  return true;
}

function compareRanked(a, b) {
  const scoreA = scoreBreakdown(a.item);
  const scoreB = scoreBreakdown(b.item);
  if (scoreB.total !== scoreA.total) return scoreB.total - scoreA.total;
  if (scoreB.evidence !== scoreA.evidence) return scoreB.evidence - scoreA.evidence;
  if (scoreB.novelty !== scoreA.novelty) return scoreB.novelty - scoreA.novelty;
  return a.index - b.index;
}

export function judgeValue(items, { shortlistSize = 5, fullItemCap = 40 } = {}) {
  const list = Array.isArray(items) ? items : [];
  const omitted = [];
  const eligible = [];

  list.forEach((item, index) => {
    if (isAboveThreshold(item)) {
      eligible.push({ item, index });
    } else {
      omitted.push(item);
    }
  });

  eligible.sort(compareRanked);

  const fullCap = Number.isFinite(Number(fullItemCap)) ? Math.max(0, Number(fullItemCap)) : 40;
  const shortCap = Number.isFinite(Number(shortlistSize)) ? Math.max(0, Number(shortlistSize)) : 5;

  const reported = eligible.slice(0, fullCap).map((entry) => entry.item);
  const unreported = eligible.slice(fullCap).map((entry) => entry.item);
  const shortlist = eligible
    .slice(0, Math.min(shortCap, fullCap))
    .map((entry) => entry.item);

  return { reported, omitted, unreported, shortlist };
}
