import type { ErrorEvent } from '@sentry/cloudflare';

const errorTypes = new Set(['Error', 'TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'URIError', 'EvalError']);

// Keep only known application code locations and a fixed diagnostic message.
// Never deliver request content, authorization, user inputs, or local paths.
export function sanitizeWorkerError(event: ErrorEvent): ErrorEvent | null {
  const exception = event.exception?.values?.[0];
  if (!exception) return null;
  const frames = (exception.stacktrace?.frames ?? []).flatMap(frame => {
    if (!frame.filename) return [];
    const filename = frame.filename.replace(/^app:\/\/\//, '');
    if (!/^(?:server\/(?:worker|instrumented-worker|mcp)\.ts|(?:worker|instrumented-worker|index)\.js)$/.test(filename)) return [];
    return [{ filename: 'app:///' + filename, lineno: frame.lineno, colno: frame.colno, in_app: true }];
  }).slice(-30);
  return {
    type: undefined,
    event_id: event.event_id,
    timestamp: event.timestamp,
    level: 'error',
    platform: 'javascript',
    environment: 'production',
    release: event.release && /^[a-f0-9]{7,40}$/.test(event.release) ? event.release : undefined,
    exception: { values: [{
      type: exception.type && errorTypes.has(exception.type) ? exception.type : 'Error',
      value: 'MCP service error (details withheld)',
      stacktrace: { frames },
    }] },
  };
}

export function isMonitoringDsn(dsn: string | undefined): dsn is string {
  if (!dsn) return false;
  try {
    const url = new URL(dsn);
    return url.protocol === 'https:' && url.hostname === 'o4512698173685760.ingest.us.sentry.io' && !url.port && !url.password;
  } catch { return false; }
}
