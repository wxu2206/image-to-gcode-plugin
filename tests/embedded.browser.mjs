import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { widgetMarker } from '../shared/workspace.ts';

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
  const diagnostics = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (entry) => diagnostics.push(entry.text()));
  const source = await readFile(new URL('../dist/ui/index.html', import.meta.url), 'utf8');
  const svg = await readFile(new URL('./fixtures/drawing.svg', import.meta.url));
  const attachmentUrl = 'https://files.oaiusercontent.com/test-attachment?signature=fixture';
  const parameterizedUrl = 'https://files.oaiusercontent.com/parameterized-attachment';
  await page.route(attachmentUrl, (route) => route.fulfill({
    status: 200,
    headers: { 'Content-Type': 'application/octet-stream', 'Access-Control-Allow-Origin': '*' },
    body: svg,
  }));
  await page.route(parameterizedUrl, (route) => route.fulfill({
    headers: { 'Content-Type': 'application/octet-stream', 'Access-Control-Allow-Origin': '*' },
    body: Buffer.concat([Buffer.from(' '.repeat(4096)), svg]),
  }));
  const csp = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; worker-src blob:; img-src blob: data:; connect-src https://files.oaiusercontent.com">';
  const html = source.replace('<head>', `<head>${csp}${widgetMarker}`);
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
      openWorkspace: (settings, text) => send({
        method: 'ui/notifications/tool-result',
        params: { content: [], structuredContent: { status: 'workspace_requested', settings }, _meta: { text } },
      }),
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
  const width = view.getByLabel('Width (mm)', { exact: true });
  await page.waitForFunction(() => window.mockHost.ready());
  await page.evaluate(() => window.mockHost.openWorkspace({ widthMm: 140 }));
  await view.locator('input[value="140"]').waitFor();
  await width.fill('110');
  await width.press('Tab');
  await view.getByLabel('Source file').setInputFiles({ name: 'fixture.svg', mimeType: 'image/svg+xml', buffer: svg });
  await view.getByText('Preview ready', { exact: true }).waitFor();
  assert.equal(await width.inputValue(), '110');
  await page.evaluate(() => window.mockHost.openWorkspace({ paper: 'letter', orientation: 'landscape' }, 'LOCAL TEST ABC'));
  await view.getByLabel('Text to plot').waitFor();
  await view.getByText('Preview ready', { exact: true }).waitFor();
  assert.equal(await view.getByLabel('Width (mm)', { exact: true }).inputValue(), '279.4');
  assert.equal(await view.locator('main').getAttribute('data-theme'), 'dark');
  assert.equal(await view.getByLabel('Text to plot').inputValue(), 'LOCAL TEST ABC');
  assert.equal(await page.evaluate(() => window.mockHost.ready()), true);

  await page.evaluate(() => window.mockHost.call('tool-list', 'tools/list', {}));
  await page.waitForFunction(() => window.mockHost.responses.has('tool-list'));
  const toolNames = await page.evaluate(() => window.mockHost.responses.get('tool-list').result.tools.map((tool) => tool.name));
  assert.deepEqual(toolNames.sort(), ['configure_active_conversion', 'get_active_job_summary']);

  const missingFile = 'https://files.oaiusercontent.com/missing-attachment?signature=fixture-missing';
  let releaseDownload;
  const downloadGate = new Promise((resolve) => { releaseDownload = resolve; });
  t.after(releaseDownload);
  await page.route(missingFile, async (route) => {
    await downloadGate;
    await route.fulfill({ status: 404, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.evaluate((download_url) => window.mockHost.openFile({ download_url, file_id: 'file_missing' }, { widthMm: 25 }), missingFile);
  await view.getByText('Importing replacement. Export paused.').waitFor();
  assert.equal(await view.getByLabel('Text to plot').inputValue(), 'LOCAL TEST ABC');
  releaseDownload();
  await view.getByRole('alert').filter({ hasText: 'The current drawing is still loaded.' }).waitFor();
  assert.equal(await view.getByLabel('Width (mm)', { exact: true }).inputValue(), '279.4');
  await view.getByText('Preview ready', { exact: true }).waitFor();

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

  // Exercise specific limits with a declared PDF length and an SVG stream
  // without a length header. The latter must stop before reaching the engine.
  const oversizedUrl = 'https://files.oaiusercontent.com/oversized-attachment';
  await view.locator('main').evaluate((_element, url) => {
    const originalFetch = window.fetch;
    window.fetch = (input, options) => {
      if (String(input) === `${url}.pdf`) {
        return Promise.resolve(new Response(new Uint8Array([1]), { headers: { 'Content-Length': String(26 * 1024 * 1024) } }));
      }
      if (String(input) === `${url}.svg`) {
        const body = new ReadableStream({ start(controller) {
          controller.enqueue(new Uint8Array(5 * 1024 * 1024));
          controller.enqueue(new Uint8Array([1]));
          controller.close();
        } });
        return Promise.resolve(new Response(body, { headers: { 'Content-Type': 'image/svg+xml' } }));
      }
      return originalFetch(input, options);
    };
  }, oversizedUrl);
  for (const [extension, size] of [['pdf', 25], ['svg', 5]]) {
    await page.evaluate(({ url, extension }) => window.mockHost.openFile({
      download_url: `${url}.${extension}`, file_id: `file_${extension}`, file_name: `fixture.${extension}`,
    }, {}), { url: oversizedUrl, extension });
    await view.getByRole('alert').filter({ hasText: `Choose an attachment of ${size} MB or smaller.` }).waitFor();
    assert.equal(await view.getByText('Preview ready', { exact: true }).isVisible(), true);
  }

  await page.evaluate(() => {
    window.mockHost.openFile({ download_url: 'https://example.invalid/wrong-origin', file_id: 'file_invalid' }, { widthMm: 95, feedMmMin: 720 });
  });
  await view.getByRole('alert').filter({ hasText: 'ChatGPT did not provide a valid attachment' }).waitFor();
  assert.equal(await view.getByLabel('Width (mm)', { exact: true }).inputValue(), '85');
  await view.getByLabel('Source file').setInputFiles({
    name: 'local.svg', mimeType: 'image/svg+xml', buffer: svg,
  });
  await view.getByText('local.svg', { exact: true }).waitFor();
  await page.waitForFunction(() => window.mockHost.contextUpdates.some((update) =>
    update.sourceType === 'vector' && update.widthMm === 95 && update.feedMmMin === 720 && update.status === 'preview_ready'));
  await page.evaluate((download_url) => window.mockHost.openFile({ download_url, file_id: 'fixture_type', file_name: 'Extensionless' }, {}), attachmentUrl);
  await view.getByText('Extensionless', { exact: true }).waitFor();
  await view.getByText('Preview ready', { exact: true }).waitFor();
  await page.evaluate((download_url) => window.mockHost.openFile({
    download_url, file_id: 'fixture_mime', file_name: 'Parameterized', mime_type: 'image/svg+xml; charset=utf-8',
  }, {}), parameterizedUrl);
  await view.getByText('Parameterized', { exact: true }).waitFor();
  await view.getByText('Preview ready', { exact: true }).waitFor();

  await page.evaluate(() => window.mockHost.openWorkspace({
    paper: 'custom', paperWidthMm: 100, paperHeightMm: 100, marginMm: 40,
    placement: 'fit', profile: 'grbl-pen',
  }, 'A'));
  await page.waitForFunction(() => window.mockHost.contextUpdates.some((update) =>
    update.sourceType === 'text' && update.widthMm === 100 && update.heightMm === 100
    && update.status === 'preview_ready' && update.blockingCount === 1));
  await view.getByRole('button', { name: 'Fit to paper' }).click();
  await view.getByText('Preview ready', { exact: true }).waitFor();
  assert.equal(await width.inputValue(), '100');
  await page.evaluate(() => window.mockHost.openWorkspace({}, '   '));
  await view.getByRole('alert').filter({ hasText: 'Enter text to plot' }).waitFor();
  await view.getByLabel('Margin (mm)').fill('50');
  await page.waitForFunction(() => window.mockHost.contextUpdates.some((update) => update.status === 'preview_error'));
  await page.evaluate((source) => {
    const frame = document.createElement('iframe');
    frame.title = 'Standalone iframe';
    frame.srcdoc = source;
    document.body.append(frame);
  }, source);
  const standalone = page.frameLocator('iframe[title="Standalone iframe"]');
  await standalone.getByRole('button', { name: 'Choose file' }).waitFor();
  assert.equal(await standalone.locator('main').getAttribute('data-embedded'), 'false');
  assert.doesNotMatch(diagnostics.join('\n'), /file_fixture|signature=fixture\b|LOCAL TEST ABC/);
  assert.deepEqual(errors, []);
});
