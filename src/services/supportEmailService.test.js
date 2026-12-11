import test from 'node:test';
import assert from 'node:assert/strict';
import { isRateLimitError, parseRetryAfterMs } from './supportEmailService.js';

test('parses Retry-After seconds and HTTP dates', () => {
  const now = Date.parse('2026-01-01T00:00:00.000Z');

  assert.equal(parseRetryAfterMs('4', now), 4000);
  assert.equal(parseRetryAfterMs('Thu, 01 Jan 2026 00:00:06 GMT', now), 6000);
  assert.equal(parseRetryAfterMs('invalid', now), null);
});

test('recognizes explicit HTTP and SMTP rate-limit responses', () => {
  assert.equal(isRateLimitError({ status: 429 }), true);
  assert.equal(isRateLimitError({ responseCode: 421, response: '4.7.0 rate limit exceeded' }), true);
  assert.equal(isRateLimitError({ responseCode: 550, message: 'Mailbox unavailable' }), false);
});
