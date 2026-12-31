import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { attachmentOrigins, workspaceFileSchema, workspaceSettingsSchema } from "../shared/workspace.ts";

export const WORKSPACE_URI = "ui://image-to-gcode/workspace.html";
export const WORKSPACE_TOOL = "open_workspace";

const widgetDescription = "Adjust plotter, paper, and conversion settings, preview the toolpath, and inspect and export validated G-code.";
const resourceMeta = {
  ui: {
    csp: { connectDomains: attachmentOrigins, resourceDomains: [], frameDomains: [] },
    permissions: { clipboardWrite: {} },
    prefersBorder: true,
  },
  "openai/widgetDescription": widgetDescription,
};

const inputSchema = z.strictObject({
  settings: workspaceSettingsSchema.optional().describe("Initial settings. Omit settings the user has not specified."),
  file: workspaceFileSchema.optional().describe(
    "One PNG, JPEG, WebP, SVG, DOCX, or text-based PDF attachment that the user asks to convert. Use the file reference supplied by ChatGPT. Omit when the user has not provided a file.",
  ),
  text: z.string().min(1).max(8_000).optional().describe(
    "Optional short text to plot as handwriting. Include it only when the user explicitly asks to plot that text and omit it when a file is supplied.",
  ),
}).refine(({ file, text }) => !file || text === undefined, { message: "Choose one attachment or supply text, not both." });
const outputSchema = z.strictObject({
  status: z.literal("workspace_requested"),
  settings: workspaceSettingsSchema,
});

export function createMcpServer(loadWorkspaceHtml: (signal: AbortSignal) => Promise<string>, reportError: (error: unknown) => void = () => {}) {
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
      } catch (error) {
        reportError(error);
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
        "Open an Image to G-code conversion for an attachment or supplied text. If the user asks to convert an attached file, " +
        "pass it in file and include requested dimensions, placement, and feed rates in settings in the same call. " +
        "The widget imports and previews the source automatically when it has access to the file. " +
        "If the attachment is unavailable, open the workspace for manual file selection. Export requires user review in the widget.",
      inputSchema,
      outputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: {
        ui: { resourceUri: WORKSPACE_URI, visibility: ["model"] },
        securitySchemes: [{ type: "noauth" }],
        "openai/fileParams": ["file"],
        "openai/toolInvocation/invoking": "Opening the conversion workspace",
        "openai/toolInvocation/invoked": "Conversion workspace opened",
      },
    },
    ({ settings, text, file }) => ({
      content: [{
        type: "text",
        text: file
          ? "The workspace will try to load the selected attachment and apply the requested settings. If the attachment is unavailable, choose the file in the workspace."
          : text
          ? "Configure and preview the supplied text in the workspace."
          : "Choose a local file or enter text in the workspace to start converting.",
      }],
      structuredContent: { status: "workspace_requested" as const, settings: settings ?? {} },
      ...(file ? { _meta: { file } } : text === undefined ? {} : { _meta: { text } }),
    }),
  );

  return server;
}
