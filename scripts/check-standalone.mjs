import assert from 'node:assert/strict';

const websites = ['https://imagetogcode.ca/', 'https://image-to-gcode.pages.dev/'];
const timeoutMs = 15000;

// Keep these checks strict and independent of Worker deployment. No bypass,
// special browser identity or Cloudflare configuration changes are attempted.
export async function checkWebsites({ fetchImpl = fetch, log = console.log, report = console.error } = {}) {
  const failures = [];
  for (const website of websites) {
    try {
      const response = await fetchImpl(website, { signal: AbortSignal.timeout(timeoutMs) });
      assert.ok(response.ok, `${website} returned HTTP ${response.status}`);
      if (response.url) assert.equal(new URL(response.url).protocol, 'https:', `${website} redirected outside HTTPS`);
      assert.notEqual(response.headers.get('cf-mitigated'), 'challenge', `${website} returned a Cloudflare challenge`);
      assert.match(response.headers.get('content-type') ?? '', /^text\/html\b/i, `${website} did not return HTML`);
      assert.match(await response.text(), /Image to G-code/i, `${website} did not contain the standalone application marker`);
      log(`${website} is serving the standalone application over HTTPS.`);
    } catch (error) {
      failures.push(error);
      report(`${website} could not be verified: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  if (failures.length) throw new AggregateError(failures, 'One or more standalone website checks failed.');
}

if (import.meta.main) await checkWebsites();
