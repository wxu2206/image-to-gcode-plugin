import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkWebsites } from '../scripts/check-standalone.mjs';

const urls = ['https://imagetogcode.ca/', 'https://image-to-gcode.pages.dev/'];
const html = () => new Response('<title>Image to G-code</title>', {
  headers: { 'Content-Type': 'text/html; charset=utf-8' },
});

function fixture(replies) {
  const requested = [];
  const passed = [];
  const failures = [];
  const options = {
    fetchImpl: async (url) => {
      requested.push(url);
      const reply = replies[requested.length - 1];
      if (reply instanceof Error) throw reply;
      return reply;
    },
    log: (message) => passed.push(message),
    report: (message) => failures.push(message),
  };
  return { options, requested, passed, failures };
}

test('standalone check reports both verified public HTML sites', async () => {
  const f = fixture([html(), html()]);
  await checkWebsites(f.options);
  assert.deepEqual(f.requested, urls);
  assert.equal(f.passed.length, 2);
  assert.equal(f.failures.length, 0);
});

test('HTTP 403 fails the standalone check without skipping the second URL', async () => {
  const f = fixture([new Response('Forbidden', { status: 403 }), html()]);
  await assert.rejects(checkWebsites(f.options), AggregateError);
  assert.deepEqual(f.requested, urls);
  assert.match(f.failures[0], /HTTP 403/);
  assert.equal(f.passed.length, 1);
  assert.match(f.passed[0], /image-to-gcode.pages.dev/);
});

test('challenge HTML cannot masquerade as a healthy standalone application', async () => {
  const f = fixture([new Response('<title>Image to G-code</title>', {
    headers: { 'Content-Type': 'text/html', 'cf-mitigated': 'challenge' },
  }), html()]);
  await assert.rejects(checkWebsites(f.options), AggregateError);
  assert.match(f.failures[0], /Cloudflare challenge/);
  assert.equal(f.passed.length, 1);
});

test('network failure and wrong HTML both remain visible', async () => {
  const f = fixture([new Error('network unavailable'), new Response('<title>Other page</title>', {
    headers: { 'Content-Type': 'text/html' },
  })]);
  await assert.rejects(checkWebsites(f.options), (error) => {
    assert.equal(error.errors.length, 2);
    return true;
  });
  assert.deepEqual(f.requested, urls);
  assert.equal(f.passed.length, 0);
  assert.match(f.failures[0], /network unavailable/);
  assert.match(f.failures[1], /application marker/);
});

test('does not report a successful HTML response reached over insecure HTTP', async () => {
  const redirect = html();
  Object.defineProperty(redirect, 'url', { value: 'http://imagetogcode.ca/' });
  const f = fixture([redirect, html()]);
  await assert.rejects(checkWebsites(f.options), AggregateError);
  assert.match(f.failures[0], /redirected outside HTTPS/);
  assert.equal(f.passed.length, 1);
});
