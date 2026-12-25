// Editable Markdown-table configuration for Harness Radar:
// - config/watch-list.md (columns: entry, harness, pages, note)
// - config/settings.md (columns: key, value, note)
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export const DEFAULT_SETTINGS = Object.freeze({
  recent_lookback_days: 7,
  lookback_cap_days: 28,
  links_per_source: 8,
  examined_items_per_run: 160,
  full_item_cap: 60,
  shortlist_size: 5,
  timezone: 'Asia/Shanghai',
  min_history_runs: 3,
  min_history_days: 14,
  direction_statement_cap: 5,
});

const SETTING_KEYS = Object.keys(DEFAULT_SETTINGS);

function isSeparator(cells) {
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s+/g, '')));
}

function splitRow(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|')) return null;
  const body = trimmed.endsWith('|') ? trimmed.slice(1, -1) : trimmed.slice(1);
  return body.split('|').map((cell) => cell.trim());
}

function parseTables(markdown) {
  const lines = String(markdown ?? '').split(/\r?\n/);
  const rows = [];
  let index = 0;
  while (index < lines.length) {
    const headerCells = splitRow(lines[index]);
    if (!headerCells || index + 1 >= lines.length) {
      index += 1;
      continue;
    }
    const separatorCells = splitRow(lines[index + 1]);
    if (!separatorCells || !isSeparator(separatorCells)) {
      index += 1;
      continue;
    }
    const headers = headerCells.map((cell) => cell.toLowerCase());
    index += 2;
    while (index < lines.length) {
      const cells = splitRow(lines[index]);
      if (!cells) break;
      if (isSeparator(cells)) {
        index += 1;
        continue;
      }
      const row = {};
      for (let i = 0; i < headers.length; i += 1) {
        row[headers[i]] = cells[i] ?? '';
      }
      rows.push(row);
      index += 1;
    }
  }
  return rows;
}

function splitPages(value) {
  return String(value ?? '')
    .split(/\s*,\s*/)
    .map((page) => page.trim())
    .filter((page) => page.length > 0);
}

export function parseWatchList(markdown) {
  const rows = parseTables(markdown);
  const entries = [];
  for (const row of rows) {
    if (!Object.prototype.hasOwnProperty.call(row, 'entry') || !Object.prototype.hasOwnProperty.call(row, 'pages')) {
      continue;
    }
    const entry = String(row.entry ?? '').trim();
    if (entry.length === 0) continue;
    entries.push({
      entry,
      harness: String(row.harness ?? '').trim(),
      pages: splitPages(row.pages),
      note: String(row.note ?? '').trim(),
    });
  }
  return entries;
}

function parseSettingValue(key, raw) {
  const value = String(raw ?? '').trim();
  if (key === 'timezone') return value || DEFAULT_SETTINGS.timezone;
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value);
  return value;
}

export function parseSettings(markdown) {
  const rows = parseTables(markdown);
  const settings = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    if (!Object.prototype.hasOwnProperty.call(row, 'key')) continue;
    const key = String(row.key ?? '').trim();
    if (!SETTING_KEYS.includes(key)) continue;
    settings[key] = parseSettingValue(key, row.value);
  }
  return settings;
}

export function loadConfig({ watchListPath, settingsPath } = {}) {
  if (typeof watchListPath !== 'string' || watchListPath.length === 0) {
    throw new Error('watch-list path is required');
  }
  if (typeof settingsPath !== 'string' || settingsPath.length === 0) {
    throw new Error('settings path is required');
  }
  const watchList = parseWatchList(readFileSync(watchListPath, 'utf8'));
  const settings = parseSettings(readFileSync(settingsPath, 'utf8'));
  return { watchList, settings };
}

export function resolveOutputDir({ env = process.env, homeDir = homedir() } = {}) {
  const override = env && typeof env.HARNESS_RADAR_DIR === 'string' ? env.HARNESS_RADAR_DIR : '';
  if (override.length > 0) return override;
  return path.join(homeDir || homedir(), '.local', 'share', 'harness-radar');
}
