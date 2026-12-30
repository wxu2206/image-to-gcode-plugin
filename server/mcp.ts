import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { workspaceSettingsSchema } from "../shared/workspace.ts";

export const WORKSPACE_URI = "ui://image-to-gcode/workspace.html";
export const WORKSPACE_TOOL = "open_workspace";

const widgetDescription = "Adjust plotter, paper, and conversion settings, preview the toolpath, and inspect and export validated G-code.";
const resourceMeta = {
  ui: {
    csp: { connectDomains: [], resourceDomains: [], frameDomains: [] },
    permissions: { clipboardWrite: {} },
    prefersBorder: true,
  },
  "openai/widgetDescription": widgetDescription,
};

const inputSchema = z.strictObject({
  settings: workspaceSettingsSchema.optional().describe("Initial settings. Omit settings the user has not specified."),
  text: z.string().min(1).max(8_000).optional().describe(
    "Optional short text to plot as handwriting. Include it only when the user explicitly asks to plot that text. For files or longer text, direct the user to the workspace file picker or text editor.",
  ),
});
const outputSchema = z.strictObject({
  status: z.literal("workspace_requested"),
  settings: workspaceSettingsSchema,
});

export function createMcpServer(loadWorkspaceHtml: (signal: AbortSignal) => Promise<string>) {
  const server = new McpServer({ name: "image-to-gcode", title: "Image to G-code", version: "0.1.0" });

  registerAppResource(
    server,
    "Image to G-code workspace",
    WORKSPACE_URI,
    { description: widgetDescription, _meta: resourceMeta },
    async (_uri, { signal }) => {
      let text: string;
      try {
        text = await loadWorkspaceHtml(signal);
      } catch {
        throw new McpError(ErrorCode.InternalError, "The workspace could not be loaded. Try again.");
      }
      return { contents: [{ uri: WORKSPACE_URI, mimeType: RESOURCE_MIME_TYPE, text, _meta: resourceMeta }] };
    },
  );

  registerAppTool(
    server,
    WORKSPACE_TOOL,
    {
      title: "Open Image to G-code",
      description:
        "Open a conversion workspace for images, SVGs, and plotter handwriting with optional initial settings. " +
        "Use this to start a new conversion or open the workspace when the user asks to preview or export a new drawing. " +
        "Conversion and export happen in the workspace. This tool cannot access attachments, change an existing job, " +
        "or confirm a preview or export. Ask the user to select their source in the workspace.",
      inputSchema,
      outputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: {
        ui: { resourceUri: WORKSPACE_URI, visibility: ["model"] },
        securitySchemes: [{ type: "noauth" }],
        "openai/toolInvocation/invoking": "Opening the conversion workspace",
        "openai/toolInvocation/invoked": "Conversion workspace opened",
      },
    },
    ({ settings, text }) => ({
      content: [{
        type: "text",
        text: text
          ? "Configure and preview the supplied text in the workspace."
          : "Choose a local file or enter text in the workspace to start converting.",
      }],
      structuredContent: { status: "workspace_requested" as const, settings: settings ?? {} },
      ...(text === undefined ? {} : { _meta: { text } }),
    }),
  );

  return server;
}
