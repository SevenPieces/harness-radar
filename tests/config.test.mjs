// Acceptance checks for scripts/lib/config.mjs and the editable config files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseWatchList, parseSettings, loadConfig, resolveOutputDir } from '../scripts/lib/config.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WATCH_LIST_PATH = path.join(ROOT, 'config', 'watch-list.md');
const SETTINGS_PATH = path.join(ROOT, 'config', 'settings.md');
const FIXTURE_SETTINGS_PATH = path.join(ROOT, 'tests', 'fixtures', 'settings.md');

const THIRTEEN_HARNESSES = [
  'DeepSeek/DSH',
  'Claude Code',
  'OpenAI Codex',
  'Gemini CLI',
  'Cursor',
  'GitHub Copilot',
  'Cline',
  'Roo Code',
  'Aider',
  'OpenHands',
  'Goose',
  'OpenClaw',
  'Hermes',
];

const EXPECTED_SETTINGS = {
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
};

const NUMERIC_SETTING_KEYS = [
  'recent_lookback_days',
  'lookback_cap_days',
  'links_per_source',
  'examined_items_per_run',
  'full_item_cap',
  'shortlist_size',
  'min_history_runs',
  'min_history_days',
  'direction_statement_cap',
];

function entryText(entry) {
  return [entry.entry, entry.harness, entry.note, ...(entry.pages ?? [])]
    .filter((v) => v !== undefined && v !== null)
    .join(' ');
}

function assertPublicPageUrl(rawUrl, context) {
  assert.equal(typeof rawUrl, 'string', `${context}: page URL must be a string`);
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    assert.fail(`${context}: page URL is not a valid URL: ${rawUrl}`);
  }
  assert.ok(
    parsed.protocol === 'http:' || parsed.protocol === 'https:',
    `${context}: page URL must be http(s): ${rawUrl}`,
  );
  assert.equal(parsed.username, '', `${context}: page URL must not carry credentials: ${rawUrl}`);
  assert.equal(parsed.password, '', `${context}: page URL must not carry credentials: ${rawUrl}`);
  const host = parsed.hostname.toLowerCase();
  assert.ok(host.length > 0, `${context}: page URL must have a host: ${rawUrl}`);
  assert.ok(
    host !== 'localhost' &&
      host !== '::1' &&
      host !== '[::1]' &&
      !host.endsWith('.local') &&
      !/^127\./.test(host) &&
      !/^10\./.test(host) &&
      !/^192\.168\./.test(host) &&
      !/^169\.254\./.test(host) &&
      !/^172\.(1[6-9]|2\d|3[01])\./.test(host),
    `${context}: page URL must be public, not local/private: ${rawUrl}`,
  );
  assert.ok(host.includes('.'), `${context}: page host should be a public domain: ${rawUrl}`);
}

test('parses starter watch list with all thirteen harnesses and a third-party marketplace', () => {
  const markdown = readFileSync(WATCH_LIST_PATH, 'utf8');
  const entries = parseWatchList(markdown);
  assert.ok(Array.isArray(entries), 'parseWatchList must return an array');
  assert.ok(entries.length >= 14, 'starter watch list should have the 13 harnesses plus at least one marketplace entry');

  for (const entry of entries) {
    assert.equal(typeof entry.entry, 'string', 'watch-list entry must have a string entry name');
    assert.equal(typeof entry.harness, 'string', 'watch-list entry must have a string harness');
    assert.ok(entry.entry.trim().length > 0, 'watch-list entry name must not be empty');
    assert.ok(entry.harness.trim().length > 0, 'watch-list entry harness must not be empty');
    assert.ok(Array.isArray(entry.pages), 'watch-list entry must have a pages array');
    assert.equal(typeof entry.note, 'string', 'watch-list entry must have a note string');
  }

  for (const name of THIRTEEN_HARNESSES) {
    const lower = name.toLowerCase();
    const found = entries.some((entry) => {
      const text = entryText(entry).toLowerCase();
      if (text.includes(lower)) return true;
      if (lower === 'deepseek/dsh') return /deepseek\s*\/?\s*dsh|deepseek/.test(text);
      return false;
    });
    assert.ok(found, `starter watch list is missing harness: ${name}`);
  }

  const hasMarketplace = entries.some((entry) => /marketplace/i.test(entryText(entry)));
  assert.ok(hasMarketplace, 'starter watch list must include at least one third-party marketplace entry');
});

test('each watch-list entry names one or more public page URLs', () => {
  const entries = parseWatchList(readFileSync(WATCH_LIST_PATH, 'utf8'));
  assert.ok(entries.length > 0, 'watch list must not be empty');
  for (const entry of entries) {
    const context = `watch-list entry "${entry.entry}"`;
    assert.ok(Array.isArray(entry.pages), `${context}: pages must be an array`);
    assert.ok(entry.pages.length >= 1, `${context}: must name one or more pages`);
    for (const pageUrl of entry.pages) {
      assertPublicPageUrl(pageUrl, context);
    }
  }
});

test('adding or removing a watch-list row changes configured sources without code change', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hr-config-'));
  try {
    const settingsPath = path.join(dir, 'settings.md');
    const watchListPath = path.join(dir, 'watch-list.md');
    writeFileSync(settingsPath, readFileSync(FIXTURE_SETTINGS_PATH, 'utf8'), 'utf8');

    const header = '| entry | harness | pages | note |\n|---|---|---|---|\n';
    const alphaRow = '| Alpha Harness | Alpha | https://alpha.example.com/releases | release notes |\n';
    const betaRow = '| Beta Harness | Beta | https://beta.example.com/changelog | changelog |\n';
    const gammaRow = '| Gamma Harness | Gamma | https://gamma.example.com/docs | documentation |\n';

    writeFileSync(watchListPath, `# Watch list\n\n${header}${alphaRow}${betaRow}`, 'utf8');
    const base = loadConfig({ watchListPath, settingsPath });
    assert.ok(Array.isArray(base.watchList), 'loadConfig must return watchList');
    assert.equal(base.watchList.length, 2, 'base watch list should configure two sources');
    assert.deepEqual(
      base.watchList.map((e) => e.entry).sort(),
      ['Alpha Harness', 'Beta Harness'],
    );
    assert.equal(base.settings.timezone, 'Asia/Shanghai', 'loadConfig must parse settings too');

    // Add a row: no code change, next load includes the new configured source.
    writeFileSync(watchListPath, `# Watch list\n\n${header}${alphaRow}${betaRow}${gammaRow}`, 'utf8');
    const added = loadConfig({ watchListPath, settingsPath });
    assert.equal(added.watchList.length, 3, 'adding a row must add a configured source');
    const gamma = added.watchList.find((e) => e.entry === 'Gamma Harness');
    assert.ok(gamma, 'added watch-list row must be parsed');
    assert.deepEqual(gamma.pages, ['https://gamma.example.com/docs']);

    // Remove a row: no code change, next load drops the removed source.
    writeFileSync(watchListPath, `# Watch list\n\n${header}${betaRow}`, 'utf8');
    const removed = loadConfig({ watchListPath, settingsPath });
    assert.equal(removed.watchList.length, 1, 'removing a row must drop the configured source');
    assert.equal(removed.watchList[0].entry, 'Beta Harness');
    assert.ok(
      !removed.watchList.some((e) => entryText(e).includes('Alpha Harness')),
      'removed watch-list row must not remain configured',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('parses the ten settings defaults from settings.md', () => {
  const settings = parseSettings(readFileSync(SETTINGS_PATH, 'utf8'));
  assert.deepEqual(
    Object.keys(settings).sort(),
    Object.keys(EXPECTED_SETTINGS).sort(),
    'settings must expose exactly the ten documented keys',
  );
  for (const key of NUMERIC_SETTING_KEYS) {
    assert.equal(typeof settings[key], 'number', `${key} must be parsed as a number`);
  }
  assert.deepEqual(settings, EXPECTED_SETTINGS);
});

test('resolves HARNESS_RADAR_DIR when set and ~/.local/share/harness-radar otherwise', () => {
  const homeDir = '/home/example-user';
  const expectedDefault = path.join(homeDir, '.local', 'share', 'harness-radar');

  assert.equal(
    resolveOutputDir({ env: { HARNESS_RADAR_DIR: '/var/tmp/radar-out' }, homeDir }),
    '/var/tmp/radar-out',
  );
  assert.equal(
    resolveOutputDir({ env: { HARNESS_RADAR_DIR: '/var/tmp/radar-out', OTHER: 'x' }, homeDir }),
    '/var/tmp/radar-out',
  );
  assert.equal(resolveOutputDir({ env: {}, homeDir }), expectedDefault);
  assert.equal(
    resolveOutputDir({ env: { HARNESS_RADAR_DIR: '' }, homeDir }),
    expectedDefault,
    'empty HARNESS_RADAR_DIR falls back to the default directory',
  );
});
