import assert from "node:assert/strict";
import { test } from "node:test";
import { sanitizeWorkerError, isMonitoringDsn } from "../server/monitoring.ts";

test("worker error reporting only preserves approved stack positions", () => {
  const result = sanitizeWorkerError({
    type: undefined,
    request: { url: 'https://mcp.imagetogcode.ca/mcp?token=secret', data: 'secret attachment' },
    user: { email: 'private@example.test' },
    extra: { text: 'secret drawing text' },
    exception: { values: [{ type: 'TypeError', value: 'private upload', stacktrace: { frames: [
      { filename: 'server/worker.ts', lineno: 10, colno: 2, vars: { key: 'secret' } },
      { filename: '/home/user/private-file.txt' },
      { filename: 'https://external.test/worker.js' },
    ] } }] },
  });
  assert.deepEqual(result?.exception?.values?.[0].stacktrace?.frames, [
    { filename: 'app:///server/worker.ts', lineno: 10, colno: 2, in_app: true },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /secret|private|external\.test|request|extra/);
  assert.equal(sanitizeWorkerError({ type: undefined, message: 'private' }), null);
});

test("only the configured ingestion host is accepted", () => {
  assert.equal(isMonitoringDsn(undefined), false);
  assert.equal(isMonitoringDsn('https://public@external.test/1'), false);
  assert.equal(isMonitoringDsn('https://public@o4512698173685760.ingest.us.sentry.io/1'), true);
});
