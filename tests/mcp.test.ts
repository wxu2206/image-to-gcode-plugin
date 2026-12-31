import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import worker from "../server/worker.ts";
import { IMPORT_FILE_TOOL, WORKSPACE_TOOL, WORKSPACE_URI } from "../server/mcp.ts";
import { attachmentOrigins } from "../shared/workspace.ts";

const endpoint = new URL("https://mcp.imagetogcode.ca/mcp");
const html = "<!doctype html><title>Image to G-code</title>";
const env = {
  ASSETS: {
    async fetch(request: Request) {
      assert.equal(new URL(request.url).pathname, "/index.html");
      return new Response(html, { headers: { "Content-Type": "text/html" } });
    },
  },
};

const send = (init?: RequestInit) => worker.fetch(new Request(endpoint, init), env);

async function connect(t: TestContext, bindings = env) {
  const client = new Client({ name: "image-to-gcode-integration-test", version: "0.1.0" });
  const transport = new StreamableHTTPClientTransport(endpoint, {
    fetch: async (input, init) => worker.fetch(new Request(input, init), bindings),
  });
  t.after(() => client.close());
  await client.connect(transport);
  assert.equal(transport.sessionId, undefined);
  return client;
}

test("advertises separate workspace and required-file import tools", async (t) => {
  const client = await connect(t);
  assert.equal(client.getServerVersion()?.name, "image-to-gcode");
  assert.ok(client.getServerCapabilities()?.resources);
  const { tools } = await client.listTools();
  assert.equal(tools.length, 2);
  const workspace = tools.find(({ name }) => name === WORKSPACE_TOOL);
  const importer = tools.find(({ name }) => name === IMPORT_FILE_TOOL);
  assert.ok(workspace);
  assert.ok(importer);
  for (const tool of [workspace, importer]) {
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.ok(tool.outputSchema);
    assert.equal(tool.annotations?.readOnlyHint, true);
    assert.equal(tool.annotations?.openWorldHint, false);
    assert.deepEqual(tool._meta?.securitySchemes, [{ type: "noauth" }]);
    assert.deepEqual(tool._meta?.ui, { resourceUri: WORKSPACE_URI, visibility: ["model"] });
  }
  assert.deepEqual(workspace._meta?.["openai/fileParams"], ["file"]);
  assert.ok(!workspace.inputSchema.required?.includes("file"));
  assert.deepEqual(importer._meta?.["openai/fileParams"], ["file"]);
  assert.deepEqual(importer.inputSchema.required, ["file"]);
  for (const tool of [workspace, importer]) {
    const file = tool.inputSchema.properties?.file as { properties?: object; required?: string[] };
    assert.deepEqual(Object.keys(file.properties ?? {}).sort(), ["download_url", "file_id", "file_name", "mime_type"]);
    assert.deepEqual(file.required?.sort(), ["download_url", "file_id"]);
  }
});

test("lists and reads the widget with connections confined to attachment origins", async (t) => {
  const client = await connect(t);
  const { resources } = await client.listResources();
  assert.deepEqual(resources.map(({ uri, mimeType }) => ({ uri, mimeType })), [
    { uri: WORKSPACE_URI, mimeType: RESOURCE_MIME_TYPE },
  ]);
  const { contents: [workspace] } = await client.readResource({ uri: WORKSPACE_URI });
  assert.ok("text" in workspace);
  assert.equal(workspace.text, html);
  assert.equal(workspace.mimeType, RESOURCE_MIME_TYPE);
  assert.deepEqual(workspace._meta?.ui, {
    csp: { connectDomains: attachmentOrigins, resourceDomains: [], frameDomains: [] },
    permissions: { clipboardWrite: {} },
    prefersBorder: true,
  });
  await assert.rejects(client.readResource({ uri: "ui://image-to-gcode/unknown.html" }), /not found/i);
});

test("passes settings, keeps supplied text out of model-visible results, and creates no server job", async (t) => {
  const client = await connect(t);
  const settings = { widthMm: 100, orientation: "landscape", paper: "a4", placement: "fit", rotationDeg: 90 };
  const result = await client.callTool({ name: WORKSPACE_TOOL, arguments: { settings, text: "Hello plotter!" } });
  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredContent, { status: "workspace_requested", settings });
  assert.equal(result._meta?.text, "Hello plotter!");
  assert.doesNotMatch(JSON.stringify(result.content), /Hello plotter!/);

  const nextResult = await client.callTool({ name: WORKSPACE_TOOL });
  assert.deepEqual(nextResult.structuredContent, { status: "workspace_requested", settings: {} });
  assert.equal(nextResult._meta?.text, undefined);
});

test("passes a single attachment privately with drawing dimensions and speeds", async (t) => {
  const client = await connect(t);
  const file = { download_url: "https://files.oaiusercontent.com/test?signature=fixture", file_id: "file_fixture" };
  const settings = { widthMm: 100, feedMmMin: 1200, travelMmMin: 2400 };
  for (const [name, status] of [[WORKSPACE_TOOL, "workspace_requested"], [IMPORT_FILE_TOOL, "attachment_requested"]]) {
    const result = await client.callTool({ name, arguments: { file, settings } });
    assert.equal(result.isError, undefined);
    assert.deepEqual(result.structuredContent, { status, settings });
    assert.deepEqual(result._meta?.file, file);
    assert.doesNotMatch(JSON.stringify(result.content), /file_fixture|signature/);
  }
});

test("rejects unsupported tools, invalid attachments and out-of-range settings", async (t) => {
  const client = await connect(t);
  for (const args of [
    { settings: { feedMmMin: -1 } },
    { settings: { travelMmMin: 0 } },
    { settings: { toolpathDetail: 0.01 } },
    { settings: { widthMm: "100" } },
    { settings: { threshold: 300 } },
    { settings: { toolOn: "CUSTOM_COMMAND" } },
    { file: { download_url: "https://example.com/input.svg" } },
    { file: { download_url: "https://files.oaiusercontent.com/test", file_id: "file_fixture" }, text: "Hello" },
    { text: "a".repeat(8_001) },
  ]) {
    const result = await client.callTool({ name: WORKSPACE_TOOL, arguments: args });
    assert.equal(result.isError, true, JSON.stringify(args).slice(0, 200));
  }
  const missingFile = await client.callTool({ name: IMPORT_FILE_TOOL, arguments: { settings: { widthMm: 100 } } });
  const missingId = await client.callTool({
    name: IMPORT_FILE_TOOL, arguments: { file: { download_url: "https://files.oaiusercontent.com/test" } },
  });
  const unsupported = await client.callTool({ name: "export_gcode" });
  assert.equal(missingFile.isError, true);
  assert.equal(missingId.isError, true);
  assert.equal(unsupported.isError, true);
});

test("sanitizes missing workspace asset errors", async (t) => {
  const client = await connect(t, {
    ASSETS: { async fetch() { throw new Error("Internal asset error"); } },
  });
  await assert.rejects(client.readResource({ uri: WORKSPACE_URI }), (error: Error) => {
    assert.match(error.message, /workspace could not be loaded/i);
    assert.doesNotMatch(error.message, /Internal asset error/);
    return true;
  });
});

test("returns minimal uncacheable health, and only exposes the defined routes", async () => {
  const health = await worker.fetch(new Request(new URL("/health", endpoint)), env);
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("cache-control"), "no-store");
  assert.equal(health.headers.get("x-content-type-options"), "nosniff");
  assert.deepEqual(await health.json(), { status: "ok" });
  assert.equal((await send()).status, 405);
  assert.equal((await send({ method: "DELETE" })).status, 405);
  assert.equal((await worker.fetch(new Request(new URL("/other", endpoint)), env)).status, 404);
});

test("rejects cross-origin requests and enables ChatGPT preflights", async () => {
  for (const origin of ["https://example.com", "https://chatgpt.com.example.com", "null"]) {
    const response = await send({ method: "POST", headers: { Origin: origin } });
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
  }
  const allowed = await send({ method: "OPTIONS", headers: { Origin: "https://chatgpt.com" } });
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("Access-Control-Allow-Origin"), "https://chatgpt.com");
  assert.match(allowed.headers.get("Vary") ?? "", /Origin/i);
});

test("rejects malformed, compressed, and oversized MCP bodies", async () => {
  const headers = { Accept: "application/json, text/event-stream", "Content-Type": "application/json" };
  const malformed = await send({ method: "POST", headers, body: "{" });
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json()).error.code, -32700);

  const compressed = await send({ method: "POST", headers: { ...headers, "Content-Encoding": "gzip" }, body: "{}" });
  assert.equal(compressed.status, 415);

  const oversized = await send({ method: "POST", headers, body: " ".repeat(65_537) });
  assert.equal(oversized.status, 413);
  const declaredOversize = await send({
    method: "POST", headers: { ...headers, "Content-Length": "65537" }, body: "{}",
  });
  assert.equal(declaredOversize.status, 413);
});

test("rejects unacceptable media before parsing and enforces the limit on streamed bodies", async () => {
  const headers = { Accept: "application/json, text/event-stream", "Content-Type": "application/json" };
  const invalidAccept = await send({ method: "POST", headers: { ...headers, Accept: "application/json" }, body: "{}" });
  assert.equal(invalidAccept.status, 406);
  const invalidContentType = await send({ method: "POST", headers: { ...headers, "Content-Type": "text/plain" }, body: "{}" });
  assert.equal(invalidContentType.status, 415);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(32_768));
      controller.enqueue(new Uint8Array(32_769));
      controller.close();
    },
  });
  // Node requires the duplex option for request streams. No Content-Length
  // header is supplied, so the limit must apply to bytes actually consumed.
  const init: RequestInit & { duplex: "half" } = { method: "POST", headers, body, duplex: "half" };
  const streamed = await send(init);
  assert.equal(streamed.status, 413);
  assert.equal(streamed.headers.get("cache-control"), "no-store");
});

test("accepts one MCP message per POST and rejects batches before reading the workspace asset", async () => {
  const request = { jsonrpc: "2.0", id: 1, method: "resources/read", params: { uri: WORKSPACE_URI } };
  const headers = { Accept: "application/json, text/event-stream", "Content-Type": "application/json" };
  let reads = 0;
  const bindings = { ASSETS: { async fetch(request: Request) { reads++; return env.ASSETS.fetch(request); } } };
  const post = (message: unknown) => worker.fetch(new Request(endpoint, {
    method: "POST", headers, body: JSON.stringify(message),
  }), bindings);

  const batch = await post([request]);
  assert.equal(batch.status, 400);
  assert.match((await batch.json()).error.message, /one MCP message/);
  assert.equal(reads, 0);

  const single = await post(request);
  assert.equal(single.status, 200);
  assert.equal((await single.json()).result.contents[0].text, html);
  assert.equal(reads, 1);
});
