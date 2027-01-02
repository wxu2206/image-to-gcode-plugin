import { useEffect, useRef, useState } from 'react';
import { Crosshair, Minus, Move as PanIcon, Pause, Play, Plus } from 'lucide-react';
import type { Move, Settings } from '../vendor/image-to-gcode/src/core/types';
import { advancePlaybackMinutes, playbackPosition } from '../vendor/image-to-gcode/src/visualization/playback';
import { formatPlaybackClock } from '../vendor/image-to-gcode/src/utils/duration';
import { clampZoom } from '../vendor/image-to-gcode/src/visualization/viewport';
import { paperDimensions, type Paper } from './settings';

type PreviewProps = {
  moves: readonly Move[] | undefined;
  timing?: { endMinutes: Float64Array; totalMinutes: number };
  settings: Settings;
  paper: Paper;
  hasSource: boolean;
  pending: boolean;
  theme: 'dark' | 'light';
};

const restingView = { zoom: 1, x: 0, y: 0 };

export function ToolpathPreview({ moves, timing, settings, paper, hasSource, pending, theme }: PreviewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pointer = useRef<{ id: number; x: number; y: number } | null>(null);
  const [view, setView] = useState(restingView);
  const [travel, setTravel] = useState(false);
  const [touchPan, setTouchPan] = useState(false);
  const [paths, setPaths] = useState<{ moves: readonly Move[]; work: Path2D; travel: Path2D }>();
  const [size, setSize] = useState({ width: 0, height: 0 });
  const { workWidth, workHeight } = settings;
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [speed, setSpeed] = useState(10);
  const [showPosition, setShowPosition] = useState(false);
  const elapsedRef = useRef(0);
  const totalMinutes = timing?.totalMinutes ?? 0;
  const dimensions = paperDimensions(paper);
  const visibleWidth = Math.max(workWidth, dimensions.width);
  const visibleHeight = Math.max(workHeight, dimensions.height);
  const scale = Math.max(0.000000001, Math.min((size.width - 52) / visibleWidth, (size.height - 52) / visibleHeight)) * view.zoom;
  const originX = (size.width - visibleWidth * scale) / 2 + view.x;
  const originY = (size.height + visibleHeight * scale) / 2 + view.y;
  const position = showPosition && moves && timing && paths?.moves === moves
    ? playbackPosition(moves, timing.endMinutes, elapsed)
    : null;

  useEffect(() => {
    setPlaying(false);
    setShowPosition(false);
    setElapsed(0);
    elapsedRef.current = 0;
  }, [moves]);

  useEffect(() => {
    if (!playing || !totalMinutes) return;
    const beganAt = performance.now();
    const beganMinute = elapsedRef.current;
    let frame = 0;
    const tick = (time: number) => {
      const next = advancePlaybackMinutes(beganMinute, time - beganAt, speed, totalMinutes);
      elapsedRef.current = next;
      setElapsed(next);
      if (next < totalMinutes) frame = requestAnimationFrame(tick);
      else setPlaying(false);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, speed, totalMinutes]);

  function togglePlayback() {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (elapsedRef.current >= totalMinutes) {
      elapsedRef.current = 0;
      setElapsed(0);
    }
    setShowPosition(true);
    setPlaying(true);
  }


  useEffect(() => {
    const current = canvasRef.current;
    if (!current) return;
    const observer = new ResizeObserver(() => setSize({ width: current.clientWidth, height: current.clientHeight }));
    observer.observe(current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!moves) {
      setPaths(undefined);
      return;
    }
    const paths = { moves, work: new Path2D(), travel: new Path2D() };
    let index = 0;
    let frame = 0;
    function append() {
      const deadline = performance.now() + 7;
      while (moves && index < moves.length && performance.now() < deadline) {
        const move = moves[index++];
        if (move.zOnly || (move.from.x === move.to.x && move.from.y === move.to.y)) continue;
        const path = move.working ? paths.work : paths.travel;
        path.moveTo(move.from.x, move.from.y);
        path.lineTo(move.to.x, move.to.y);
      }
      if (moves && index < moves.length) frame = requestAnimationFrame(append);
      else setPaths(paths);
    }
    frame = requestAnimationFrame(append);
    return () => cancelAnimationFrame(frame);
  }, [moves]);

  useEffect(() => {
    const element = canvasRef.current;
    const context = element?.getContext('2d');
    if (!element || !context || !size.width || !size.height || workWidth <= 0 || workHeight <= 0) return;
    const width = size.width;
    const height = size.height;
    const density = Math.min(3, window.devicePixelRatio || 1, Math.sqrt(4_000_000 / (width * height)));
    const backingWidth = Math.max(1, Math.round(width * density));
    const backingHeight = Math.max(1, Math.round(height * density));
    if (element.width !== backingWidth) element.width = backingWidth;
    if (element.height !== backingHeight) element.height = backingHeight;
    context.save();
    context.clearRect(0, 0, backingWidth, backingHeight);
    context.setTransform(density, 0, 0, density, 0, 0);
    const colors = getComputedStyle(element);
    const accent = colors.getPropertyValue('--accent').trim();
    const muted = colors.getPropertyValue('--muted').trim();
    const paperEdge = colors.getPropertyValue('--paper-edge').trim();
    const workArea = colors.getPropertyValue('--work-area').trim();
    const grid = colors.getPropertyValue('--plot-grid').trim();
    context.fillStyle = workArea;
    context.fillRect(originX, originY - workHeight * scale, workWidth * scale, workHeight * scale);
    context.strokeStyle = grid;
    context.beginPath();
    const stepMm = 10 ** Math.ceil(Math.log10(20 / scale));
    for (let x = Math.max(1, Math.ceil(-originX / scale / stepMm)); x * stepMm < workWidth; x++) {
      const pixel = originX + x * stepMm * scale;
      if (pixel > width) break;
      context.moveTo(pixel, originY);
      context.lineTo(pixel, originY - workHeight * scale);
    }
    for (let y = Math.max(1, Math.ceil((originY - height) / scale / stepMm)); y * stepMm < workHeight; y++) {
      const pixel = originY - y * stepMm * scale;
      if (pixel < 0) break;
      context.moveTo(originX, pixel);
      context.lineTo(originX + workWidth * scale, pixel);
    }
    context.stroke();
    context.strokeStyle = muted;
    context.strokeRect(originX, originY - workHeight * scale, workWidth * scale, workHeight * scale);
    context.strokeStyle = paperEdge;
    context.setLineDash([4, 4]);
    context.strokeRect(originX, originY - dimensions.height * scale, dimensions.width * scale, dimensions.height * scale);
    if (paper.margin > 0 && dimensions.width > 2 * paper.margin && dimensions.height > 2 * paper.margin) {
      context.globalAlpha = 0.45;
      context.strokeRect(
        originX + paper.margin * scale,
        originY - (dimensions.height - paper.margin) * scale,
        (dimensions.width - 2 * paper.margin) * scale,
        (dimensions.height - 2 * paper.margin) * scale,
      );
      context.globalAlpha = 1;
    }
    context.setLineDash([]);
    context.fillStyle = muted;
    context.font = '11px ui-monospace, monospace';
    context.fillText('0,0', originX + 5, originY + 15);
    context.textAlign = 'right';
    context.fillText(`${workWidth} mm`, originX + workWidth * scale, originY + 15);
    context.textAlign = 'left';
    context.fillText(`${workHeight} mm`, originX, originY - workHeight * scale - 7);

    if (paths && paths.moves === moves) {
      context.save();
      context.translate(originX, originY);
      context.scale(scale, -scale);
      context.lineCap = 'round';
      if (travel) {
        context.strokeStyle = muted;
        context.globalAlpha = 0.55;
        context.lineWidth = 0.8 / scale;
        context.stroke(paths.travel);
      }
      context.globalAlpha = 1;
      context.strokeStyle = accent;
      context.lineWidth = 1.4 / scale;
      context.stroke(paths.work);
      context.restore();
    }
    context.restore();
  }, [size, workWidth, workHeight, dimensions.width, dimensions.height, paper.margin, scale, originX, originY, travel, paths, moves, theme]);

  const zoom = (factor: number) => setView((previous) => ({ ...previous, zoom: clampZoom(previous.zoom * factor) }));

  return (
    <section className="preview" aria-labelledby="preview-title">
      <div className="preview-bar">
        <h2 id="preview-title">Toolpath preview</h2>
        <div className="actions" aria-label="Preview controls">
          <button type="button" className="icon-only" onClick={() => zoom(1 / 1.2)} aria-label="Zoom out" title="Zoom out"><Minus /></button>
          <button type="button" className="icon-only" onClick={() => zoom(1.2)} aria-label="Zoom in" title="Zoom in"><Plus /></button>
          <button type="button" className="icon-only" onClick={() => setView(restingView)} aria-label="Reset preview view" title="Reset view"><Crosshair /></button>
          <button type="button" className="icon-only touch-pan" aria-label="Pan with touch" title="Pan with touch" aria-pressed={touchPan} onClick={() => setTouchPan(!touchPan)}><PanIcon /></button>
          <button type="button" className="travel-toggle" aria-pressed={travel} onClick={() => setTravel(!travel)}>Travel</button>
        </div>
      </div>
      <div className="plot">
        <canvas
          ref={canvasRef}
          data-touch-pan={touchPan}
          tabIndex={0}
          aria-label="Toolpath view. Arrow keys pan. Plus and minus zoom. Zero resets the view."
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary || (event.pointerType === 'touch' && !touchPan)) return;
            pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const previous = pointer.current;
            if (!previous || event.pointerId !== previous.id) return;
            const dx = event.clientX - previous.x;
            const dy = event.clientY - previous.y;
            pointer.current = { id: previous.id, x: event.clientX, y: event.clientY };
            setView((previous) => ({ ...previous, x: previous.x + dx, y: previous.y + dy }));
          }}
          onLostPointerCapture={(event) => { if (event.pointerId === pointer.current?.id) pointer.current = null; }}
          onKeyDown={(event) => {
            if (event.key === '+' || event.key === '=') zoom(1.2);
            else if (event.key === '-') zoom(1 / 1.2);
            else if (event.key === '0') setView(restingView);
            else if (event.key === 'ArrowUp') setView((value) => ({ ...value, y: value.y - 15 }));
            else if (event.key === 'ArrowDown') setView((value) => ({ ...value, y: value.y + 15 }));
            else if (event.key === 'ArrowLeft') setView((value) => ({ ...value, x: value.x - 15 }));
            else if (event.key === 'ArrowRight') setView((value) => ({ ...value, x: value.x + 15 }));
            else return;
            event.preventDefault();
          }}
        />
        {position && <span className={`playback-marker${position.working ? ' working' : ''}`} aria-hidden="true"
          style={{ left: originX + position.point.x * scale, top: originY - position.point.y * scale }} />}
        {!hasSource && !pending && <p className="preview-message">Choose a file or enter text to preview its toolpath.</p>}
        {moves && paths?.moves !== moves && <p className="preview-message" role="status">Drawing preview…</p>}
      </div>
      <div className="legend" aria-label="Preview legend">
        <span><i />Work area</span><span><i className="paper-key" />Paper</span>
        <span><i className="drawing-key" />Working</span>
        {travel && <span><i className="travel-key" />Travel</span>}
      </div>
      {totalMinutes > 0 && <div className="playback">
        <button type="button" className="icon-only" aria-label={playing ? 'Pause toolpath playback' : 'Play toolpath playback'}
          title={playing ? 'Pause toolpath playback' : 'Play toolpath playback'} disabled={paths?.moves !== moves} onClick={togglePlayback}>
          {playing ? <Pause /> : <Play />}
        </button>
        <input type="range" aria-label="Playback position" min={0} max={totalMinutes} step={totalMinutes / 1000} value={elapsed}
          aria-valuetext={formatPlaybackClock(elapsed)} onChange={(event) => {
            const next = event.target.valueAsNumber;
            setPlaying(false);
            setShowPosition(true);
            setElapsed(next);
            elapsedRef.current = next;
          }} />
        <span>{formatPlaybackClock(elapsed)} / {formatPlaybackClock(totalMinutes)}</span>
        <select className="playback-speed" aria-label="Playback speed" value={speed} onChange={(event) => setSpeed(Number(event.target.value))}>
          {[1, 5, 10, 25].map((rate) => <option key={rate} value={rate}>{rate}×</option>)}
        </select>
      </div>}
    </section>
  );
}
