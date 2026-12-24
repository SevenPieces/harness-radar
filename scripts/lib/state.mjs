// Versioned local state for Harness Radar (schema version 1).
import { readFileSync } from 'node:fs';

export const STATE_VERSION = 1;

export function emptyState() {
  return {
    version: STATE_VERSION,
    updatedAt: null,
    lastSuccessfulRun: null,
    runs: [],
    items: {},
  };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function validateState(obj) {
  if (!isPlainObject(obj)) {
    throw new Error('invalid state: expected a JSON object');
  }
  if (obj.version !== STATE_VERSION) {
    throw new Error(
      `invalid state: unsupported or missing version (expected ${STATE_VERSION}, got ${String(obj.version)})`,
    );
  }
  if (obj.lastSuccessfulRun !== null && typeof obj.lastSuccessfulRun !== 'string') {
    throw new Error('invalid state: lastSuccessfulRun must be a date string or null');
  }
  if (!Array.isArray(obj.runs)) {
    throw new Error('invalid state: runs must be an array');
  }
  for (const run of obj.runs) {
    if (!isPlainObject(run)) {
      throw new Error('invalid state: each runs entry must be an object');
    }
    if (typeof run.date !== 'string') {
      throw new Error('invalid state: runs[].date must be a string');
    }
    if (run.window !== undefined && !isPlainObject(run.window)) {
      throw new Error('invalid state: runs[].window must be an object');
    }
    if (run.counts !== undefined && !isPlainObject(run.counts)) {
      throw new Error('invalid state: runs[].counts must be an object');
    }
  }
  if (!isPlainObject(obj.items)) {
    throw new Error('invalid state: items must be an object map');
  }
  for (const [id, item] of Object.entries(obj.items)) {
    if (!isPlainObject(item)) {
      throw new Error(`invalid state: item ${id} must be an object`);
    }
    if (typeof item.id !== 'string') {
      throw new Error(`invalid state: item ${id} must carry a string id`);
    }
    if (!Array.isArray(item.eventHistory)) {
      throw new Error(`invalid state: item ${id} must carry an eventHistory array`);
    }
  }
  return obj;
}

export function loadState(statePath) {
  let text;
  try {
    text = readFileSync(statePath, 'utf8');
  } catch (error) {
    if (error && error.code === 'ENOENT') return emptyState();
    throw error;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`invalid state JSON in ${statePath}: ${error.message}`, { cause: error });
  }
  return validateState(parsed);
}
