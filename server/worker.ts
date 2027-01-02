import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { readRequestBody, requestBodyTooLargeMessage } from "@modelcontextprotocol/sdk/server/requestBody.js";
import { isJsonContentType } from "@modelcontextprotocol/sdk/shared/mediaType.js";
import { ErrorCode } from "@modelcontextprotocol/sdk/types.js";
import { createMcpServer } from "./mcp.ts";

interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

const MAX_MCP_REQUEST_BYTES = 64 * 1024;
const CHATGPT_ORIGINS = new Set(["https://chatgpt.com", "https://chat.openai.com"]);

function secureResponse(response: Response, origin?: string): Response {
  const headers = new Headers(response.headers);
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  headers.set("X-Frame-Options", "DENY");
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Expose-Headers", "MCP-Protocol-Version");
  }
  headers.append("Vary", "Origin");
  return new Response(response.body, { status: response.status, headers });
}

function rpcError(status: number, message: string, headers?: HeadersInit, code: number = ErrorCode.InvalidRequest): Response {
  return Response.json({
    jsonrpc: "2.0",
    id: null,
    error: { code, message },
  }, { status, headers });
}

async function serveMcp(request: Request, url: URL, env: Env): Promise<Response> {
  const origin = request.headers.get("Origin");
  if (origin !== null && origin !== url.origin && !CHATGPT_ORIGINS.has(origin)) {
    return secureResponse(rpcError(403, "Origin is not permitted."));
  }
  const respond = (response: Response) => secureResponse(response, origin ?? undefined);
  if (request.method === "OPTIONS") {
    if (!origin) return respond(new Response(null, { status: 204, headers: { Allow: "POST, OPTIONS" } }));
    return respond(new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "Accept, Content-Type, MCP-Protocol-Version",
        "Access-Control-Max-Age": "600",
      },
    }));
  }
  if (request.method !== "POST") {
    return respond(rpcError(405, "This stateless endpoint accepts MCP requests over POST.", { Allow: "POST, OPTIONS" }));
  }
  if (!["", "identity"].includes(request.headers.get("Content-Encoding")?.trim().toLowerCase() ?? "")) {
    return respond(rpcError(415, "Compressed MCP request bodies are not supported."));
  }
  const accept = request.headers.get("Accept");
  if (!accept?.includes("application/json") || !accept.includes("text/event-stream")) {
    return respond(rpcError(406, "Client must accept both application/json and text/event-stream.", undefined, -32000));
  }
  if (!isJsonContentType(request.headers.get("Content-Type"))) {
    return respond(rpcError(415, "Content-Type must be application/json.", undefined, -32000));
  }

  let parsedBody: unknown;
  try {
    const body = await readRequestBody(request, MAX_MCP_REQUEST_BYTES);
    if (body.tooLarge) return respond(rpcError(413, requestBodyTooLargeMessage(MAX_MCP_REQUEST_BYTES), undefined, -32000));
    parsedBody = JSON.parse(body.text);
  } catch {
    return respond(rpcError(400, "Parse error: Invalid JSON", undefined, ErrorCode.ParseError));
  }
  if (Array.isArray(parsedBody)) return respond(rpcError(400, "Send one MCP message per request."));

  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
    maxRequestBodySize: MAX_MCP_REQUEST_BYTES,
  });
  const server = createMcpServer(async (signal) => {
    const asset = await env.ASSETS.fetch(new Request(new URL("/index.html", url), { signal }));
    if (!asset.ok) throw new Error("Workspace asset unavailable.");
    return asset.text();
  });

  try {
    await server.connect(transport);
    return respond(await transport.handleRequest(request, { parsedBody }));
  } catch {
    return respond(rpcError(500, "The MCP request could not be completed.", undefined, ErrorCode.InternalError));
  } finally {
    await server.close();
  }
}

export default {
  fetch(request: Request, env: Env): Response | Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/mcp") return serveMcp(request, url, env);
    if (url.pathname === "/health") {
      if (request.method === "GET") return secureResponse(Response.json({ status: "ok" }));
      if (request.method === "HEAD") {
        return secureResponse(new Response(null, { headers: { "Content-Type": "application/json" } }));
      }
      return secureResponse(new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } }));
    }
    if (url.pathname === "/" && (request.method === "GET" || request.method === "HEAD")) {
      return env.ASSETS.fetch(new Request(new URL("/index.html", url), { method: request.method }));
    }
    return secureResponse(new Response(null, { status: 404 }));
  },
};
