import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import worker from "../server/worker.ts";
import { WORKSPACE_TOOL, WORKSPACE_URI } from "../server/mcp.ts";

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

test("initializes a stateless client and advertises a read-only workspace tool", async (t) => {
  const client = await connect(t);
  assert.equal(client.getServerVersion()?.name, "image-to-gcode");
  assert.ok(client.getServerCapabilities()?.resources);
  const { tools } = await client.listTools();
  assert.equal(tools.length, 1);
  const [tool] = tools;
  assert.equal(tool.name, WORKSPACE_TOOL);
  assert.equal(tool.inputSchema.additionalProperties, false);
  assert.ok(tool.outputSchema);
  assert.equal(tool.annotations?.readOnlyHint, true);
  assert.equal(tool.annotations?.openWorldHint, false);
  assert.deepEqual(tool._meta?.securitySchemes, [{ type: "noauth" }]);
  assert.deepEqual(tool._meta?.ui, { resourceUri: WORKSPACE_URI, visibility: ["model"] });
});

test("lists and reads the widget with a policy that needs no network domains", async (t) => {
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
    csp: { connectDomains: [], resourceDomains: [], frameDomains: [] },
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

test("rejects unsupported tools, file references and out-of-range setting values", async (t) => {
  const client = await connect(t);
  for (const args of [
    { settings: { feedMmMin: -1 } },
    { settings: { toolpathDetail: 0.01 } },
    { settings: { widthMm: "100" } },
    { settings: { threshold: 300 } },
    { settings: { toolOn: "CUSTOM_COMMAND" } },
    { file: { download_url: "https://example.com/input.svg" } },
    { text: "a".repeat(8_001) },
  ]) {
    const result = await client.callTool({ name: WORKSPACE_TOOL, arguments: args });
    assert.equal(result.isError, true, JSON.stringify(args).slice(0, 200));
  }
  const result = await client.callTool({ name: "export_gcode" });
  assert.equal(result.isError, true);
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

  const compressed = await send({ method: "POST", headers: { ...headers, "Content-Encoding": "gzip" }, body: "{}" });
  assert.equal(compressed.status, 415);

  const oversized = await send({ method: "POST", headers, body: " ".repeat(65_537) });
  assert.equal(oversized.status, 413);
  const declaredOversize = await send({
    method: "POST", headers: { ...headers, "Content-Length": "65537" }, body: "{}",
  });
  assert.equal(declaredOversize.status, 413);
});
