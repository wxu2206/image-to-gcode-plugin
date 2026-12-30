import { defaults, defaultTextLayout, profiles, readSource, startJob, textSource } from '../engine';
import { convert } from '../vendor/image-to-gcode/src/core/conversion';
import { resampleForToolpath } from '../vendor/image-to-gcode/src/core/detail';
import { generate } from '../vendor/image-to-gcode/src/core/gcode';
import { cleanupTinyArtifacts, processImage } from '../vendor/image-to-gcode/src/core/image';
import { layoutText } from '../vendor/image-to-gcode/src/text/layout';
import { PAGE_BREAK } from '../vendor/image-to-gcode/src/text/types';
import { optimizeToolpath } from '../vendor/image-to-gcode/src/core/optimize';
import { SVG_LIMITS } from '../vendor/image-to-gcode/src/vector/model';
import { flattenVectorDocument } from '../vendor/image-to-gcode/src/vector/flatten';
import type { Toolpath } from '../vendor/image-to-gcode/src/core/types';

const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 70"><path d="M10 55 Q50 5 90 55 M25 52 L75 52" stroke="black" fill="none"/></svg>';
const artwork = { ...defaults, outputWidth: 40, outputHeight: 28, offsetX: 15, offsetY: 10, rotationDeg: 12, workWidth: 240, workHeight: 320, toolpathDetail: 0.7 };
const paper = { ...defaultTextLayout };
const plotter = { ...profiles[1], toolOn: 'M3', toolOff: 'M5' };

function verify(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function rejects(operation: () => Promise<unknown>, message: RegExp) {
  try {
    await operation();
  } catch (error) {
    verify(message.test(String(error)), `Expected ${message}, got ${String(error)}`);
    return;
  }
  throw new Error(`Expected rejection matching ${message}`);
}

async function fromFixture(file: string, mime: string) {
  const response = await fetch(`./fixtures/${file}`);
  verify(response.ok, `Missing fixture ${file}`);
  return new File([await response.arrayBuffer()], file, { type: mime });
}

async function bitmap(size: number, type: 'image/png' | 'image/jpeg' | 'image/webp') {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d')!;
  context.fillStyle = 'white';
  context.fillRect(0, 0, size, size);
  context.fillStyle = 'black';
  context.beginPath();
  context.arc(size / 2, size / 2, size / 3, 0, Math.PI * 2);
  context.fill();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.92));
  verify(blob && blob.type === type, 'Browser did not encode test image');
  return new File([blob], `circle.${type.split('/')[1]}`, { type });
}

export const engineCases = {
  async 'Native SVG preview and G-code match the standalone pipeline'(signal: AbortSignal) {
    const source = await readSource(new File([svg], 'drawing.svg', { type: 'image/svg+xml' }), signal);
    verify(source.kind === 'vector', 'Expected vector input');
    const job = await startJob(source, artwork, plotter, paper, 0, signal);
    const upstream = optimizeToolpath(flattenVectorDocument(source.document, artwork).toolpath, artwork).toolpath;
    await verifyParity(job, upstream, artwork);
  },
  async 'PNG, JPEG and WebP convert through all three raster modes'(signal: AbortSignal) {
    const examples = [
      ['image/png', 48, 'raster'], ['image/jpeg', 384, 'contour'], ['image/webp', 1600, 'grayscale'],
    ] as const;
    for (const [mime, size, mode] of examples) {
      const source = await readSource(await bitmap(size, mime), signal);
      verify(source.kind === 'raster' && source.width === size && source.pixels.width === Math.min(size, 900), 'Incorrect raster dimensions');
      const job = await startJob(source, artwork, plotter, paper, 0, signal, undefined, mode);
      const processed = processImage(source.pixels, artwork);
      const reduced = resampleForToolpath(cleanupTinyArtifacts(processed, artwork).image, artwork);
      await verifyParity(job, convert(reduced, artwork, mode), artwork);
    }
  },
  async 'Typed text keeps stroke order and paginates'(signal: AbortSignal) {
    const source = textSource(`FIRST${PAGE_BREAK}SECOND`);
    const job = await startJob(source, artwork, plotter, paper, 1, signal);
    verify(job.textPage?.pageCount === 2 && job.textPage.page === 1, 'Document has the wrong page');
    const settings = { ...artwork, outputWidth: paper.pageWidthMm, outputHeight: paper.pageHeightMm, rotationDeg: 0, offsetX: 0, offsetY: 0 };
    const exportable = await startJob(source, settings, plotter, paper, 1, signal);
    await verifyParity(exportable, layoutText({ text: source.text, page: 1, layout: paper }).toolpath, settings);
  },
  async 'DOCX and text-PDF import in the document worker'(signal: AbortSignal) {
    const docx = await fromFixture('writing.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    const pdf = await fromFixture('writing.pdf', 'application/pdf');
    for (const [file, text, pages] of [[docx, 'Second page', 2], [pdf, 'Selectable text', 1]] as const) {
      const source = await readSource(file, signal);
      verify(source.kind === 'text' && source.text.includes(text) && source.sourcePages === pages, 'Incorrect extraction');
      const settings = { ...artwork, rotationDeg: 0, offsetX: 0, offsetY: 0 };
      const job = await startJob(source, settings, plotter, paper, pages - 1, signal);
      verify(job.stats.working > 0 && /G21/.test(await job.serialize(true)), 'Document did not serialize in mm');
    }
  },
  async 'Machine bounds, missing commands, and non-finite settings block export'(signal: AbortSignal) {
    const source = await readSource(new File([svg], 'drawing.svg', { type: 'image/svg+xml' }), signal);
    for (const [settings, profile, check] of [
      [{ ...artwork, offsetX: 300 }, plotter, 'work-envelope-x'],
      [artwork, profiles[1], 'tool-commands'],
    ] as const) {
      const job = await startJob(source, settings, profile, paper, 0, signal);
      verify(job.preflight.checks.some((item) => item.id === check && item.severity === 'blocking'), `Missing blocker ${check}`);
      await rejects(() => job.serialize(true), /blocking/i);
    }
    await rejects(() => startJob(source, { ...artwork, feed: Number.NaN }, plotter, paper, 0, signal), /malformed numeric/);
    const job = await startJob(source, artwork, plotter, paper, 0, signal);
    await rejects(() => job.serialize(false), /review.*warnings/i);
  },
  async 'Malformed and oversized inputs are rejected and SVG active content is ignored'(signal: AbortSignal) {
    const file = (body: string | Blob, name = 'untrusted.svg', type = 'image/svg+xml') => new File([body], name, { type });
    await rejects(() => readSource(file('<svg><path>'), signal), /malformed XML/);
    await rejects(() => readSource(file('x'.repeat(5 * 1024 * 1024 + 1)), signal), /smaller than 5 MB/);
    await rejects(() => readSource(file('invalid', 'fake.png', 'image/png'), signal), /valid|support|header/i);
    const active = svg.replace('</svg>', '<script>globalThis.executedSvgScript=true</script><image href="https://example.invalid/should-not-load" width="20" height="20"/></svg>');
    const clean = await readSource(file(active), signal);
    verify(clean.kind === 'vector' && clean.warnings.some((warning) => /script/.test(warning)) && clean.warnings.some((warning) => /external/.test(warning)), 'SVG sanitization warnings missing');
    verify(!('executedSvgScript' in globalThis), 'SVG script ran');
    const manyGroups = svg.replace('</svg>', '<g>'.repeat(SVG_LIMITS.maxDepth + 2) + '</g>'.repeat(SVG_LIMITS.maxDepth + 2) + '</svg>');
    await rejects(() => readSource(file(manyGroups), signal), /nesting depth/);
  },
  async 'Superseded conversion is cancelled before it can export'(signal: AbortSignal) {
    const source = await readSource(new File([svg], 'drawing.svg', { type: 'image/svg+xml' }), signal);
    const controller = new AbortController();
    const initial = startJob(source, artwork, plotter, paper, 0, controller.signal);
    controller.abort();
    await rejects(() => initial, /AbortError/);
    const job = await startJob(source, artwork, plotter, paper, 0, signal);
    verify(job.moves.length > 0, 'Replacement conversion did not complete');
  },
};

async function verifyParity(job: Awaited<ReturnType<typeof startJob>>, path: Toolpath, settings: typeof artwork) {
  const expected = generate(path, settings, plotter);
  verify(job.stats.movementCount === expected.moves.length && job.stats.working > 0, 'Move count differs from standalone');
  verify(job.stats.time > 0 && Number.isFinite(job.stats.time), 'Missing runtime estimate');
  const endpoints = (move: (typeof expected.moves)[number]) => [move.command, move.from.x, move.from.y, move.to.x, move.to.y];
  verify(job.moves.length === expected.moves.length
    && JSON.stringify(job.moves.map(endpoints)) === JSON.stringify(expected.moves.map(endpoints)), 'Preview differs from canonical movements');
  verify(await job.serialize(true) === expected.code, 'G-code differs from standalone');
}
