import { z } from "zod";

const dimensionMm = z.number().positive().max(1_000_000);
const offsetMm = z.number().min(-1_000_000).max(1_000_000);

export const attachmentOrigins = ["https://files.oaiusercontent.com", "https://chatgpt.com"];
export const widgetMarker = '<meta name="image-to-gcode-host" content="mcp">';
export const MAX_TEXT_PAGE_MM = 2_000;

export function attachmentUrl(candidate: string): URL {
  const url = new URL(candidate);
  if (!attachmentOrigins.includes(url.origin) || url.protocol !== 'https:' || url.username || url.password || candidate.includes('#')) {
    throw new Error('Unsupported attachment download address.');
  }
  if (url.origin === 'https://chatgpt.com') {
    const path = /^https:\/\/[^/?#]+(\/[^?#]*)/i.exec(candidate)?.[1];
    const valid = path === '/backend-api/estuary/content' || (path?.startsWith('/backend-api/files/download/')
      && path.slice('/backend-api/files/download/'.length).split('/').every((part) => /^[\w.-]+$/.test(part) && part !== '.' && part !== '..'));
    if (!valid || path !== url.pathname) throw new Error('Unsupported ChatGPT attachment path.');
  }
  return url;
}

export const workspaceFileSchema = z.strictObject({
  download_url: z.string().min(1).max(16_384).refine((value) => {
    try { attachmentUrl(value); return true; } catch { return false; }
  }, 'Use a supported ChatGPT attachment download URL.').describe("Temporary download URL provided by ChatGPT."),
  file_id: z.string().regex(/^[\w-]{1,256}$/).describe("Attachment ID provided by ChatGPT."),
  mime_type: z.string().max(255).optional(),
  file_name: z.string().max(255).optional(),
});

export type WorkspaceFile = z.infer<typeof workspaceFileSchema>;

export const workspaceSettingsSchema = z.strictObject({
  widthMm: dimensionMm.optional().describe("Drawing width in millimetres."),
  heightMm: dimensionMm.optional().describe("Drawing height in millimetres."),
  paper: z.enum(["a4", "letter", "custom"]).optional().describe("Paper preset."),
  orientation: z.enum(["portrait", "landscape"]).optional().describe("Paper orientation."),
  paperWidthMm: dimensionMm.optional().describe("Custom paper width in millimetres."),
  paperHeightMm: dimensionMm.optional().describe("Custom paper height in millimetres."),
  marginMm: z.number().min(0).max(1_000_000).optional().describe("Paper margin on each edge in millimetres."),
  offsetXMm: offsetMm.optional().describe("Horizontal placement offset in millimetres."),
  offsetYMm: offsetMm.optional().describe("Vertical placement offset in millimetres."),
  rotationDeg: z.number().min(-360).max(360).optional().describe("Drawing rotation in degrees."),
  placement: z.enum(["center", "fit"]).optional().describe("Centre the drawing or scale it to fit the available paper area."),
  mode: z.enum(["raster", "contour", "grayscale"]).optional().describe("Raster conversion mode."),
  threshold: z.number().int().min(0).max(255).optional().describe("Raster threshold from 0 to 255."),
  invert: z.boolean().optional().describe("Invert the source image."),
  toolpathDetail: z.number().min(0.025).max(2).optional().describe("Geometry tolerance in millimetres. Smaller values preserve more detail."),
  lineSpacingMm: dimensionMm.optional().describe("Scanline spacing in millimetres."),
  profile: z.enum(["cnc", "pen", "laser", "grbl-pen", "grbl-laser", "marlin-pen", "generic"]).optional().describe("Machine profile. Choose only when the user identifies their machine type."),
  workWidthMm: dimensionMm.optional().describe("Machine work-area width in millimetres."),
  workHeightMm: dimensionMm.optional().describe("Machine work-area height in millimetres."),
  feedMmMin: dimensionMm.optional().describe("Drawing or cutting feed rate in mm/min. Convert units the user provides, for example 20 mm/s = 1200 mm/min."),
  travelMmMin: dimensionMm.optional().describe("Non-working travel feed rate in mm/min. Set only if the user specifies travel speed."),
});

export type WorkspaceSettings = z.infer<typeof workspaceSettingsSchema>;

export function textSizeError(settings: WorkspaceSettings): string | undefined {
  const { widthMm, heightMm, paperWidthMm, paperHeightMm } = settings;
  if ([widthMm, heightMm, paperWidthMm, paperHeightMm].some((size) => size !== undefined && size > MAX_TEXT_PAGE_MM)) {
    return 'Text and paper dimensions must be 2,000 mm or less.';
  }
}
