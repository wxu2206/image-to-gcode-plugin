import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import { checkWebsites } from './check-standalone.mjs';
const resourceUri = 'ui://image-to-gcode/workspace.html';
const toolName = 'open_workspace';
const importToolName = 'import_chat_file';
const args = process.argv.slice(2);
const timeoutMs = 15000;

async function checkPlugin(url) {
  assert.equal(url.pathname, '/mcp');
  if (url.protocol !== 'https:') {
    assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname), 'Remote MCP smoke tests require HTTPS.');
  }

  const health = await fetch(new URL('/health', url), { signal: AbortSignal.timeout(timeoutMs) });
  assert.equal(health.status, 200);
  assert.match(health.headers.get('cache-control') ?? '', /\bno-store\b/i);
  assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
  assert.deepEqual(await health.json(), { status: 'ok' });

  const standalone = await fetch(new URL('/', url), { signal: AbortSignal.timeout(timeoutMs) });
  assert.equal(standalone.status, 200);
  const script = (await standalone.text()).match(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/i)?.[1];
  assert.ok(script, 'The standalone workspace must include its application script.');
  const digest = createHash('sha256').update(script.replace(/\r\n?/g, '\n')).digest('base64');
  const policy = standalone.headers.get('content-security-policy')?.split('; ') ?? [];
  assert.ok(policy.includes(`script-src 'sha256-${digest}'`));
  for (const directive of ["default-src 'none'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'"]) {
    assert.ok(policy.includes(directive), `Missing standalone CSP directive ${directive}`);
  }
  assert.equal(standalone.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(standalone.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(standalone.headers.get('x-frame-options'), 'DENY');

  const deniedOrigin = await fetch(url, {
    method: 'OPTIONS',
    headers: { Origin: 'https://example.invalid', 'Access-Control-Request-Method': 'POST' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  assert.equal(deniedOrigin.status, 403);
  assert.equal(deniedOrigin.headers.get('access-control-allow-origin'), null);
  await deniedOrigin.body?.cancel();

  const allowedOrigin = await fetch(url, {
    method: 'OPTIONS',
    headers: { Origin: 'https://chatgpt.com', 'Access-Control-Request-Method': 'POST' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  assert.equal(allowedOrigin.status, 204);
  assert.equal(allowedOrigin.headers.get('access-control-allow-origin'), 'https://chatgpt.com');

  const client = new Client({ name: 'image-to-gcode-deployment-check', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(url, {
    fetch: async (input, init) => {
      const response = await fetch(input, init);
      assert.match(response.headers.get('cache-control') ?? '', /\bno-store\b/i);
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      return response;
    },
  });
  try {
    await client.connect(transport, { timeout: timeoutMs });
    const { tools } = await client.listTools(undefined, { timeout: timeoutMs });
    const tool = tools.find(({ name }) => name === toolName);
    assert.ok(tool, `Missing tool ${toolName}`);
    assert.equal(tool.annotations?.readOnlyHint, true);
    assert.equal(tool.annotations?.destructiveHint, false);
    assert.equal(tool.annotations?.openWorldHint, false);
    assert.equal(tool._meta?.ui?.resourceUri, resourceUri);
    const importer = tools.find(({ name }) => name === importToolName);
    assert.ok(importer, `Missing tool ${importToolName}`);
    assert.deepEqual(importer._meta?.['openai/fileParams'], ['file']);
    assert.deepEqual(importer.inputSchema.required, ['file']);
    assert.equal(importer._meta?.ui?.resourceUri, resourceUri);
    assert.deepEqual(tool._meta?.['openai/fileParams'], ['file']);
    const fileSchema = tool.inputSchema.properties?.file;
    assert.deepEqual(Object.keys(fileSchema?.properties ?? {}).sort(),
      ['download_url', 'file_id', 'file_name', 'mime_type']);
    assert.deepEqual([...(fileSchema?.required ?? [])].sort(), ['download_url', 'file_id']);
    assert.ok(!tool.inputSchema.required?.includes('file'));
    const importFileSchema = importer.inputSchema.properties?.file;
    assert.deepEqual(Object.keys(importFileSchema?.properties ?? {}).sort(),
      ['download_url', 'file_id', 'file_name', 'mime_type']);
    assert.deepEqual([...(importFileSchema?.required ?? [])].sort(), ['download_url', 'file_id']);

    const { resources } = await client.listResources(undefined, { timeout: timeoutMs });
    assert.ok(resources.some(({ uri }) => uri === resourceUri), `Missing resource ${resourceUri}`);
    const { contents } = await client.readResource({ uri: resourceUri }, { timeout: timeoutMs });
    const widget = contents.find(({ uri }) => uri === resourceUri);
    assert.ok(widget);
    assert.equal(widget.mimeType, 'text/html;profile=mcp-app');
    assert.ok(/<html[\s>]/i.test(widget.text ?? ''), 'The workspace resource must contain an HTML document.');
    assert.ok(/<script[\s>]/i.test(widget.text ?? ''), 'The workspace resource must include its application script.');

    const settings = { paper: 'a4', widthMm: 100 };
    const result = await client.callTool(
      { name: toolName, arguments: { settings } }, undefined, { timeout: timeoutMs },
    );
    assert.equal(result.isError ?? false, false);
    assert.deepEqual(result.structuredContent, { status: 'workspace_requested', settings });

    // Synthetic metadata only: the stateless MCP server must not retrieve the
    // URL. Actual file retrieval/conversion is exercised by the widget tests.
    const file = {
      download_url: 'https://files.oaiusercontent.com/deployment-check?signature=fixture',
      file_id: 'file_deployment_fixture',
    };
    const attachmentSettings = { widthMm: 100, feedMmMin: 1200, travelMmMin: 2400 };
    const attachmentResult = await client.callTool(
      { name: toolName, arguments: { file, settings: attachmentSettings } },
      undefined, { timeout: timeoutMs },
    );
    assert.equal(attachmentResult.isError ?? false, false);
    assert.deepEqual(attachmentResult.structuredContent,
      { status: 'workspace_requested', settings: attachmentSettings });
    assert.deepEqual(attachmentResult._meta?.file, file);
    assert.doesNotMatch(JSON.stringify(attachmentResult.content), /file_deployment_fixture|signature=fixture/);

    const imported = await client.callTool(
      { name: importToolName, arguments: { file, settings: attachmentSettings } }, undefined, { timeout: timeoutMs },
    );
    assert.equal(imported.isError ?? false, false);
    assert.deepEqual(imported.structuredContent, { status: 'attachment_requested', settings: attachmentSettings });
    assert.deepEqual(imported._meta?.file, file);
    assert.doesNotMatch(JSON.stringify(imported.content), /file_deployment_fixture|signature=fixture/);

    const invalid = await client.callTool(
      { name: toolName, arguments: { unexpectedSmokeTestParameter: true } },
      undefined,
      { timeout: timeoutMs },
    );
    assert.equal(invalid.isError, true);
    console.log(`${url.href} passed initialization, discovery, widget loading, attachment metadata, and tool validation.`);
  } finally {
    await client.close();
  }
}

if (args.length === 1 && args[0] === '--websites-only') {
  await checkWebsites();
} else if (args[0] && (args.length === 1 || (args.length === 2 && args[1] === '--check-websites'))) {
  await checkPlugin(new URL(args[0]));
  if (args[1] === '--check-websites') await checkWebsites();
} else {
  console.error('Usage: node scripts/check-deployment.mjs <mcp-url> [--check-websites] or --websites-only');
  process.exitCode = 2;
}
