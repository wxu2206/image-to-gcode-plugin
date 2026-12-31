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
export const IMPORT_FILE_TOOL = "import_chat_file";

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
    "One supported attachment that the user wants to convert. Use the file reference supplied by ChatGPT; omit for text or manual selection.",
  ),
  text: z.string().min(1).max(8_000).optional().describe(
    "Optional short text to plot as handwriting. Include it only when the user asks to plot that text and omit it when a file is supplied.",
  ),
}).refine(({ file, text }) => !file || text === undefined, { message: "Choose one attachment or supply text, not both." });
const outputSchema = z.strictObject({
  status: z.literal("workspace_requested"),
  settings: workspaceSettingsSchema,
});
const fileInputSchema = z.strictObject({
  file: workspaceFileSchema.describe(
    "The PNG, JPEG, WebP, SVG, DOCX, or text-based PDF from this conversation that the user wants to convert. Pass the file reference provided by ChatGPT.",
  ),
  settings: workspaceSettingsSchema.optional().describe(
    "Apply the requested size, paper placement, drawing feed, and travel speed when the file opens. Omit settings the user has not specified.",
  ),
});
const fileOutputSchema = z.strictObject({
  status: z.literal("attachment_requested"),
  settings: workspaceSettingsSchema,
});
const workspaceToolMeta = {
  ui: { resourceUri: WORKSPACE_URI, visibility: ["model" as const] },
  securitySchemes: [{ type: "noauth" }],
};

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
        "Open Image to G-code to plot supplied text, choose a local file, or import an attachment. " +
        "Prefer import_chat_file for a file already in the conversation when available; older clients may pass the file here with the requested settings. " +
        "Export requires user review in the widget.",
      inputSchema,
      outputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: {
        ...workspaceToolMeta,
        "openai/fileParams": ["file"],
        "openai/toolInvocation/invoking": "Opening the conversion workspace",
        "openai/toolInvocation/invoked": "Conversion workspace opened",
      },
    },
    ({ settings, text, file }) => ({
      content: [{
        type: "text",
        text: file
          ? "The workspace will try to load the selected attachment and apply the requested settings. If unavailable, choose the file in the workspace."
          : text
          ? "Configure and preview the supplied text in the workspace."
          : "Choose a local file or enter text in the workspace to start converting.",
      }],
      structuredContent: { status: "workspace_requested" as const, settings: settings ?? {} },
      ...(file ? { _meta: { file } } : text === undefined ? {} : { _meta: { text } }),
    }),
  );

  registerAppTool(
    server,
    IMPORT_FILE_TOOL,
    {
      title: "Import a ChatGPT file",
      description:
        "Convert a supported image or document already in this conversation. Use this when the user wants to convert an attachment " +
        "or an image created in ChatGPT and the host provides it as a file. Pass that file and the requested dimensions or speeds together. " +
        "Image to G-code opens the file automatically and previews it. Export requires user review in the widget.",
      inputSchema: fileInputSchema,
      outputSchema: fileOutputSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
      _meta: {
        ...workspaceToolMeta,
        "openai/fileParams": ["file"],
        "openai/toolInvocation/invoking": "Opening the ChatGPT file in Image to G-code",
        "openai/toolInvocation/invoked": "Sent the file to Image to G-code",
      },
    },
    ({ settings, file }) => ({
      content: [{ type: "text", text: "Sent the file and conversion settings to the workspace. The widget will show import and preview status." }],
      structuredContent: { status: "attachment_requested" as const, settings: settings ?? {} },
      _meta: { file },
    }),
  );

  return server;
}
