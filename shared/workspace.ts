import { z } from "zod";

const dimensionMm = z.number().positive().max(1_000_000);
const offsetMm = z.number().min(-1_000_000).max(1_000_000);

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
  feedMmMin: z.number().positive().max(1_000_000).optional().describe("Working feed rate in millimetres per minute."),
});

export type WorkspaceSettings = z.infer<typeof workspaceSettingsSchema>;
