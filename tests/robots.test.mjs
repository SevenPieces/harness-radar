// Acceptance checks for scripts/lib/robots.mjs (RFC 9309, user agent harness-radar/1.0).
import test from 'node:test';
import assert from 'node:assert/strict';

import { USER_AGENT, isPublicHttpUrl, evaluateRobots } from '../scripts/lib/robots.mjs';

function evaluate(url, status, body) {
  return evaluateRobots({ url, robots: { status, body } });
}

const ALLOW_ALL_BODY = 'User-agent: *\nAllow: /\n';

test('applies harness-radar/1.0 rules with asterisk fallback', () => {
  assert.equal(USER_AGENT, 'harness-radar/1.0', 'user agent must be exactly harness-radar/1.0');

  const fallbackBody = [
    'User-agent: *',
    'Disallow: /private/',
    '',
    'User-agent: other-bot',
    'Disallow: /',
    '',
  ].join('\n');

  const allowed = evaluate('https://example.com/docs/page', 200, fallbackBody);
  assert.equal(allowed.allowed, true, 'with no harness-radar group, * rules must apply and allow /docs/page');
  assert.equal(allowed.status, 'allowed');

  const restricted = evaluate('https://example.com/private/secret', 200, fallbackBody);
  assert.equal(restricted.allowed, false, '* Disallow /private/ must restrict the harness-radar agent');
  assert.equal(restricted.status, 'restricted');

  const specificBody = [
    'User-agent: *',
    'Disallow: /',
    '',
    'User-agent: harness-radar/1.0',
    'Disallow: /secret/',
    '',
  ].join('\n');
  assert.equal(
    evaluate('https://example.com/docs', 200, specificBody).allowed,
    true,
    'a harness-radar/1.0 group must take precedence over the * group',
  );
  assert.equal(
    evaluate('https://example.com/secret/page', 200, specificBody).allowed,
    false,
    'the harness-radar/1.0 group rules must apply',
  );
});

test('honours 2xx rules, 4xx allow-all and 5xx disallow-all', () => {
  const disallowAll = 'User-agent: *\nDisallow: /\n';

  assert.equal(
    evaluate('https://example.com/a', 200, disallowAll).allowed,
    false,
    '2xx robots with Disallow / must restrict',
  );
  assert.equal(
    evaluate('https://example.com/a', 200, 'User-agent: *\nDisallow:\n').allowed,
    true,
    '2xx robots with empty Disallow must allow',
  );

  for (const status of [403, 404, 410]) {
    const result = evaluate('https://example.com/any/page', status, disallowAll);
    assert.equal(result.allowed, true, `robots status ${status} (4xx) means allow-all`);
    assert.equal(result.status, 'allowed');
  }

  const serverError = evaluate('https://example.com/any/page', 500, null);
  assert.equal(serverError.allowed, false, 'robots status 500 (5xx) means disallow-all');
  assert.equal(serverError.status, 'restricted');
});

test('longest matching rule wins with * and $ wildcards', () => {
  const body = [
    'User-agent: *',
    'Disallow: /docs/',
    'Allow: /docs/public*',
    'Disallow: /docs/public/secret',
    'Disallow: /*.pdf$',
    'Disallow: /api/*/token',
    '',
  ].join('\n');

  assert.equal(evaluate('https://example.com/docs/page', 200, body).allowed, false);
  assert.equal(
    evaluate('https://example.com/docs/public/guide', 200, body).allowed,
    true,
    'longer Allow: /docs/public* must beat Disallow: /docs/',
  );
  assert.equal(
    evaluate('https://example.com/docs/public/secret/page', 200, body).allowed,
    false,
    'longer Disallow: /docs/public/secret must beat Allow: /docs/public*',
  );
  assert.equal(
    evaluate('https://example.com/files/report.pdf', 200, body).allowed,
    false,
    '$ wildcard must anchor the end of the path',
  );
  assert.equal(
    evaluate('https://example.com/files/report.pdf?download=1', 200, body).allowed,
    true,
    '$ rule must not match when extra query text follows .pdf',
  );
  assert.equal(
    evaluate('https://example.com/api/v1/token', 200, body).allowed,
    false,
    'mid-path * wildcard must match',
  );
  assert.equal(evaluate('https://example.com/api/v1/public', 200, body).allowed, true);

  // Equal-length allow and disallow: RFC 9309 gives the allow rule precedence.
  const tieBody = 'User-agent: *\nDisallow: /same\nAllow: /same\n';
  assert.equal(evaluate('https://example.com/same', 200, tieBody).allowed, true);
});

test('5xx robots response disallows all', () => {
  for (const status of [500, 502, 503]) {
    const url = 'https://example.com/public/page';
    const result = evaluate(url, status, ALLOW_ALL_BODY);
    assert.equal(result.allowed, false, `robots status ${status} must disallow every path`);
    assert.equal(result.status, 'restricted');
    assert.equal(typeof result.reason, 'string');
  }
});

test('disallowed path is restricted and never bypassed', () => {
  const body = 'User-agent: *\nDisallow: /private\n';
  for (const url of [
    'https://example.com/private',
    'https://example.com/private/',
    'https://example.com/private/page',
    'https://example.com/private?x=1',
  ]) {
    const result = evaluate(url, 200, body);
    assert.equal(result.allowed, false, `disallowed path must be restricted: ${url}`);
    assert.equal(result.status, 'restricted');
  }
  assert.equal(evaluate('https://example.com/public', 200, body).allowed, true);
});

test('rejects non-public and credentialed URLs', () => {
  const publicUrls = [
    'https://example.com/docs',
    'http://example.com/releases',
    'https://sub.example.com/path?q=1',
  ];
  for (const url of publicUrls) {
    assert.equal(isPublicHttpUrl(url), true, `expected public URL to be accepted: ${url}`);
  }

  const rejectedNonHttp = [
    'ftp://example.com/file',
    'javascript:alert(1)',
    'mailto:user@example.com',
    'file:///etc/passwd',
    'data:text/html,hi',
    '//example.com/protocol-relative',
    'not a url',
    '',
  ];
  for (const url of rejectedNonHttp) {
    assert.equal(isPublicHttpUrl(url), false, `expected non-http URL to be rejected: ${url}`);
    assert.equal(
      evaluateRobots({ url, robots: { status: 200, body: ALLOW_ALL_BODY } }).allowed,
      false,
      `non-http URL must not be allowed: ${url}`,
    );
  }

  const rejectedCredentialed = [
    'https://user:pass@example.com/x',
    'https://token@example.com/x',
  ];
  for (const url of rejectedCredentialed) {
    assert.equal(isPublicHttpUrl(url), false, `credentialed URL must be rejected: ${url}`);
    const result = evaluateRobots({ url, robots: { status: 200, body: ALLOW_ALL_BODY } });
    assert.equal(result.allowed, false, `credentialed URL must never be allowed: ${url}`);
    assert.ok(
      ['restricted', 'auth-required'].includes(result.status),
      `credentialed URL status must be restricted/auth-required, got ${result.status}`,
    );
  }

  const rejectedPrivate = [
    'http://localhost:8080/x',
    'http://127.0.0.1/x',
    'http://10.0.0.5/x',
    'http://192.168.1.20/x',
    'http://172.16.0.1/x',
    'http://[::1]/x',
    'http://169.254.169.254/latest/meta-data/',
  ];
  for (const url of rejectedPrivate) {
    assert.equal(isPublicHttpUrl(url), false, `private/local URL must be rejected: ${url}`);
    const result = evaluateRobots({ url, robots: { status: 200, body: ALLOW_ALL_BODY } });
    assert.equal(result.allowed, false, `private/local URL must never be allowed: ${url}`);
  }
});

test('auth-required source is never fetched', () => {
  // 401 robots response means the host requires authentication: never fetch it.
  const result = evaluate('https://example.com/members/page', 401, null);
  assert.equal(result.allowed, false, 'auth-required source must not be allowed');
  assert.equal(result.status, 'auth-required');

  // URLs carrying credentials also require authentication and are never fetched.
  const credentialed = evaluate('https://user:pass@example.com/members/page', 200, ALLOW_ALL_BODY);
  assert.equal(credentialed.allowed, false);
  assert.ok(['auth-required', 'restricted'].includes(credentialed.status));
});
