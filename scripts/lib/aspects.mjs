// Fixed four-aspect set (RU-6), item aspect validation, union, and coverage.

export const ASPECTS = Object.freeze([
  { key: 'capabilities', label: 'Capabilities and features' },
  { key: 'extensibility', label: 'Extensibility (plugins, skills, and tools)' },
  { key: 'protocols', label: 'Protocols and integrations' },
  { key: 'ecosystem', label: 'Ecosystem and marketplaces' },
]);

const ASPECT_KEYS = ASPECTS.map((aspect) => aspect.key);

export function validateAspects(tags) {
  if (!Array.isArray(tags)) {
    throw new Error('aspects must be an array of fixed aspect keys');
  }
  const result = [];
  for (const tag of tags) {
    if (typeof tag !== 'string' || !ASPECT_KEYS.includes(tag)) {
      throw new Error(`unknown aspect key: ${String(tag)}`);
    }
    if (!result.includes(tag)) result.push(tag);
  }
  if (result.length === 0) {
    throw new Error('at least one aspect key is required');
  }
  return result;
}

export function unionAspects(a, b) {
  const result = [];
  for (const tag of [...(Array.isArray(a) ? a : []), ...(Array.isArray(b) ? b : [])]) {
    if (typeof tag === 'string' && ASPECT_KEYS.includes(tag) && !result.includes(tag)) {
      result.push(tag);
    }
  }
  return result;
}

function aspectList(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((tag) => typeof tag === 'string' && ASPECT_KEYS.includes(tag));
}

export function aspectCoverage({
  items = [],
  skipped = [],
  unexamined = null,
  unreported = [],
  capsHit = [],
} = {}) {
  const itemAspects = new Set();
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || !Array.isArray(item.aspects)) continue;
    for (const tag of aspectList(item.aspects)) itemAspects.add(tag);
  }

  const affected = new Map();
  const addCause = (key, cause) => {
    if (!affected.has(key)) affected.set(key, []);
    affected.get(key).push(cause);
  };

  for (const entry of Array.isArray(skipped) ? skipped : []) {
    if (!entry || typeof entry !== 'object') continue;
    const keys = aspectList(entry.aspects);
    if (keys.length === 0) continue;
    const detail = entry.reason || entry.status || 'source skipped or failed';
    const name = entry.url ? `${entry.url} (${detail})` : detail;
    for (const key of keys) addCause(key, `affected by skipped or failed source ${name}`);
  }

  if (unexamined && typeof unexamined === 'object') {
    const keys = aspectList(unexamined.aspects);
    if (keys.length > 0) {
      const count = Number(unexamined.count ?? (Array.isArray(unexamined.urls) ? unexamined.urls.length : 0));
      const cause = `affected by ${count || 'some'} item(s) left unexamined by a cap`;
      for (const key of keys) addCause(key, cause);
    }
  }

  const unreportedEntries = Array.isArray(unreported)
    ? unreported
    : unreported && typeof unreported === 'object'
      ? [unreported]
      : [];
  const unreportedAspects = new Set();
  for (const entry of unreportedEntries) {
    if (!entry || !Array.isArray(entry.aspects)) continue;
    for (const tag of aspectList(entry.aspects)) unreportedAspects.add(tag);
  }
  const unreportedCount = Number.isFinite(Number(unreported?.count))
    ? Number(unreported.count)
    : unreportedEntries.length;
  if (unreportedCount > 0 && unreportedAspects.size > 0) {
    const cause = `affected by ${unreportedCount} item(s) cut by the full item cap and not reported`;
    for (const key of unreportedAspects) addCause(key, cause);
  }

  const caps = Array.isArray(capsHit) ? capsHit.filter(Boolean) : [];
  const coverage = [];
  for (const aspect of ASPECTS) {
    const hasItems = itemAspects.has(aspect.key);
    const causes = affected.get(aspect.key) ?? [];
    if (causes.length > 0) {
      const capNote = caps.length > 0 ? ` (cap reached: ${caps.join(', ')})` : '';
      coverage.push({
        key: aspect.key,
        label: aspect.label,
        status: 'partial',
        reason: `${hasItems ? 'items reported, but coverage is partial' : 'coverage is partial with no items reported'}: ${causes.join('; ')}${capNote}`,
      });
    } else if (hasItems) {
      coverage.push({
        key: aspect.key,
        label: aspect.label,
        status: 'covered',
        reason: 'items reported in this run',
      });
    } else {
      coverage.push({
        key: aspect.key,
        label: aspect.label,
        status: 'missing',
        reason: 'no items reported for this aspect and no affected source or cap recorded',
      });
    }
  }
  return coverage;
}
