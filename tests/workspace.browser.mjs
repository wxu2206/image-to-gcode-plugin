import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { createServer, preview } from 'vite';

let dev;
let built;
let browser;
const fixture = new URL('./fixtures/drawing.svg', import.meta.url);
const wait = { timeout: 15_000 };

before(async () => {
  dev = await createServer({ server: { host: '127.0.0.1', port: 0 } });
  await dev.listen();
  const headerConfig = await readFile(new URL('../dist/ui/_headers', import.meta.url), 'utf8');
  const csp = headerConfig.match(/^\s*Content-Security-Policy: (.+)$/m)?.[1];
  assert.ok(csp);
  built = await preview({ preview: { host: '127.0.0.1', port: 0, headers: { 'Content-Security-Policy': csp } } });
  browser = await chromium.launch({
    ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : { channel: 'chrome' }),
    chromiumSandbox: true,
  });
});

after(async () => {
  await Promise.all([
    browser?.close(),
    dev?.close(),
    built && new Promise((resolve) => built.httpServer.close(resolve)),
  ]);
});

function origin(server) {
  return `http://127.0.0.1:${server.httpServer.address().port}`;
}

test('conversion browser suite passes all cases', wait, async (t) => {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.goto(`${origin(dev)}/tests/engine-harness.html`);
  await page.getByText(/failed of/).waitFor(wait);
  const status = await page.locator('#status').textContent();
  assert.equal(status, '0 failed of 7', await page.locator('#results').textContent());
});

test('compiled workspace previews selected files and downloads reviewed G-code', { timeout: 30_000 }, async (t) => {
  const page = await browser.newPage({ acceptDownloads: true, viewport: { width: 960, height: 940 } });
  t.after(() => page.close());
  page.setDefaultTimeout(5_000);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(origin(built));
  await page.getByLabel('Source file').setInputFiles({
    name: 'drawing.svg', mimeType: 'image/svg+xml', buffer: await readFile(fixture),
  });
  await page.getByText('Preview ready', { exact: true }).waitFor(wait);
  assert.equal(await page.getByLabel(/^Toolpath view/).count(), 1);
  if (process.env.CAPTURE_WORKSPACE) {
    await mkdir('test-results', { recursive: true });
    await page.screenshot({ path: 'test-results/workspace-light.png', fullPage: true });
  }
  await page.getByText('Machine', { exact: true }).click();
  await page.getByText('Machine commands', { exact: true }).click();
  await page.getByLabel('Tool on', { exact: true }).fill('M3');
  await page.getByLabel('Tool off', { exact: true }).fill('M5');
  await page.getByText('Preview ready', { exact: true }).waitFor(wait);
  await page.getByRole('checkbox', { name: /I reviewed the preflight/ }).check();
  await page.getByRole('button', { name: 'Inspect G-code' }).click();
  const output = page.getByLabel('Generated G-code');
  await output.waitFor(wait);
  assert.match(await output.inputValue(), /G21/);
  const code = await output.inputValue();
  await page.getByLabel('Orientation', { exact: true }).selectOption('landscape');
  assert.equal(await output.inputValue(), code);

  const width = page.getByLabel('Width (mm)', { exact: true });
  const currentWidth = await width.inputValue();
  await width.fill('-1');
  await width.press('Tab');
  assert.equal(await width.getAttribute('aria-invalid'), 'true');
  assert.match(await width.getAttribute('aria-describedby'), /-error$/);
  assert.equal(await page.getByText(`Enter a number from 0.01 to 1000000. The current setting is ${currentWidth}.`).isVisible(), true);
  assert.equal(await output.inputValue(), code);
  await width.press('Escape');
  assert.equal(await width.inputValue(), currentWidth);
  assert.equal(await width.getAttribute('aria-invalid'), null);

  await page.getByLabel('Source file').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('Fixture') });
  await page.getByRole('alert').filter({ hasText: 'The current drawing is still loaded.' }).waitFor(wait);
  assert.equal(await page.getByText('Preview ready', { exact: true }).isVisible(), true);
  assert.equal(await output.inputValue(), code);
  const [file] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download G-code' }).click(),
  ]);
  assert.match(file.suggestedFilename(), /drawing\.(?:nc|gcode)$/);
  assert.match(await readFile(await file.path(), 'utf8'), /G21/);
  assert.deepEqual(pageErrors, []);
});

test('narrow dark workspace keeps native touch scrolling and reuses its canvas backing store', wait, async (t) => {
  const page = await browser.newPage({ colorScheme: 'dark', viewport: { width: 320, height: 840 }, hasTouch: true });
  t.after(() => page.close());
  await page.goto(origin(built));
  await page.getByRole('heading', { name: 'Toolpath preview' }).waitFor(wait);
  const horizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  assert.equal(horizontalOverflow, false);
  const previewControl = page.getByLabel(/^Toolpath view/);
  const canvasSizeWrites = await page.evaluateHandle(() => {
    let writes = 0;
    for (const dimension of ['width', 'height']) {
      const property = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, dimension);
      Object.defineProperty(HTMLCanvasElement.prototype, dimension, {
        ...property, set(value) { writes++; property.set.call(this, value); },
      });
    }
    return () => writes;
  });
  assert.equal(await previewControl.evaluate((element) => getComputedStyle(element).touchAction), 'pan-y pinch-zoom');
  const pan = page.getByRole('button', { name: 'Pan with touch' });
  await pan.click();
  assert.equal(await previewControl.evaluate((element) => getComputedStyle(element).touchAction), 'none');
  await pan.click();
  assert.equal(await previewControl.evaluate((element) => getComputedStyle(element).touchAction), 'pan-y pinch-zoom');
  await previewControl.focus();
  await previewControl.press('+');
  await previewControl.press('ArrowRight');
  await previewControl.press('0');
  assert.equal(await canvasSizeWrites.evaluate((count) => count()), 0);
});
