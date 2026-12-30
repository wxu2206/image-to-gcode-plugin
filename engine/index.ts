import DocumentWorker from '../vendor/image-to-gcode/src/workers/document.worker.ts?worker&inline';
import ToolpathWorker from '../vendor/image-to-gcode/src/workers/toolpath.worker.ts?worker&inline';
import { estimateComplexity } from '../vendor/image-to-gcode/src/core/complexity';
import { authorizeExport, buildPreflight, type PreflightResult } from '../vendor/image-to-gcode/src/core/exportReview';
import type { ToolpathStats } from '../vendor/image-to-gcode/src/core/gcode';
import { configurationErrors, profileErrors } from '../vendor/image-to-gcode/src/core/machine';
import type { ConversionMode, MachineProfile, Move, Settings } from '../vendor/image-to-gcode/src/core/types';
import { fromMillimetres } from '../vendor/image-to-gcode/src/core/units';
import { decodeImageFile, inputFileKind, readImagePixels, readSvgFile } from '../vendor/image-to-gcode/src/image/loadImage';
import { validateDocumentFile } from '../vendor/image-to-gcode/src/text/import';
import { defaultTextLayout, type TextLayoutSettings, type TextPageInfo } from '../vendor/image-to-gcode/src/text/types';
import { estimateVectorComplexity } from '../vendor/image-to-gcode/src/vector/complexity';
import type { VectorDocument } from '../vendor/image-to-gcode/src/vector/model';
import { parseSvgText } from '../vendor/image-to-gcode/src/vector/parseSvg';
import { isWorkerMessage, type WorkerMessage } from '../vendor/image-to-gcode/src/workers/messages';

export { defaults, profiles } from '../vendor/image-to-gcode/src/core/machine';
export { defaultTextLayout } from '../vendor/image-to-gcode/src/text/types';
export type { MachineProfile, Move, Settings, ConversionMode } from '../vendor/image-to-gcode/src/core/types';
export type { TextLayoutSettings, TextPageInfo } from '../vendor/image-to-gcode/src/text/types';

type SourceInfo = { name: string; width: number; height: number; warnings: string[] };
export type Source = SourceInfo & (
  | { kind: 'raster'; pixels: ImageData }
  | { kind: 'vector'; document: VectorDocument }
  | { kind: 'text'; text: string; sourcePages: number }
);
type RasterMode = Exclude<ConversionMode, 'vector' | 'text'>;
type Progress = (label: string, fraction: number) => void;
export type Job = {
  moves: Move[];
  stats: ToolpathStats;
  timing: { endMinutes: Float64Array; totalMinutes: number };
  warnings: string[];
  preflight: PreflightResult;
  textPage?: TextPageInfo;
  serialize(reviewedWarnings: boolean): Promise<string>;
};

export function textSource(text: string): Extract<Source, { kind: 'text' }> {
  if (text.length > 500_000) throw new Error('Use at most 500,000 characters.');
  return {
    kind: 'text', text, name: 'typed-text.txt', width: defaultTextLayout.pageWidthMm,
    height: defaultTextLayout.pageHeightMm, sourcePages: 1, warnings: [],
  };
}

/** One request at a time per worker. The signal owns the worker lifetime. */
function exchange<T>(
  worker: Worker,
  signal: AbortSignal,
  request: object,
  transfer: Transferable[],
  read: (data: unknown) => T | undefined,
): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const subscription = new AbortController();
    const options = { signal: subscription.signal };
    const fail = (error: unknown) => {
      subscription.abort();
      reject(error);
    };
    signal.addEventListener('abort', () => fail(signal.reason), options);
    worker.addEventListener('error', (event) => {
      event.preventDefault();
      fail(new Error('The local worker stopped. Check browser support and try again.'));
    }, options);
    worker.addEventListener('messageerror', () => fail(new Error('The browser could not read a worker response.')), options);
    worker.addEventListener('message', (event: MessageEvent<unknown>) => {
      try {
        const value = read(event.data);
        if (value === undefined) return;
        subscription.abort();
        resolve(value);
      } catch (error) {
        fail(error);
      }
    }, options);
    try {
      worker.postMessage(request, transfer);
    } catch (error) {
      fail(error);
    }
  });
}

async function readDocument(file: File, signal: AbortSignal): Promise<Extract<Source, { kind: 'text' }>> {
  const kind = validateDocumentFile(file);
  const data = await file.arrayBuffer();
  signal.throwIfAborted();
  const worker = new DocumentWorker();
  try {
    const extracted = await exchange(worker, signal, { type: 'extract', kind, id: 1, data }, [data], (value) => {
      const reply = value as { type?: unknown; message?: unknown; document?: Record<string, unknown> } | null;
      if (reply?.type === 'error' && typeof reply.message === 'string') throw new Error(reply.message);
      const doc = reply?.document;
      if (reply?.type !== 'result' || !doc || typeof doc.text !== 'string' || doc.text.length > 500_000
        || typeof doc.sourcePages !== 'number' || !Number.isInteger(doc.sourcePages) || doc.sourcePages < 1 || doc.sourcePages > 500
        || !Array.isArray(doc.warnings) || doc.warnings.length > 10_000
        || !doc.warnings.every((warning: unknown) => typeof warning === 'string' && warning.length <= 16_384)) {
        throw new Error('The document importer returned an invalid response.');
      }
      return { text: doc.text, warnings: doc.warnings as string[], sourcePages: doc.sourcePages };
    });
    return { ...textSource(extracted.text), ...extracted, name: file.name };
  } finally {
    worker.terminate();
  }
}

export async function readSource(file: File, signal: AbortSignal): Promise<Source> {
  signal.throwIfAborted();
  const kind = inputFileKind(file);
  if (kind === 'svg') {
    const markup = await readSvgFile(file);
    signal.throwIfAborted();
    const document = parseSvgText(markup);
    return { kind: 'vector', document, width: document.width, height: document.height, name: file.name, warnings: document.warnings };
  }
  if (kind === 'raster') {
    const image = await decodeImageFile(file);
    try {
      signal.throwIfAborted();
      return { kind: 'raster', pixels: readImagePixels(image), width: image.naturalWidth, height: image.naturalHeight, name: file.name, warnings: [] };
    } finally {
      image.removeAttribute('src');
    }
  }
  if (/\.(docx|pdf)$/i.test(file.name) || ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'].includes(file.type)) {
    return readDocument(file, signal);
  }
  throw new Error('Select a PNG, JPEG, WebP, SVG, DOCX, or text-based PDF.');
}

export async function startJob(
  source: Source,
  settings: Settings,
  profile: MachineProfile,
  layout: TextLayoutSettings,
  page: number,
  signal: AbortSignal,
  onProgress?: Progress,
  mode: RasterMode = 'raster',
): Promise<Job> {
  signal.throwIfAborted();
  const jobSettings = source.kind === 'text'
    ? { ...settings, outputWidth: fromMillimetres(layout.pageWidthMm, settings.units), outputHeight: fromMillimetres(layout.pageHeightMm, settings.units) }
    : { ...settings };
  const jobProfile = { ...profile };
  const errors = [...configurationErrors(jobSettings, jobProfile.kind), ...profileErrors(jobProfile)];
  if (errors.length) throw new Error(errors.join(' '));
  const estimate = source.kind === 'raster' ? estimateComplexity(source.pixels, jobSettings, mode)
    : source.kind === 'vector' ? estimateVectorComplexity(source.document, jobSettings) : null;
  if (estimate?.level === 'extreme') throw new Error(`This job may produce ${estimate.movements.toLocaleString()} movements. Choose coarser detail or reduce the output size.`);

  const transfer: Transferable[] = [];
  let payload;
  if (source.kind === 'raster') {
    const data = source.pixels.data.slice().buffer;
    transfer.push(data);
    payload = { kind: 'raster', pixels: { width: source.pixels.width, height: source.pixels.height, data } };
  } else if (source.kind === 'vector') {
    payload = { kind: 'vector', document: source.document };
  } else {
    payload = { kind: 'text', document: { text: source.text, layout, page } };
  }

  const worker = new ToolpathWorker();
  const terminate = () => worker.terminate();
  signal.addEventListener('abort', terminate, { once: true });
  function request<K extends WorkerMessage['type']>(type: K, data: object, transfers: Transferable[] = []) {
    return exchange<Extract<WorkerMessage, { type: K }>>(worker, signal, { id: 1, ...data }, transfers, (message) => {
      if (!isWorkerMessage(message)) throw new Error('The toolpath worker returned an invalid response.');
      if (message.id !== 1) return;
      if (message.type === 'error') throw new Error(message.message);
      if (message.type === 'progress') onProgress?.(message.label, message.overallProgress);
      if (message.type === type) return message as Extract<WorkerMessage, { type: K }>;
    });
  }

  try {
    const result = await request('result', {
      type: 'run', source: payload, mode: source.kind === 'raster' ? mode : source.kind,
      settings: jobSettings, profile: jobProfile,
    }, transfer);
    const preview = await request('preview-result', { type: 'prepare-preview', requestId: 1, quality: jobSettings.previewQuality });
    const warnings = [...new Set([...result.warnings, ...source.warnings])];
    const preflight = buildPreflight({
      current: true, placementPending: false, stats: result.stats, warnings,
      pathCount: result.timings.pathCount, settings: jobSettings, profile: jobProfile,
    });
    if (jobProfile.kind !== 'cnc' && !(jobProfile.toolOn.trim() && jobProfile.toolOff.trim())) {
      preflight.checks.push({ id: 'tool-commands', severity: 'blocking', title: 'Tool commands', message: 'Configure both tool-on and tool-off commands for this machine before exporting.' });
      preflight.status = 'blocked';
      preflight.blockingCount += 1;
    }
    let serialization: Promise<string> | undefined;
    return {
      moves: preview.moves, stats: result.stats, warnings, preflight, textPage: result.textPage,
      timing: { endMinutes: new Float64Array(preview.timing.endMinutes), totalMinutes: preview.timing.totalMinutes },
      serialize(reviewedWarnings) {
        const authorization = authorizeExport(preflight, 'download', reviewedWarnings);
        if (!authorization.allowed) return Promise.reject(new Error(authorization.reason));
        if (signal.aborted) return Promise.reject(signal.reason);
        serialization ??= request('gcode-result', { type: 'serialize-gcode', requestId: 2, outputKey: 'current', profile: jobProfile })
          .then((response) => response.code)
          .catch((error: unknown) => { serialization = undefined; throw error; });
        return serialization;
      },
    };
  } catch (error) {
    signal.removeEventListener('abort', terminate);
    terminate();
    throw error;
  }
}
