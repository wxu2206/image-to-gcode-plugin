import * as Sentry from '@sentry/cloudflare';
import worker, { createWorker, type Env } from './worker.ts';
import { isMonitoringDsn, sanitizeWorkerError } from './monitoring.ts';

const monitored = Sentry.withSentry((env: Env) => ({
  dsn: env.SENTRY_DSN,
  environment: 'production',
  defaultIntegrations: false,
  sendClientReports: false,
  maxBreadcrumbs: 0,
  tracePropagationTargets: [],
  dataCollection: {
    userInfo: false, cookies: false, httpHeaders: false, httpBodies: [],
    urlQueryParams: false, graphQL: { document: false, variables: false },
    genAI: { inputs: false, outputs: false }, mcp: { inputs: false, outputs: false },
    databaseQueryData: false, queues: false, hostName: false,
    stackFrameVariables: false, frameContextLines: 0,
  } satisfies Sentry.ExhaustiveDataCollection,
  beforeSend(event, hint) {
    hint.attachments = [];
    return sanitizeWorkerError(event);
  },
  beforeSendLog: () => null,
  beforeSendMetric: () => null,
}), createWorker(error => {
  try { Sentry.captureException(error); } catch { /* best-effort monitoring */ }
}));

export default {
  fetch(request: Request, env: Env, ctx: unknown) {
    // Keep development and installations without a configured DSN offline.
    if (!isMonitoringDsn(env.SENTRY_DSN)) return worker.fetch(request, env, ctx);
    return monitored.fetch(request, env, ctx);
  },
};
