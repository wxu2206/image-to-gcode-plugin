import { useId, useState, type ReactNode } from 'react';
import { ChevronDown, RotateCcw } from 'lucide-react';
import { profiles } from '../vendor/image-to-gcode/src/core/machine';
import type { MachineProfile, Settings } from '../vendor/image-to-gcode/src/core/types';
import { strokeFonts } from '../vendor/image-to-gcode/src/text/fonts';
import type { TextLayoutSettings } from '../vendor/image-to-gcode/src/text/types';
import type { Source } from '../engine';
import { MAX_TEXT_PAGE_MM } from '../shared/workspace';
import { paperDimensions, type Paper, type Placement, type RasterMode } from './settings';

type NumericProps = {
  label: string;
  value: number;
  change: (value: number) => void;
  min?: number;
  max?: number;
  step?: number;
};

export function Numeric({ label, value, change, min, max, step }: NumericProps) {
  const id = useId();
  const [draft, setDraft] = useState<{ value: string; invalid: boolean }>();
  const formatted = String(Number(value.toFixed(4)));
  const range = min !== undefined && max !== undefined ? ` from ${min} to ${max}`
    : min !== undefined ? ` of ${min} or more` : max !== undefined ? ` of ${max} or less` : '';
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    <input id={id} type="number" min={min} max={max} step="any" value={draft?.value ?? formatted}
      aria-invalid={draft?.invalid || undefined} aria-describedby={draft?.invalid ? `${id}-error` : undefined}
      onBlur={() => { if (!draft?.invalid) setDraft(undefined); }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && draft?.invalid) {
          setDraft(undefined);
          return;
        }
        if (!step || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
        event.preventDefault();
        const next = Math.max(min ?? -Infinity, Math.min(max ?? Infinity, value + (event.key === 'ArrowUp' ? step : -step)));
        setDraft(undefined);
        change(next);
      }}
      onChange={(event) => {
        const { value, valueAsNumber, validity } = event.currentTarget;
        const invalid = !Number.isFinite(valueAsNumber) || !validity.valid;
        setDraft({ value, invalid });
        if (!invalid) change(valueAsNumber);
      }}
    />
    {draft?.invalid && <span className="field-error" id={`${id}-error`} aria-live="polite">
      Enter a number{range}. The current setting is {formatted}.
    </span>}
  </div>;
}

function Accordion({ title, children, open }: { title: string; children: ReactNode; open?: boolean }) {
  return <details className="accordion" open={open}>
    <summary>{title}<ChevronDown size={16} aria-hidden="true" /></summary>
    <div className="accordion-body">{children}</div>
  </details>;
}

type Props = {
  settings: Settings;
  updateSettings: (settings: Partial<Settings>) => void;
  profile: MachineProfile;
  selectProfile: (profile: MachineProfile) => void;
  updateProfile: (patch: Partial<MachineProfile>) => void;
  paper: Paper;
  updatePaper: (paper: Partial<Paper>) => void;
  layout: TextLayoutSettings;
  updateLayout: (layout: Partial<TextLayoutSettings>) => void;
  mode: RasterMode;
  setMode: (mode: RasterMode) => void;
  source?: Source;
  resize: (dimension: 'outputWidth' | 'outputHeight', value: number) => void;
  place: (placement: Placement) => void;
  resetPlacement: () => void;
};

export function WorkspaceControls(props: Props) {
  const id = useId();
  const { settings, profile, paper, layout, mode, source, updateSettings, updatePaper, updateProfile, updateLayout } = props;
  const isText = source?.kind === 'text';
  const maximumDimension = isText ? MAX_TEXT_PAGE_MM : 1_000_000;
  const dimensions = paperDimensions(paper);
  const marginFits = 2 * paper.margin < Math.min(dimensions.width, dimensions.height, settings.workWidth, settings.workHeight);
  return <aside className="controls" aria-label="Conversion settings">
    <Accordion title="Paper & placement" open>
      <div className="fields">
        <label className="field">Paper
          <select value={paper.size} onChange={(event) => updatePaper({ size: event.target.value as Paper['size'] })}>
            <option value="a4">A4</option><option value="letter">Letter</option><option value="custom">Custom</option>
          </select>
        </label>
        <label className="field">Orientation
          <select value={paper.orientation} onChange={(event) => updatePaper({ orientation: event.target.value as Paper['orientation'] })}>
            <option value="portrait">Portrait</option><option value="landscape">Landscape</option>
          </select>
        </label>
        {paper.size === 'custom' && <>
          <Numeric label="Paper width (mm)" value={paper.width} min={1} max={maximumDimension} change={(width) => updatePaper({ width })} />
          <Numeric label="Paper height (mm)" value={paper.height} min={1} max={maximumDimension} change={(height) => updatePaper({ height })} />
        </>}
        <Numeric label="Width (mm)" value={settings.outputWidth} min={0.01} max={maximumDimension} change={(value) => props.resize('outputWidth', value)} />
        <Numeric label="Height (mm)" value={settings.outputHeight} min={0.01} max={maximumDimension} change={(value) => props.resize('outputHeight', value)} />
        <Numeric label="Rotation (°)" value={settings.rotationDeg} min={-180} max={180} step={15} change={(rotationDeg) => updateSettings({ rotationDeg })} />
        <Numeric label="Margin (mm)" value={paper.margin} min={0} max={1_000} change={(margin) => updatePaper({ margin })} />
        <Numeric label="X offset (mm)" value={settings.offsetX} min={-1_000_000} max={1_000_000} change={(offsetX) => updateSettings({ offsetX })} />
        <Numeric label="Y offset (mm)" value={settings.offsetY} min={-1_000_000} max={1_000_000} change={(offsetY) => updateSettings({ offsetY })} />
      </div>
      <label className="checkbox"><input type="checkbox" checked={settings.lockAspect} onChange={(event) => updateSettings({ lockAspect: event.target.checked })} />Lock aspect ratio</label>
      <div className="actions placement-actions">
        <button type="button" disabled={!marginFits} onClick={() => props.place('fit')}>Fit to paper</button>
        <button type="button" onClick={() => props.place('center')}>Centre</button>
        <button type="button" className="icon-only" aria-label="Reset placement" title="Reset placement" onClick={props.resetPlacement}><RotateCcw /></button>
      </div>
      {!marginFits && <p className="hint">Reduce the margin to fit within the paper and work area.</p>}
    </Accordion>
    <Accordion title="Conversion">
      {source?.kind === 'text' ? <div className="fields">
        <label className="field full-width">Stroke font
          <select value={layout.fontId} onChange={(event) => updateLayout({ fontId: event.target.value })}>
            {strokeFonts.map((font) => <option key={font.id} value={font.id}>{font.name}</option>)}
          </select>
        </label>
        <Numeric label="Font size (mm)" value={layout.fontSizeMm} min={0.5} max={100} step={0.5} change={(fontSizeMm) => updateLayout({ fontSizeMm })} />
        <Numeric label="Line height (×)" value={layout.lineSpacing} min={1} max={10} step={0.05} change={(lineSpacing) => updateLayout({ lineSpacing })} />
        <Numeric label="Letter spacing (mm)" value={layout.letterSpacingMm} min={0} max={10} step={0.05} change={(letterSpacingMm) => updateLayout({ letterSpacingMm })} />
        <label className="field">Alignment
          <select value={layout.alignment} onChange={(event) => updateLayout({ alignment: event.target.value as TextLayoutSettings['alignment'] })}>
            <option value="left">Left</option><option value="center">Centre</option><option value="right">Right</option>
          </select>
        </label>
      </div> : <div className="fields">
        {source?.kind === 'vector' ? <p className="hint full-width">Native SVG geometry</p> : <>
          <label className="field full-width">Mode
            <select value={mode} onChange={(event) => props.setMode(event.target.value as RasterMode)}>
              <option value="raster">Scanline</option><option value="contour">Contour</option><option value="grayscale">Grayscale</option>
            </select>
          </label>
          <label className="field full-width" htmlFor={id}>Threshold <output htmlFor={id}>{settings.threshold}</output>
            <input id={id} type="range" min={0} max={255} step={1} value={settings.threshold}
              onChange={(event) => updateSettings({ threshold: event.target.valueAsNumber })} />
          </label>
          <label className="field">Filter
            <select value={settings.filter} onChange={(event) => updateSettings({ filter: event.target.value as Settings['filter'] })}>
              <option value="grayscale">Grayscale</option><option value="threshold">Threshold</option><option value="edge">Edge</option><option value="dither">Dither</option>
            </select>
          </label>
          <Numeric label="Scan spacing (mm)" value={settings.lineSpacing} min={0.001} max={1_000} step={0.1} change={(lineSpacing) => updateSettings({ lineSpacing })} />
          <Numeric label="Brightness" value={settings.brightness} min={-255} max={255} change={(brightness) => updateSettings({ brightness })} />
          <Numeric label="Contrast" value={settings.contrast} min={-100} max={100} change={(contrast) => updateSettings({ contrast })} />
          <label className="checkbox full-width"><input type="checkbox" checked={settings.invert} onChange={(event) => updateSettings({ invert: event.target.checked })} />Invert image</label>
        </>}
        <Numeric label="Detail (mm)" value={settings.toolpathDetail} min={0.025} max={2} step={0.025} change={(toolpathDetail) => updateSettings({ toolpathDetail })} />
      </div>}
    </Accordion>
    <Accordion title="Machine">
      <label className="field">Profile
        <select value={profile.id} onChange={(event) => {
          const selected = profiles.find((candidate) => candidate.id === event.target.value);
          if (selected) props.selectProfile(selected);
        }}>
          {profiles.map((profile) => <option value={profile.id} key={profile.id}>{profile.name}</option>)}
        </select>
      </label>
      <div className="fields">
        <Numeric label="Work width (mm)" value={settings.workWidth} min={0.01} max={1_000_000} change={(workWidth) => updateSettings({ workWidth })} />
        <Numeric label="Work height (mm)" value={settings.workHeight} min={0.01} max={1_000_000} change={(workHeight) => updateSettings({ workHeight })} />
        <Numeric label="Feed (mm/min)" value={settings.feed} min={0.01} max={1_000_000} change={(feed) => updateSettings({ feed })} />
        <Numeric label="Travel (mm/min)" value={settings.travel} min={0.01} max={1_000_000} change={(travel) => updateSettings({ travel })} />
        <label className="field full-width">Origin
          <select value={settings.origin} onChange={(event) => updateSettings({ origin: event.target.value as Settings['origin'] })}>
            <option value="bottom-left">Bottom left</option><option value="top-left">Top left</option><option value="center">Centre</option>
          </select>
        </label>
        {profile.kind === 'cnc' && <>
          <Numeric label="Safe Z (mm)" value={settings.safeZ} min={0} max={1_000_000} change={(safeZ) => updateSettings({ safeZ })} />
          <Numeric label="Work Z (mm)" value={settings.workZ} min={-1_000_000} max={1_000_000} change={(workZ) => updateSettings({ workZ, maxDepth: workZ })} />
        </>}
        <label className="checkbox"><input type="checkbox" checked={settings.invertX} onChange={(event) => updateSettings({ invertX: event.target.checked })} />Invert X</label>
        <label className="checkbox"><input type="checkbox" checked={settings.invertY} onChange={(event) => updateSettings({ invertY: event.target.checked })} />Invert Y</label>
      </div>
      <details className="advanced">
        <summary>Machine commands</summary>
        <p className="hint">{profile.kind === 'cnc'
          ? 'Use commands verified for your controller. Header and footer are optional.'
          : 'Enter both tool-on and tool-off commands for your controller to enable export.'}</p>
        <div className="fields">
          <label className="field">Tool on<textarea spellCheck={false} rows={2} maxLength={16_384} value={profile.toolOn} onChange={(event) => updateProfile({ toolOn: event.target.value })} /></label>
          <label className="field">Tool off<textarea spellCheck={false} rows={2} maxLength={16_384} value={profile.toolOff} onChange={(event) => updateProfile({ toolOff: event.target.value })} /></label>
          <label className="field">Header<textarea spellCheck={false} rows={2} maxLength={16_384} value={profile.header} onChange={(event) => updateProfile({ header: event.target.value })} /></label>
          <label className="field">Footer<textarea spellCheck={false} rows={2} maxLength={16_384} value={profile.footer} onChange={(event) => updateProfile({ footer: event.target.value })} /></label>
        </div>
      </details>
    </Accordion>
  </aside>;
}
