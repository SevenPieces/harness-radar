// Public-URL checks and RFC 9309 robots.txt evaluation for Harness Radar.
// User agent: harness-radar/1.0. 2xx rules apply, 4xx allows all except 401
// (authentication required, never fetched), 5xx disallows all. Disallowed or
// authenticated sources are never bypassed.

export const USER_AGENT = 'harness-radar/1.0';

const PRIVATE_V4 = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^0\./,
];

function isPrivateHost(hostname) {
  let host = String(hostname || '').toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true;
  if (PRIVATE_V4.some((pattern) => pattern.test(host))) return true;
  if (host.includes(':')) {
    if (host === '::1' || host === '::' || host === '0:0:0:0:0:0:0:1') return true;
    if (/^fe80:/i.test(host) || /^f[cd][0-9a-f]{2}:/i.test(host)) return true;
    return false;
  }
  if (!host.includes('.')) return true;
  return false;
}

export function isPublicHttpUrl(url) {
  if (typeof url !== 'string') return false;
  const raw = url.trim();
  if (raw.length === 0) return false;
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (!parsed.hostname) return false;
  if (isPrivateHost(parsed.hostname)) return false;
  return true;
}

function normalizeAgent(value) {
  return String(value || '').trim().toLowerCase();
}

function agentMatchesUs(agent) {
  const normalized = normalizeAgent(agent);
  if (normalized === '*') return false;
  return (
    normalized === normalizeAgent(USER_AGENT) ||
    normalized === 'harness-radar' ||
    normalized === 'harness-radar/1.0'
  );
}

function parseRobots(body) {
  const groups = [];
  let current = null;
  let lastWasAgent = false;
  for (const rawLine of String(body ?? '').split(/\r?\n/)) {
    const withoutComment = rawLine.replace(/#.*$/, '').trim();
    if (withoutComment.length === 0) {
      // A blank line ends the current group.
      current = null;
      lastWasAgent = false;
      continue;
    }
    const colon = withoutComment.indexOf(':');
    if (colon === -1) continue;
    const key = withoutComment.slice(0, colon).trim().toLowerCase();
    const value = withoutComment.slice(colon + 1).trim();
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      current.agents.push(value);
      lastWasAgent = true;
    } else if (key === 'allow' || key === 'disallow') {
      if (!current) {
        current = { agents: ['*'], rules: [] };
        groups.push(current);
      }
      if (value.length > 0) {
        current.rules.push({ type: key, pattern: value });
      }
      lastWasAgent = false;
    } else {
      lastWasAgent = false;
    }
  }
  return groups;
}

function escapeRegexChar(ch) {
  return ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function ruleMatches(pattern, targetPath) {
  let pathPattern = pattern;
  let anchored = false;
  if (pathPattern.endsWith('$')) {
    anchored = true;
    pathPattern = pathPattern.slice(0, -1);
  }
  let source = '^';
  for (const ch of pathPattern) {
    source += ch === '*' ? '.*' : escapeRegexChar(ch);
  }
  if (anchored) source += '$';
  try {
    return new RegExp(source).test(targetPath);
  } catch {
    return false;
  }
}

function evaluateAgainstBody(parsed, body) {
  const groups = parseRobots(body);
  const specificRules = [];
  const wildcardRules = [];
  for (const group of groups) {
    if (group.agents.some(agentMatchesUs)) {
      specificRules.push(...group.rules);
    } else if (group.agents.some((agent) => normalizeAgent(agent) === '*')) {
      wildcardRules.push(...group.rules);
    }
  }
  const rules = specificRules.length > 0 ? specificRules : wildcardRules;
  if (rules.length === 0) {
    return { allowed: true, status: 'allowed', reason: 'no matching robots.txt rule; allowed' };
  }

  const targetPath = `${parsed.pathname}${parsed.search}`;
  let best = null;
  for (const rule of rules) {
    if (!ruleMatches(rule.pattern, targetPath)) continue;
    const specificity = rule.pattern.length;
    if (
      !best ||
      specificity > best.specificity ||
      (specificity === best.specificity && rule.type === 'allow' && best.type === 'disallow')
    ) {
      best = { ...rule, specificity };
    }
  }
  if (!best) {
    return { allowed: true, status: 'allowed', reason: 'no matching robots.txt rule; allowed' };
  }
  if (best.type === 'allow') {
    return {
      allowed: true,
      status: 'allowed',
      reason: `allowed by robots.txt rule Allow: ${best.pattern}`,
    };
  }
  return {
    allowed: false,
    status: 'restricted',
    reason: `disallowed by robots.txt rule Disallow: ${best.pattern}`,
  };
}

export function evaluateRobots({ url, robots } = {}) {
  const restricted = (reason) => ({ allowed: false, status: 'restricted', reason });
  const authRequired = (reason) => ({ allowed: false, status: 'auth-required', reason });

  if (typeof url !== 'string' || url.trim().length === 0) {
    return restricted('URL missing or invalid; not fetched');
  }
  let parsed;
  try {
    parsed = new URL(url.trim());
  } catch {
    return restricted('invalid URL; not fetched');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return restricted(`non-http URL scheme ${parsed.protocol}; not fetched`);
  }
  if (parsed.username || parsed.password) {
    return authRequired('URL carries credentials; never fetched');
  }
  if (!isPublicHttpUrl(url)) {
    return restricted('URL is not a public http(s) source; not fetched');
  }

  const status = robots && typeof robots.status === 'number' ? robots.status : null;
  const body = robots && typeof robots.body === 'string' ? robots.body : '';

  if (status === 401) {
    return authRequired('robots.txt returned 401; authentication required; never fetched');
  }
  if (status !== null && status >= 400 && status < 500) {
    return {
      allowed: true,
      status: 'allowed',
      reason: `robots.txt returned ${status}; allow-all per RFC 9309`,
    };
  }
  if (status === null || status >= 500) {
    return restricted(
      `robots.txt returned ${status === null ? 'no response' : status}; disallow-all per RFC 9309`,
    );
  }
  if (status < 200 || status >= 300) {
    return restricted(`robots.txt returned ${status}; treated as disallow-all`);
  }
  return evaluateAgainstBody(parsed, body);
}
