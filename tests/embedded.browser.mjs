import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { chromium } from 'playwright-core';

test('sandboxed MCP widget accepts launch parameters and active-view tool calls', { timeout: 30_000 }, async (t) => {
  // Give the outer document a real HTTP origin while keeping the widget's
  // sandboxed srcdoc opaque, as it is in the local MCP host.
  const host = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end('<!doctype html><iframe title="MCP sandbox" sandbox="allow-scripts" width="900" height="780"></iframe>');
  });
  host.listen(0, '127.0.0.1');
  await once(host, 'listening');
  t.after(() => {
    host.closeAllConnections();
    return new Promise((resolve) => host.close(resolve));
  });
  const browser = await chromium.launch({
    ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : { channel: 'chrome' }),
    chromiumSandbox: true,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 930, height: 820 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const source = await readFile(new URL('../dist/ui/index.html', import.meta.url), 'utf8');
  const svg = await readFile(new URL('./fixtures/drawing.svg', import.meta.url));
  const attachmentUrl = 'https://files.oaiusercontent.com/test-attachment?signature=fixture';
  await page.route(attachmentUrl, (route) => route.fulfill({
    status: 200,
    headers: { 'Content-Type': 'application/octet-stream', 'Access-Control-Allow-Origin': '*' },
    body: svg,
  }));
  const csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; worker-src blob:; img-src blob: data:; connect-src https://files.oaiusercontent.com">';
  const html = source.replace('<head>', `<head>${csp}`);
  await page.goto(`http://127.0.0.1:${host.address().port}/`);
  await page.evaluate((html) => {
    const iframe = document.querySelector('iframe');
    const responses = new Map();
    const contextUpdates = [];
    let initialized = false;
    const send = (message) => iframe.contentWindow.postMessage({ jsonrpc: '2.0', ...message }, '*');
    window.mockHost = {
      responses,
      contextUpdates,
      ready: () => initialized,
      call: (id, method, params) => send({ id, method, params }),
      openFile: (file, settings) => send({
        method: 'ui/notifications/tool-result',
        params: {
          content: [],
          structuredContent: { status: 'attachment_requested', settings },
          _meta: { file },
        },
      }),
    };
    window.addEventListener('message', ({ source, data }) => {
      if (source !== iframe.contentWindow || data?.jsonrpc !== '2.0') return;
      if (data.method === 'ui/initialize') {
        send({
          id: data.id,
          result: {
            protocolVersion: data.params.protocolVersion,
            hostInfo: { name: 'Local mock MCP host', version: '1.0.0' },
            hostCapabilities: { updateModelContext: { text: {} } },
            hostContext: { theme: 'dark', displayMode: 'inline', availableDisplayModes: ['inline', 'fullscreen'] },
          },
        });
      } else if (data.method === 'ui/notifications/initialized') {
        initialized = true;
        send({
          method: 'ui/notifications/tool-result',
          params: {
            content: [],
            structuredContent: { status: 'workspace_requested', settings: { paper: 'letter', orientation: 'landscape' } },
            _meta: { text: 'LOCAL TEST ABC' },
          },
        });
      } else if (data.method === 'ui/update-model-context') {
        contextUpdates.push(data.params.structuredContent);
        send({ id: data.id, result: {} });
      } else if (data.method === 'ui/request-display-mode') {
        send({ id: data.id, result: { mode: data.params.mode } });
      } else if (Object.hasOwn(data, 'id') && !data.method) {
        responses.set(data.id, data);
      }
    });
    iframe.srcdoc = html;
  }, html);
  const view = page.frameLocator('iframe');
  await view.getByText('Preview ready', { exact: true }).waitFor();
  assert.equal(await view.getByLabel('Width (mm)', { exact: true }).inputValue(), '279.4');
  assert.equal(await view.locator('main').getAttribute('data-theme'), 'dark');
  assert.equal(await view.getByLabel('Text to plot').inputValue(), 'LOCAL TEST ABC');
  assert.equal(await page.evaluate(() => window.mockHost.ready()), true);

  await page.evaluate(() => window.mockHost.call('tool-list', 'tools/list', {}));
  await page.waitForFunction(() => window.mockHost.responses.has('tool-list'));
  const toolNames = await page.evaluate(() => window.mockHost.responses.get('tool-list').result.tools.map((tool) => tool.name));
  assert.deepEqual(toolNames.sort(), ['configure_active_conversion', 'get_active_job_summary']);

  await page.evaluate(() => window.mockHost.call('update', 'tools/call', {
    name: 'configure_active_conversion', arguments: { paper: 'a4', rotationDeg: 0 },
  }));
  await page.waitForFunction(() => window.mockHost.responses.has('update'));
  await view.locator('input[value="297"]').waitFor();
  await view.getByText('Preview ready', { exact: true }).waitFor();
  await page.evaluate(() => window.mockHost.call('summary', 'tools/call', {
    name: 'get_active_job_summary', arguments: {},
  }));
  await page.waitForFunction(() => window.mockHost.responses.has('summary'));
  const summary = await page.evaluate(() => window.mockHost.responses.get('summary').result.structuredContent);
  assert.equal(summary.widthMm, 297);
  assert.equal(summary.heightMm, 210);
  assert.equal(summary.status, 'preview_ready');
  assert.ok(summary.movementCount > 0);
  assert.equal(summary.preflight, 'blocked');
  assert.equal(await view.getByRole('button', { name: 'Download G-code' }).count(), 0);
  const playback = view.getByRole('slider', { name: 'Playback position' });
  await playback.press('End');
  await view.locator('.playback-marker').waitFor();
  assert.ok(Number(await playback.inputValue()) > 0);

  await view.getByRole('button', { name: 'Expand workspace' }).click();
  await view.getByRole('button', { name: 'Collapse workspace' }).waitFor();
  await page.waitForFunction(() => window.mockHost.contextUpdates.some((update) => update.widthMm === 297 && update.status === 'preview_ready'));
  const updates = await page.evaluate(() => window.mockHost.contextUpdates);
  assert.equal(JSON.stringify(updates).includes('LOCAL TEST ABC'), false);

  await page.evaluate((download_url) => {
    window.mockHost.openFile({ download_url, file_id: 'file_fixture' }, { widthMm: 120, feedMmMin: 1200, travelMmMin: 2400 });
  }, attachmentUrl);
  await view.getByText('chat-attachment.svg', { exact: true }).waitFor();
  await page.waitForFunction(() => window.mockHost.contextUpdates.some((update) =>
    update.sourceType === 'vector' && update.widthMm === 120 && update.feedMmMin === 1200 && update.travelMmMin === 2400 && update.status === 'preview_ready'));

  await page.evaluate(() => window.mockHost.call('respeed', 'tools/call', {
    name: 'configure_active_conversion', arguments: { widthMm: 85, feedMmMin: 900, travelMmMin: 1800 },
  }));
  await page.waitForFunction(() => window.mockHost.contextUpdates.some((update) =>
    update.sourceType === 'vector' && update.widthMm === 85 && update.feedMmMin === 900 && update.travelMmMin === 1800 && update.status === 'preview_ready'));
  assert.doesNotMatch(JSON.stringify(await page.evaluate(() => window.mockHost.contextUpdates)), /file_fixture|signature=fixture|chat-attachment/);

  await page.evaluate(() => {
    window.mockHost.openFile({ download_url: 'https://example.invalid/wrong-origin', file_id: 'file_invalid' }, { widthMm: 95, feedMmMin: 720 });
  });
  await view.getByRole('alert').filter({ hasText: 'This attachment could not be loaded from ChatGPT' }).waitFor();
  await view.getByLabel('Source file').setInputFiles({
    name: 'local.svg', mimeType: 'image/svg+xml', buffer: svg,
  });
  await view.getByText('local.svg', { exact: true }).waitFor();
  await page.waitForFunction(() => window.mockHost.contextUpdates.some((update) =>
    update.sourceType === 'vector' && update.widthMm === 95 && update.feedMmMin === 720 && update.status === 'preview_ready'));
  assert.deepEqual(errors, []);
});
