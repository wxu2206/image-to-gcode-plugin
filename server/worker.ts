import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { ErrorCode } from "@modelcontextprotocol/sdk/types.js";
import { createMcpServer } from "./mcp.ts";

export interface Env {
  SENTRY_DSN?: string;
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

function rpcError(status: number, message: string, headers?: HeadersInit): Response {
  return Response.json({
    jsonrpc: "2.0",
    id: null,
    error: { code: status === 500 ? ErrorCode.InternalError : ErrorCode.InvalidRequest, message },
  }, { status, headers });
}

async function serveMcp(request: Request, url: URL, env: Env, reportError: (error: unknown) => void): Promise<Response> {
  const origin = request.headers.get("Origin");
  if (origin !== null && origin !== url.origin && !CHATGPT_ORIGINS.has(origin)) {
    return secureResponse(rpcError(403, "Origin is not permitted."));
  }
  const respond = (response: Response) => secureResponse(response, origin ?? undefined);
  if (request.method === "OPTIONS" && origin) {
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

  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
    maxRequestBodySize: MAX_MCP_REQUEST_BYTES,
  });
  const server = createMcpServer(async (signal) => {
    const asset = await env.ASSETS.fetch(new Request(new URL("/index.html", url), { signal }));
    if (!asset.ok) throw new Error("Workspace asset unavailable.");
    return asset.text();
  }, reportError);

  try {
    await server.connect(transport);
    return respond(await transport.handleRequest(request));
  } catch (error) {
    reportError(error);
    return respond(rpcError(500, "The MCP request could not be completed."));
  } finally {
    await server.close();
  }
}

export function createWorker(reportError: (error: unknown) => void = () => {}) {
  return {
    fetch(request: Request, env: Env, ctx?: unknown): Response | Promise<Response> {
      // The instrumented entrypoint forwards Cloudflare’s execution context.
      void ctx;
      const url = new URL(request.url);
      if (url.pathname === "/mcp") return serveMcp(request, url, env, reportError);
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
}

export default createWorker();
