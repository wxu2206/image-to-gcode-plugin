import html from '../dist/ui/index.html?raw';

const iframe = document.querySelector('iframe')!;
const status = document.getElementById('status')!;
const details = document.getElementById('details')!;
const csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; worker-src blob:; img-src blob: data:">';
const send = (message: object) => iframe.contentWindow!.postMessage({ jsonrpc: '2.0', ...message }, '*');
const verify = (condition: boolean, message: string) => {
  if (!condition) throw new Error(message);
};
const call = (id: string, method: string, params: object) => send({ id, method, params });

let toolsVerified = false;
let updateAccepted = false;
let summaryRequested = false;
let finished = false;
const timeout = window.setTimeout(() => {
  if (finished) return;
  status.textContent = 'FAIL: MCP widget did not complete the test.';
}, 15_000);

window.addEventListener('message', ({ source, data }) => {
  if (source !== iframe.contentWindow || data?.jsonrpc !== '2.0' || finished) return;
  try {
    if (data.method === 'ui/initialize') {
      verify(data.params.appCapabilities.tools !== undefined, 'The widget did not advertise active-view tools.');
      send({
        id: data.id,
        result: {
          protocolVersion: data.params.protocolVersion,
          hostInfo: { name: 'Local MCP test host', version: '1.0.0' },
          hostCapabilities: { updateModelContext: { text: {} } },
          hostContext: { theme: 'dark', displayMode: 'inline', availableDisplayModes: ['inline', 'fullscreen'] },
        },
      });
    } else if (data.method === 'ui/notifications/initialized') {
      status.textContent = 'Testing active-view tools and conversion…';
      send({
        method: 'ui/notifications/tool-result',
        params: {
          content: [],
          structuredContent: { status: 'workspace_requested', settings: { paper: 'letter', orientation: 'landscape' } },
          _meta: { text: 'LOCAL TEST ABC' },
        },
      });
      call('list', 'tools/list', {});
    } else if (data.method === 'ui/update-model-context') {
      const summary = data.params.structuredContent;
      verify(!JSON.stringify(data.params).includes('LOCAL TEST ABC'), 'The widget disclosed source text in model context.');
      send({ id: data.id, result: {} });
      if (toolsVerified && summary?.status === 'preview_ready' && summary.widthMm === 279.4 && summary.heightMm === 215.9) {
        call('update', 'tools/call', { name: 'configure_active_conversion', arguments: { paper: 'a4' } });
      }
      if (updateAccepted && !summaryRequested && summary?.status === 'preview_ready' && summary.widthMm === 297) {
        summaryRequested = true;
        call('summary', 'tools/call', { name: 'get_active_job_summary', arguments: {} });
      }
    } else if (data.id === 'list') {
      const names = (data.result?.tools ?? []).map((tool: { name: string }) => tool.name).sort();
      verify(names.join(',') === 'configure_active_conversion,get_active_job_summary', 'The active tool list did not match.');
      toolsVerified = true;
    } else if (data.id === 'update') {
      verify(data.result?.structuredContent?.status === 'settings_requested', 'The update tool did not accept valid settings.');
      updateAccepted = true;
    } else if (data.id === 'summary') {
      const summary = data.result?.structuredContent;
      verify(summary?.widthMm === 297 && summary.heightMm === 210, 'The active view did not apply the updated dimensions.');
      verify(summary.status === 'preview_ready' && summary.movementCount > 0, 'The active view did not generate a valid preview.');
      verify(summary.preflight === 'blocked', 'The app did not block export before tool commands were configured.');
      finished = true;
      window.clearTimeout(timeout);
      status.textContent = 'PASS: widget initialized, converted text, applied active-view settings, and reported job metadata without source text.';
      details.textContent = `${summary.widthMm} × ${summary.heightMm} mm, ${summary.movementCount} movements, preflight ${summary.preflight}.`;
    }
  } catch (error) {
    finished = true;
    window.clearTimeout(timeout);
    status.textContent = `FAIL: ${error instanceof Error ? error.message : 'Invalid MCP response.'}`;
  }
});

iframe.srcdoc = html.replace('<head>', `<head>${csp}`);
