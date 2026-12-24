#!/usr/bin/env node
// Harness Radar CLI (RU-3): user-invoked only, no scheduler or server.
//   node scripts/harness-radar.mjs plan
//   node scripts/harness-radar.mjs finalize --candidates <path> [--date YYYY-MM-DD]
//       [--watch-list <path>] [--settings <path>] [--output-dir <path>]
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadConfig, resolveOutputDir } from './lib/config.mjs';
import { resolveCaps, formatDate, computeWindow } from './lib/window.mjs';
import { boundedScan } from './lib/scan.mjs';
import { normalizeSources, omitLinkless, sanitizeText, classifyStatus } from './lib/sources.mjs';
import { ASPECTS, validateAspects, aspectCoverage } from './lib/aspects.mjs';
import { judgeValue } from './lib/value.mjs';
import { applyRun } from './lib/merge.mjs';
import { STATE_VERSION, loadState, validateState } from './lib/state.mjs';
import { advanceRun } from './lib/advance.mjs';
import { renderDigest, renderSeenItems, renderCoverageNote } from './lib/digest.mjs';
import { deriveDirection } from './lib/direction.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_WATCH_LIST = path.join(ROOT, 'config', 'watch-list.md');
const DEFAULT_SETTINGS = path.join(ROOT, 'config', 'settings.md');
const KNOWN_OPTIONS = new Set(['candidates', 'date', 'watch-list', 'settings', 'output-dir']);
const ALL_ASPECT_KEYS = ASPECTS.map((aspect) => aspect.key);

function parseArgs(argv) {
  const args = [...argv];
  const command = args.shift();
  const options = {};
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i];
    if (!token.startsWith('--')) {
      throw new Error(`unexpected argument: ${token}`);
    }
    const eq = token.indexOf('=');
    let key;
    let value;
    if (eq !== -1) {
      key = token.slice(2, eq);
      value = token.slice(eq + 1);
    } else {
      key = token.slice(2);
      value = args[i + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new Error(`missing value for --${key}`);
      }
      i += 1;
    }
    if (!KNOWN_OPTIONS.has(key)) {
      throw new Error(`unknown option --${key}`);
    }
    options[key] = value;
  }
  return { command, options };
}

function validateDateString(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`invalid --date value "${String(value)}": expected YYYY-MM-DD`);
  }
  const [year, month, day] = value.split('-').map(Number);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    throw new Error(`invalid --date value "${value}": not a real calendar day`);
  }
  return value;
}

function resolvePaths(options) {
  return {
    watchListPath: options['watch-list'] ?? DEFAULT_WATCH_LIST,
    settingsPath: options.settings ?? DEFAULT_SETTINGS,
    outputDir:
      options['output-dir'] ?? resolveOutputDir({ env: process.env, homeDir: homedir() }),
  };
}

function readCandidates(candidatesPath) {
  if (typeof candidatesPath !== 'string' || candidatesPath.length === 0) {
    throw new Error('finalize requires --candidates <path> (missing candidates input)');
  }
  let rawText;
  try {
    rawText = readFileSync(candidatesPath, 'utf8');
  } catch (error) {
    throw new Error(
      `cannot read candidates file "${candidatesPath}": ${error && error.message ? error.message : String(error)}`,
    );
  }
  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch (error) {
    throw new Error(
      `invalid candidates JSON in "${candidatesPath}": ${error && error.message ? error.message : String(error)}`,
    );
  }
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    !Array.isArray(payload.items)
  ) {
    throw new Error(
      `invalid candidates input in "${candidatesPath}": expected a JSON object with an items array`,
    );
  }
  return {
    items: payload.items,
    pages: Array.isArray(payload.pages) ? payload.pages : [],
    sourceStatuses: Array.isArray(payload.sourceStatuses) ? payload.sourceStatuses : [],
  };
}

function runPlan(options) {
  const { watchListPath, settingsPath, outputDir } = resolvePaths(options);
  const { settings } = loadConfig({ watchListPath, settingsPath });
  const date = options.date
    ? validateDateString(options.date)
    : formatDate(new Date(), settings.timezone);
  const statePath = path.join(outputDir, 'harness-radar-state.json');
  const state = loadState(statePath);
  const window = computeWindow({ lastSuccessfulRun: state.lastSuccessfulRun, today: date, settings });
  const caps = resolveCaps(settings);
  process.stdout.write(`${JSON.stringify({ date, window, caps, settings }, null, 2)}\n`);
}

function prepareItems(rawItems) {
  const prepared = [];
  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('invalid candidates input: each item must be an object');
    }
    const aspects = validateAspects(raw.aspects);
    const normalized = normalizeSources(raw.sources);
    const flags = [];
    const pushFlag = (flag) => {
      const value = String(flag);
      if (value.trim().length > 0 && !flags.includes(value)) flags.push(value);
    };
    if (Array.isArray(raw.flags)) raw.flags.forEach(pushFlag);
    normalized.flags.forEach(pushFlag);
    prepared.push({
      ...raw,
      title: sanitizeText(raw.title ?? ''),
      description: sanitizeText(raw.description ?? ''),
      valueRationale: sanitizeText(raw.valueRationale ?? ''),
      aspects,
      status: classifyStatus(raw.status),
      sources: normalized.sources,
      flags,
      conflicting: Boolean(raw.conflicting) || normalized.conflicting,
    });
  }
  return prepared;
}

function runFinalize(options) {
  const candidates = readCandidates(options.candidates);
  const { watchListPath, settingsPath, outputDir } = resolvePaths(options);
  const { watchList, settings } = loadConfig({ watchListPath, settingsPath });
  const date = options.date
    ? validateDateString(options.date)
    : formatDate(new Date(), settings.timezone);
  const caps = resolveCaps(settings);

  const statePath = path.join(outputDir, 'harness-radar-state.json');
  const priorState = loadState(statePath);
  const window = computeWindow({ lastSuccessfulRun: priorState.lastSuccessfulRun, today: date, settings });

  // Robots results and fetch statuses supplied by the agent's fetch step.
  const robotsByUrl = {};
  const statusByUrl = new Map();
  for (const entry of candidates.sourceStatuses) {
    if (!entry || typeof entry !== 'object' || typeof entry.url !== 'string') continue;
    if (entry.robots) robotsByUrl[entry.url] = entry.robots;
    if (typeof entry.status === 'string') {
      statusByUrl.set(entry.url, entry.status.trim().toLowerCase());
    }
  }
  for (const page of candidates.pages) {
    if (!page || typeof page !== 'object' || typeof page.url !== 'string') continue;
    if (page.robots && !Object.prototype.hasOwnProperty.call(robotsByUrl, page.url)) {
      robotsByUrl[page.url] = page.robots;
    }
  }
  const pagesForScan = candidates.pages.filter((page) => {
    if (!page || typeof page !== 'object') return false;
    const status = statusByUrl.get(page.url);
    return !status || status === 'checked';
  });

  const scan = boundedScan({
    watchList,
    pages: pagesForScan,
    settings,
    robotsByUrl,
  });

  for (const skipped of scan.skipped) {
    const status = statusByUrl.get(skipped.url);
    if (!status || status === 'checked') continue;
    skipped.status = status;
    if (status === 'auth-required') {
      skipped.reason = 'auth-required: source requires authentication and is never fetched';
    } else if (status === 'restricted') {
      skipped.reason = 'restricted by robots or access rules: source is restricted';
    } else if (status === 'failed') {
      skipped.reason = 'failed: source fetch failed';
    } else {
      skipped.reason = 'skipped: source skipped for this run';
    }
  }

  const failed = scan.skipped.filter((entry) => entry.status === 'failed');
  const skipped = scan.skipped.filter((entry) => entry.status !== 'failed');

  const cutByCap = [];
  if (scan.unexamined && scan.unexamined.count > 0) {
    const details = Array.isArray(scan.unexamined.details)
      ? scan.unexamined.details
      : scan.unexamined.urls.map((url) => ({ url }));
    for (const detail of details) {
      cutByCap.push({
        entry: detail.entry,
        url: detail.url,
        reason: 'cut by a configured cap',
        count: 1,
      });
    }
  }

  // Candidate items: validate aspects, normalize sources, omit linkless, judge value.
  const prepared = prepareItems(candidates.items);
  const { reported: linkChecked, omitted: linklessOmitted } = omitLinkless(prepared);
  const valueResult = judgeValue(linkChecked, {
    shortlistSize: caps.shortlistSize,
    fullItemCap: caps.fullItemCap,
  });

  const runResult = applyRun({ state: priorState, items: valueResult.reported, date });
  const fullItems = runResult.reportItems;
  const shortlistItems = fullItems.slice(0, caps.shortlistSize);

  const runCounts = {
    checked: Array.isArray(scan.checked) ? scan.checked.length : 0,
    skipped: skipped.length,
    failed: failed.length,
    cutByCap: scan.unexamined ? scan.unexamined.count : 0,
    reported: fullItems.length,
  };

  const nextState = {
    version: STATE_VERSION,
    updatedAt: new Date().toISOString(),
    lastSuccessfulRun: date,
    runs: [
      ...(Array.isArray(priorState.runs) ? priorState.runs : []),
      { date, window, counts: runCounts },
    ],
    items: runResult.nextItems,
  };
  validateState(nextState);

  // Direction analysis reads the seen records and event histories (including
  // this run) without mutating them or changing item selection/change labels.
  const directionResult = deriveDirection({
    items: fullItems,
    state: nextState,
    today: date,
    settings,
  });

  const gap =
    window.capped && window.uncoveredInterval
      ? {
          from: window.uncoveredInterval.from,
          to: window.uncoveredInterval.to,
          capDays: window.capDays,
        }
      : null;

  const skippedForCoverage = scan.skipped.map((entry) => ({
    ...entry,
    aspects: Array.isArray(entry.aspects) ? entry.aspects : ALL_ASPECT_KEYS,
  }));
  const hasUnexamined = Boolean(scan.unexamined && scan.unexamined.count > 0);
  const unexaminedForCoverage = hasUnexamined
    ? {
        ...scan.unexamined,
        aspects: Array.isArray(scan.unexamined.aspects)
          ? scan.unexamined.aspects
          : ALL_ASPECT_KEYS,
      }
    : scan.unexamined;
  const capsHit = [...(Array.isArray(scan.appliedCaps?.hitCaps) ? scan.appliedCaps.hitCaps : [])];
  if (valueResult.unreported.length > 0) capsHit.push('full_item_cap');

  const aspectCov = aspectCoverage({
    items: fullItems,
    skipped: skippedForCoverage,
    unexamined: unexaminedForCoverage,
    unreported: valueResult.unreported,
    capsHit,
  });

  const coverageNote = renderCoverageNote({
    checked: Array.isArray(scan.checked) ? scan.checked : [],
    skipped: skipped.map((entry) => ({ entry: entry.entry, url: entry.url, reason: entry.reason })),
    failed: failed.map((entry) => ({ entry: entry.entry, url: entry.url, reason: entry.reason })),
    cutByCap,
    gap,
    aspectCoverage: aspectCov,
    appliedCaps: scan.appliedCaps,
  });

  const disclosures = [];
  if (valueResult.unreported.length > 0) {
    const titles = valueResult.unreported
      .map((item) => sanitizeText(item.title ?? item.id ?? 'Untitled item'))
      .join(', ');
    const affectedAspects = [];
    for (const item of valueResult.unreported) {
      for (const aspect of Array.isArray(item.aspects) ? item.aspects : []) {
        if (!affectedAspects.includes(aspect)) affectedAspects.push(aspect);
      }
    }
    disclosures.push(
      `Unreported items cut by the full item cap (${caps.fullItemCap}): ${valueResult.unreported.length} item(s) not reported: ${titles}${
        affectedAspects.length > 0 ? ` (affected aspects: ${affectedAspects.join(', ')})` : ''
      }`,
    );
  }
  if (hasUnexamined) {
    disclosures.push(
      `Unexamined remainder cut by configured caps: ${scan.unexamined.count} link(s) named in the coverage note.`,
    );
  }
  if (linklessOmitted.length > 0) {
    disclosures.push(
      `Omitted linkless items: ${linklessOmitted
        .map((item) => sanitizeText(item.title ?? item.id ?? 'Untitled item'))
        .join(', ')}`,
    );
  }

  const digestMarkdown = renderDigest({
    date,
    window,
    shortlist: shortlistItems,
    items: fullItems,
    coverageNote,
    directionSection: directionResult,
    disclosures,
  });

  const seenItemsMarkdown = renderSeenItems(nextState);
  const result = advanceRun({
    outputDir,
    digestFileName: `harness-radar-${date}.md`,
    digestMarkdown,
    nextState,
    seenItemsMarkdown,
    hooks: {},
  });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

function main() {
  const { command, options } = parseArgs(process.argv.slice(2));
  if (command === 'plan') {
    runPlan(options);
    return;
  }
  if (command === 'finalize') {
    runFinalize(options);
    return;
  }
  throw new Error(
    'usage: node scripts/harness-radar.mjs plan | finalize --candidates <path> [--date YYYY-MM-DD] [--watch-list <path>] [--settings <path>] [--output-dir <path>]',
  );
}

try {
  main();
} catch (error) {
  const message = error && error.message ? error.message : String(error);
  process.stderr.write(`harness-radar: ${message}\n`);
  process.exitCode = 1;
}
