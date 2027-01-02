import { MAX_TEXT_PAGE_MM, type WorkspaceSettings } from '../shared/workspace';
import { defaults, profiles } from '../vendor/image-to-gcode/src/core/machine';
import { normalizeRotation, rotatedDimensions, transformedBounds } from '../vendor/image-to-gcode/src/core/transform';
import type { MachineProfile, Settings } from '../vendor/image-to-gcode/src/core/types';
import { defaultTextLayout } from '../vendor/image-to-gcode/src/text/types';

export type RasterMode = 'raster' | 'contour' | 'grayscale';
export type Paper = { size: 'a4' | 'letter' | 'custom'; orientation: 'portrait' | 'landscape'; width: number; height: number; margin: number };
export type Placement = 'center' | 'fit';
export const initialProfile = profiles.find((profile) => profile.id === 'pen')!;
export const initialPaper: Paper = { size: 'a4', orientation: 'portrait', width: 210, height: 297, margin: 10 };
export const initialLayout = { ...defaultTextLayout };

export function machineDefaults(settings: Settings, profile: MachineProfile): Settings {
  return {
    ...settings,
    feed: profile.feed,
    travel: profile.travel,
    safeZ: profile.safeZ,
    workZ: profile.workZ,
    maxDepth: profile.workZ,
    passes: 1,
  };
}

export const initialSettings = machineDefaults(defaults, initialProfile);

export function paperDimensions(paper: Paper) {
  const [width, height] = paper.size === 'a4' ? [210, 297]
    : paper.size === 'letter' ? [215.9, 279.4]
      : [paper.width, paper.height];
  return paper.orientation === 'landscape' && width < height ? { width: height, height: width }
    : paper.orientation === 'portrait' && width > height ? { width: height, height: width }
      : { width, height };
}

export function ownPaperPlacement(settings: Settings, paper: Paper, placement: Placement, isText = false) {
  const dimensions = paperDimensions(paper);
  const next = { ...settings };
  const width = placement === 'fit' ? Math.min(dimensions.width, settings.workWidth) : dimensions.width;
  const height = placement === 'fit' ? Math.min(dimensions.height, settings.workHeight) : dimensions.height;
  if (placement === 'fit') {
    const bounds = rotatedDimensions(settings.outputWidth, settings.outputHeight, settings.rotationDeg);
    const inset = isText ? 0 : 2 * paper.margin;
    const availableWidth = width - inset;
    const availableHeight = height - inset;
    if (availableWidth <= 0 || availableHeight <= 0 || bounds.width <= 0 || bounds.height <= 0) return settings;
    const scale = Math.min(availableWidth / bounds.width, availableHeight / bounds.height);
    next.outputWidth *= scale;
    next.outputHeight *= scale;
  }
  const bounds = transformedBounds(next);
  next.offsetX += width / 2 - (bounds.minX + bounds.maxX) / 2;
  next.offsetY += height / 2 - (bounds.minY + bounds.maxY) / 2;
  return next;
}

export function resize(settings: Settings, dimension: 'outputWidth' | 'outputHeight', value: number, ratio: number, isText = false): Settings {
  if (!settings.lockAspect || !Number.isFinite(ratio) || ratio <= 0) return { ...settings, [dimension]: value };
  if (isText) value = Math.min(value, MAX_TEXT_PAGE_MM * Math.min(1, dimension === 'outputWidth' ? ratio : 1 / ratio));
  return dimension === 'outputWidth'
    ? { ...settings, outputWidth: value, outputHeight: value / ratio }
    : { ...settings, outputWidth: value * ratio, outputHeight: value };
}

export function applyParameters(
  settings: Settings, profile: MachineProfile, paper: Paper, params: WorkspaceSettings, ratio: number, isText = false,
) {
  const nextProfile = params.profile === profile.id ? profile : profiles.find((candidate) => candidate.id === params.profile) ?? profile;
  const nextPaper: Paper = {
    size: params.paper ?? paper.size,
    orientation: params.orientation ?? paper.orientation,
    margin: params.marginMm ?? paper.margin,
    width: params.paperWidthMm ?? paper.width,
    height: params.paperHeightMm ?? paper.height,
  };
  let next = nextProfile === profile ? { ...settings } : machineDefaults(settings, nextProfile);
  if (isText && (params.paper || params.orientation || params.paperWidthMm !== undefined || params.paperHeightMm !== undefined)) {
    const dimensions = paperDimensions(nextPaper);
    next = { ...next, outputWidth: dimensions.width, outputHeight: dimensions.height };
  }
  const outputRatio = isText ? next.outputWidth / next.outputHeight : ratio;
  if (params.widthMm !== undefined && params.heightMm !== undefined) {
    next = { ...next, lockAspect: false, outputWidth: params.widthMm, outputHeight: params.heightMm };
  } else if (params.widthMm !== undefined) {
    next = resize(next, 'outputWidth', params.widthMm, outputRatio, isText);
  } else if (params.heightMm !== undefined) {
    next = resize(next, 'outputHeight', params.heightMm, outputRatio, isText);
  }
  next = {
    ...next,
    workWidth: params.workWidthMm ?? next.workWidth,
    workHeight: params.workHeightMm ?? next.workHeight,
    rotationDeg: normalizeRotation(params.rotationDeg ?? next.rotationDeg),
    feed: params.feedMmMin ?? next.feed,
    travel: params.travelMmMin ?? next.travel,
    threshold: params.threshold ?? next.threshold,
    invert: params.invert ?? next.invert,
    toolpathDetail: params.toolpathDetail ?? next.toolpathDetail,
    lineSpacing: params.lineSpacingMm ?? next.lineSpacing,
  };
  if (params.placement) next = ownPaperPlacement(next, nextPaper, params.placement, isText);
  next.offsetX = params.offsetXMm ?? next.offsetX;
  next.offsetY = params.offsetYMm ?? next.offsetY;
  const unchanged = (Object.keys(next) as (keyof Settings)[]).every((key) => Object.is(next[key], settings[key]));
  return { settings: unchanged ? settings : next, profile: nextProfile, paper: nextPaper };
}
