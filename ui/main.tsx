import { App, type McpUiHostContext } from '@modelcontextprotocol/ext-apps';
import { Check, ChevronLeft, ChevronRight, Clipboard, Download, FileUp, Maximize2, Minimize2, Settings2, Type } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { readSource, startJob, textSource, type Job, type Settings, type Source } from '../engine';
import { MAX_TEXT_PAGE_MM, textSizeError, workspaceFileSchema, workspaceSettingsSchema, type WorkspaceSettings } from '../shared/workspace';
import { formatEstimatedDuration } from '../vendor/image-to-gcode/src/utils/duration';
import { ToolpathPreview } from './ToolpathPreview';
import { readAttachment } from './attachment';
import { hostTransport } from './hostTransport';
import { WorkspaceControls } from './WorkspaceControls';
import {
  applyParameters, initialLayout, initialPaper, initialProfile, initialSettings,
  machineDefaults, ownPaperPlacement, paperDimensions, resize,
} from './settings';
import './style.css';

const embedded = window.parent !== window && Boolean(document.querySelector('meta[name="image-to-gcode-host"][content="mcp"]'));
const supportedFiles = '.png,.jpg,.jpeg,.webp,.svg,.docx,.pdf,image/png,image/jpeg,image/webp,image/svg+xml,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const initialConfiguration = {
  settings: initialSettings,
  profile: initialProfile,
  paper: initialPaper,
  layout: initialLayout,
  mode: 'raster' as const,
};
type Configuration = Omit<typeof initialConfiguration, 'mode'> & { mode: 'raster' | 'contour' | 'grayscale' };
type SizeAxis = 'outputWidth' | 'outputHeight';
const placementSettings = ['placement', 'widthMm', 'heightMm', 'offsetXMm', 'offsetYMm'] as const;
const manualSettingKeys = {
  workWidth: 'workWidthMm', workHeight: 'workHeightMm', rotationDeg: 'rotationDeg',
  feed: 'feedMmMin', travel: 'travelMmMin', threshold: 'threshold', invert: 'invert',
  toolpathDetail: 'toolpathDetail', lineSpacing: 'lineSpacingMm', offsetX: 'offsetXMm', offsetY: 'offsetYMm',
} satisfies Partial<Record<keyof Settings, keyof WorkspaceSettings>>;
const manualPaperKeys = { size: 'paper', orientation: 'orientation', margin: 'marginMm', width: 'paperWidthMm', height: 'paperHeightMm' } as const;

function message(error: unknown) {
  if (error instanceof DOMException && error.name === 'SecurityError') {
    return 'This host blocked the local browser worker. Open imagetogcode.ca to convert the file.';
  }
  return error instanceof Error ? error.message : 'The conversion could not complete. Try again.';
}

function exportFilename(source: Source, page: number | undefined) {
  const stem = source.name.replace(/\.[^.]*$/, '').replace(/[^\w.-]+/g, '-').replace(/^\.+/, '').slice(0, 80) || 'drawing';
  return `${stem}${page === undefined ? '' : `-page-${page + 1}`}.gcode`;
}

function standaloneDownload(code: string, name: string) {
  const url = URL.createObjectURL(new Blob([code], { type: 'text/plain' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function Workspace() {
  const [configuration, setConfiguration] = useState<Configuration>(initialConfiguration);
  const [source, setSource] = useState<Source>();
  const [textOpen, setTextOpen] = useState(false);
  const [text, setText] = useState('');
  const [page, setPage] = useState(0);
  const [reading, setReading] = useState(false);
  const [jobState, setJobState] = useState<{ request: object; job?: Job; error?: string }>();
  const [progress, setProgress] = useState({ label: 'Preparing preview…', fraction: 0 });
  const [sourceError, setSourceError] = useState<string>();
  const [output, setOutput] = useState<{ job: Job; code: string }>();
  const [exportError, setExportError] = useState('');
  const [exportNotice, setExportNotice] = useState('');
  const [reviewJob, setReviewJob] = useState<Job>();
  const [exportingJob, setExportingJob] = useState<Job>();
  const [hostContext, setHostContext] = useState<McpUiHostContext>();
  const [hostApp, setHostApp] = useState<App>();
  const [hostError, setHostError] = useState('');
  const [theme, setTheme] = useState<'dark' | 'light'>(() => window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const fileInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLTextAreaElement>(null);
  const importController = useRef<AbortController>();
  const pendingSettings = useRef<WorkspaceSettings>();
  const lastSizeAxis = useRef<SizeAxis>();
  const { settings, profile, paper, layout, mode } = configuration;

  const textLayout = source?.kind === 'text' ? layout : initialLayout;
  const textMargin = source?.kind === 'text' ? paper.margin : 0;
  const dimensions = source?.kind === 'text' ? paperDimensions(paper) : undefined;
  const textWidth = dimensions?.width;
  const textHeight = dimensions?.height;
  const textPage = source?.kind === 'text' ? page : 0;
  const rasterMode = source?.kind === 'raster' ? mode : 'raster';
  const request = useMemo(() => ({ source, settings, profile, textLayout, textMargin, textWidth, textHeight, textPage, rasterMode }),
    [source, settings, profile, textLayout, textMargin, textWidth, textHeight, textPage, rasterMode]);
  const currentJob = jobState?.request === request ? jobState.job : undefined;
  const jobError = jobState?.request === request ? jobState.error : undefined;
  const pending = Boolean(source && !currentJob && !jobError);
  const readyCode = !reading && currentJob && reviewJob === currentJob && output?.job === currentJob ? output.code : undefined;
  const canDownload = !embedded || Boolean(hostApp?.getHostCapabilities()?.downloadFile);
  const canExpand = hostContext?.availableDisplayModes?.includes('fullscreen');
  const ratio = source && source.kind !== 'text' ? source.width / source.height : settings.outputWidth / settings.outputHeight;

  const current = useRef({ configuration, source, job: currentJob, jobError, page, pending, reading });
  current.current = { configuration, source, job: currentJob, jobError, page, pending, reading };

  const discardPending = useCallback((...keys: (keyof WorkspaceSettings)[]) => {
    if (pendingSettings.current) for (const key of keys) delete pendingSettings.current[key];
  }, []);

  const configure = useCallback((params: WorkspaceSettings) => {
    const active = current.current.source;
    if (importController.current) {
      pendingSettings.current = { ...pendingSettings.current, ...params };
      return;
    }
    const error = active?.kind === 'text' ? textSizeError(params) : undefined;
    if (error) {
      setSourceError(error);
      return error;
    }
    discardPending(...Object.keys(params) as (keyof WorkspaceSettings)[]);
    if (!active && params.placement) {
      // Refit against the actual source once its aspect ratio is known.
      pendingSettings.current = { placement: params.placement, offsetXMm: params.offsetXMm, offsetYMm: params.offsetYMm };
    }
    if (params.widthMm !== undefined || params.heightMm !== undefined) lastSizeAxis.current = params.widthMm !== undefined ? 'outputWidth' : 'outputHeight';
    setConfiguration((previous) => ({
      ...previous,
      ...applyParameters(
        previous.settings, previous.profile, previous.paper, params,
        active && active.kind !== 'text' ? active.width / active.height : previous.settings.outputWidth / previous.settings.outputHeight,
        active?.kind === 'text',
      ),
      mode: params.mode ?? previous.mode,
    }));
    setPage(0);
    setSourceError(undefined);
    setExportError('');
    setExportNotice('');
  }, [discardPending]);

  const selectSource = useCallback((next: Source, pending?: WorkspaceSettings) => {
    const error = next.kind === 'text' && pending && textSizeError(pending);
    if (error) throw new Error(error);
    pendingSettings.current = undefined;
    const active = current.current.source;
    const sizeAxis = lastSizeAxis.current;
    if (pending?.widthMm !== undefined || pending?.heightMm !== undefined) {
      lastSizeAxis.current = pending.widthMm !== undefined ? 'outputWidth' : 'outputHeight';
    }
    setConfiguration((previous) => {
      const aspect = next.width / next.height;
      let settings = previous.settings;
      if (next.kind === 'text' && active?.kind !== 'text') {
        const dimensions = paperDimensions(previous.paper);
        settings = { ...settings, outputWidth: dimensions.width, outputHeight: dimensions.height };
        if (!active && sizeAxis) {
          const requested = previous.settings[sizeAxis];
          settings = previous.settings.lockAspect
            ? resize(settings, sizeAxis, Math.min(MAX_TEXT_PAGE_MM, requested), dimensions.width / dimensions.height, true)
            : { ...settings, lockAspect: false, outputWidth: Math.min(MAX_TEXT_PAGE_MM, previous.settings.outputWidth), outputHeight: Math.min(MAX_TEXT_PAGE_MM, previous.settings.outputHeight) };
        }
      } else if (next.kind !== 'text' && settings.lockAspect) {
        const axis = sizeAxis ?? 'outputWidth';
        settings = resize(settings, axis, settings[axis], aspect);
      }
      const config = pending ? applyParameters(settings, previous.profile, previous.paper, pending, aspect, next.kind === 'text')
        : { settings, profile: previous.profile, paper: previous.paper };
      return { ...previous, ...config, mode: pending?.mode ?? previous.mode };
    });
    setSource(next);
    setPage(0);
    setSourceError(undefined);
    setExportError('');
    setExportNotice('');
    if (next.kind === 'text') {
      setText(next.text);
      setTextOpen(true);
    } else {
      setText('');
      setTextOpen(false);
    }
  }, []);

  const importSource = useCallback(async (load: (signal: AbortSignal) => File | Promise<File>, launchSettings?: WorkspaceSettings) => {
    importController.current?.abort();
    const controller = new AbortController();
    importController.current = controller;
    if (launchSettings) pendingSettings.current = launchSettings;
    setReading(true);
    setSourceError(undefined);
    try {
      const file = await load(controller.signal);
      const selected = await readSource(file, controller.signal);
      if (!controller.signal.aborted) selectSource(selected, pendingSettings.current);
    } catch (error) {
      if (!controller.signal.aborted) {
        const retained = current.current.source ? ' The current drawing is still loaded.' : '';
        setSourceError(`${message(error)}${retained}`);
      }
    } finally {
      if (importController.current === controller) {
        importController.current = undefined;
        setReading(false);
      }
    }
  }, [selectSource]);

  const activeJobSummary = useCallback(() => {
    const state = current.current;
    const config = state.configuration;
    const job = state.job;
    return {
      status: state.reading ? 'importing_source' : job ? 'preview_ready' : state.pending ? 'preparing_preview'
        : state.jobError ? 'preview_error' : 'no_current_preview',
      sourceType: state.source?.kind ?? null,
      widthMm: Math.round(config.settings.outputWidth * 1000) / 1000,
      heightMm: Math.round(config.settings.outputHeight * 1000) / 1000,
      rotationDeg: config.settings.rotationDeg,
      feedMmMin: config.settings.feed,
      travelMmMin: config.settings.travel,
      profile: config.profile.id,
      movementCount: job?.stats.movementCount ?? null,
      estimatedMinutes: job ? Math.round(job.stats.estimate.totalMinutes * 100) / 100 : null,
      preflight: job?.preflight.status ?? null,
      blockingCount: job?.preflight.blockingCount ?? null,
      warningCount: job?.preflight.warningCount ?? null,
      page: job?.textPage ? state.page + 1 : null,
      pageCount: job?.textPage?.pageCount ?? null,
    };
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const matchTheme = () => setTheme(media.matches ? 'dark' : 'light');
    media.addEventListener('change', matchTheme);
    return () => media.removeEventListener('change', matchTheme);
  }, []);

  useEffect(() => {
    if (!embedded) return;
    const app = new App({ name: 'Image to G-code', version: '0.1.0' }, { availableDisplayModes: ['inline', 'fullscreen'] });
    let running = true;
    function updateContext(context: McpUiHostContext) {
      setHostContext((previous) => ({ ...previous, ...context }));
      if (context.theme) setTheme(context.theme);
    }
    app.onhostcontextchanged = updateContext;
    app.ontoolresult = (result) => {
      const workspace = result.structuredContent;
      if (!workspace) return;
      const status = workspace.status;
      if (status !== 'workspace_requested' && status !== 'attachment_requested') return;
      const parsed = workspaceSettingsSchema.safeParse(workspace.settings ?? {});
      if (!parsed.success) return;
      if (status === 'attachment_requested') {
        const attachment = workspaceFileSchema.safeParse(result._meta?.file);
        void importSource(async (signal) => {
          if (!attachment.success) throw new Error('ChatGPT did not provide a valid attachment. Choose the file in the workspace.');
          try {
            return await readAttachment(attachment.data, signal);
          } catch (error) {
            signal.throwIfAborted();
            if (error instanceof RangeError) throw error;
            throw new Error('This attachment could not be loaded from ChatGPT. Choose the file in the workspace.', { cause: error });
          }
        }, parsed.data);
        return;
      }
      const importedText = result._meta?.text;
      if (typeof importedText === 'string') {
        const error = textSizeError(parsed.data);
        if (error || !importedText.trim() || importedText.length > 500_000) {
          setSourceError(error ?? 'Enter text to plot in the workspace.');
          return;
        }
        importController.current?.abort();
        importController.current = undefined;
        setReading(false);
        selectSource(textSource(importedText), parsed.data);
      } else configure(parsed.data);
    };
    app.registerTool('configure_active_conversion', {
      title: 'Configure the active drawing',
      description: 'Update the dimensions, drawing feed, travel speed, or other settings of this workspace. Omit settings the user did not ask to change. Returns an update request while the preview recalculates.',
      inputSchema: workspaceSettingsSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, (params) => {
      const error = configure(params);
      if (error) return { isError: true, content: [{ type: 'text', text: error }] };
      return { content: [{ type: 'text', text: 'Settings sent to the workspace. The preview updates if a source is loaded.' }], structuredContent: { status: 'settings_requested' } };
    });
    app.registerTool('get_active_job_summary', {
      title: 'Read the active toolpath summary',
      description: 'Read current dimensions, drawing and travel speeds, movement count, approximate runtime, and export preflight status.',
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, () => ({ content: [], structuredContent: activeJobSummary() }));
    void app.connect(hostTransport(window.parent)).then(() => {
      if (!running) return;
      setHostApp(app);
      const context = app.getHostContext();
      if (context) updateContext(context);
    }).catch(() => {
      if (running) setHostError('The host did not connect. Use the controls in this workspace.');
    });
    return () => {
      running = false;
      void app.close().catch(() => undefined);
    };
  }, [activeJobSummary, configure, importSource, selectSource]);

  useEffect(() => {
    if (!hostApp?.getHostCapabilities()?.updateModelContext) return;
    const timer = window.setTimeout(() => {
      void hostApp.updateModelContext({
        structuredContent: activeJobSummary(),
      }, { timeout: 2_000 }).catch(() => undefined);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [activeJobSummary, configuration, currentJob, hostApp, jobError, page, pending, reading, source]);

  useEffect(() => {
    setJobState(undefined);
    setReviewJob(undefined);
    setOutput(undefined);
    setExportError('');
    setExportNotice('');
    const { source, settings, profile, textLayout, textMargin, textWidth, textHeight, textPage, rasterMode } = request;
    if (!source) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setProgress({ label: 'Preparing preview…', fraction: 0 });
      const layout = {
        ...textLayout,
        pageWidthMm: textWidth ?? textLayout.pageWidthMm,
        pageHeightMm: textHeight ?? textLayout.pageHeightMm,
        marginLeftMm: textMargin,
        marginRightMm: textMargin,
        marginTopMm: textMargin,
        marginBottomMm: textMargin,
      };
      void startJob(source, settings, profile, layout, textPage, controller.signal, (label, fraction) => {
        if (!controller.signal.aborted) setProgress({ label, fraction });
      }, rasterMode).then((job) => {
        if (!controller.signal.aborted) setJobState({ request, job });
      }).catch((error: unknown) => {
        if (!controller.signal.aborted) setJobState({ request, error: message(error) });
      });
    }, 170);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [request]);

  useEffect(() => () => importController.current?.abort(), []);

  function plotText() {
    if (!text.trim()) return;
    const edited = textSource(text);
    selectSource(source?.kind === 'text' ? { ...source, text } : edited);
  }

  async function changeDisplayMode() {
    if (!hostApp) return;
    setHostError('');
    try {
      const result = await hostApp.requestDisplayMode({ mode: hostContext?.displayMode === 'fullscreen' ? 'inline' : 'fullscreen' });
      setHostContext((previous) => ({ ...previous, displayMode: result.mode }));
    } catch {
      setHostError('This host did not change the display mode.');
    }
  }

  async function inspect() {
    if (importController.current || !currentJob || reviewJob !== currentJob) return;
    const job = currentJob;
    setExportError('');
    setExportNotice('');
    setExportingJob(job);
    try {
      const code = await job.serialize(true);
      if (current.current.job === job) setOutput({ job, code });
    } catch (error) {
      if (current.current.job === job) setExportError(message(error));
    } finally {
      setExportingJob((previous) => previous === job ? undefined : previous);
    }
  }

  async function download() {
    if (importController.current || !source || !readyCode) return;
    const name = exportFilename(source, currentJob?.textPage ? page : undefined);
    setExportError('');
    setExportNotice('');
    try {
      if (!embedded) standaloneDownload(readyCode, name);
      else if (hostApp?.getHostCapabilities()?.downloadFile) {
        const result = await hostApp.downloadFile({
          contents: [{ type: 'resource', resource: { uri: `file:///${encodeURIComponent(name)}`, mimeType: 'text/plain', text: readyCode } }],
        });
        if (result.isError) setExportError('The host did not download the file. Copy the G-code from the text field instead.');
      }
    } catch {
      setExportError('The download did not complete. Copy the G-code from the text field instead.');
    }
  }

  async function copy() {
    if (importController.current || !readyCode) return;
    setExportError('');
    setExportNotice('');
    try {
      await navigator.clipboard.writeText(readyCode);
      setExportNotice('G-code copied.');
    } catch {
      codeInput.current?.focus();
      codeInput.current?.select();
      setExportNotice('The code is selected. Copy it using your browser or device.');
    }
  }

  const attention = currentJob?.preflight.checks.filter((check) => check.severity !== 'pass') ?? [];
  const pageInfo = currentJob?.textPage;
  const sourceType = source?.kind === 'raster' ? 'Raster image' : source?.kind === 'vector' ? 'Native SVG' : 'Text';

  return <main className="workspace" data-embedded={embedded} data-theme={hostContext?.theme ?? theme} data-mode={hostContext?.displayMode ?? 'inline'}>
    <header className="masthead">
      <div className="brand" aria-label="Image to G-code"><Settings2 size={19} aria-hidden="true" /> <span aria-hidden="true">image<span className="brand-accent">→</span>gcode</span></div>
      {canExpand && <button type="button" className="icon-only" title={hostContext?.displayMode === 'fullscreen' ? 'Collapse workspace' : 'Expand workspace'}
        aria-label={hostContext?.displayMode === 'fullscreen' ? 'Collapse workspace' : 'Expand workspace'} onClick={() => void changeDisplayMode()}>
        {hostContext?.displayMode === 'fullscreen' ? <Minimize2 /> : <Maximize2 />}
      </button>}
    </header>
    <div className="source-bar">
      <div className="actions">
        <input ref={fileInput} className="file-input" aria-label="Source file" type="file" accept={supportedFiles}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void importSource(() => file);
          }} />
        <button type="button" className={source ? undefined : 'primary'} onClick={() => fileInput.current?.click()}>
          <FileUp />{source ? 'Replace file' : 'Choose file'}
        </button>
        <button type="button" aria-expanded={textOpen} aria-controls="text-editor" onClick={() => setTextOpen(!textOpen)}><Type />{source?.kind === 'text' ? 'Edit text' : 'Enter text'}</button>
      </div>
      <div className="source-label" aria-live="polite">
        {reading ? 'Reading source…' : source ? <>
          <strong>{source.name}</strong>
          <small>{sourceType}{source.kind === 'raster' ? ` · ${source.width} × ${source.height} px` : source.kind === 'text'
            ? ` · ${source.text.length.toLocaleString()} characters`
            : ` · ${Number(source.width.toFixed(1))} × ${Number(source.height.toFixed(1))} source units`}</small>
        </> : 'PNG, JPEG, WebP, SVG, DOCX, text-based PDF'}
      </div>
    </div>
    {textOpen && <div className="text-editor" id="text-editor">
      <label className="field">Text to plot
        <textarea rows={4} maxLength={500_000} value={text} onChange={(event) => setText(event.target.value)} />
      </label>
      <button type="button" disabled={reading || !text.trim()} onClick={plotText}>Plot text</button>
    </div>}
    {sourceError && <p className="alert" role="alert">{sourceError}</p>}
    {hostError && <p className="alert" role="status">{hostError}</p>}
    <div className="workbench">
      <div className="output-column">
        <ToolpathPreview moves={currentJob?.moves} timing={currentJob?.timing} settings={settings} paper={paper} hasSource={Boolean(source)} pending={pending || reading} theme={hostContext?.theme ?? theme} />
        <div className="job-status" role="status">
          {reading ? <span>{source ? 'Importing replacement. Export paused.' : 'Importing source…'}</span>
            : pending ? <><progress max={1} value={progress.fraction || undefined} aria-label="Conversion progress" /><span>{progress.label}</span></>
            : currentJob ? <><strong>Preview ready</strong><span>{currentJob.stats.movementCount.toLocaleString()} movements</span>
              <span title="Estimated runtime is approximate">{formatEstimatedDuration(currentJob.stats.estimate.totalMinutes)}</span></>
              : <span>{jobError ? 'Preview unavailable' : 'Waiting for a source'}</span>}
        </div>
        {jobError && <p className="alert" role="alert">{jobError}</p>}
        {pageInfo && <div className="page-control">
          <span>Page {page + 1} of {pageInfo.pageCount}</span>
          <div className="actions">
            <button type="button" className="icon-only" aria-label="Previous page" disabled={page < 1} onClick={() => setPage(page - 1)}><ChevronLeft /></button>
            <button type="button" className="icon-only" aria-label="Next page" disabled={page + 1 >= pageInfo.pageCount} onClick={() => setPage(page + 1)}><ChevronRight /></button>
          </div>
        </div>}
        {currentJob && <section className="preflight" aria-labelledby="preflight-title">
          <div className="preflight-head">
            <h2 id="preflight-title">Export preflight</h2>
            <span className={currentJob.preflight.status}>
              {currentJob.preflight.status === 'passed' ? <><Check /> Passed</> : currentJob.preflight.status === 'warnings'
                ? `${currentJob.preflight.warningCount} warning${currentJob.preflight.warningCount === 1 ? '' : 's'}`
                : `${currentJob.preflight.blockingCount} blocking`}
            </span>
          </div>
          <p className="hint">{profile.name} · {settings.workWidth} × {settings.workHeight} mm work area</p>
          {attention.length > 0 && <ul className="checks">
            {attention.map((check) => <li key={check.id} className={check.severity}><strong>{check.title}</strong>{check.message && <span>{check.message}</span>}</li>)}
          </ul>}
          {currentJob.preflight.status !== 'blocked' && <>
            <label className="checkbox review"><input type="checkbox" checked={reviewJob === currentJob} disabled={reading || exportingJob === currentJob} onChange={(event) => {
              setReviewJob(event.target.checked ? currentJob : undefined);
              if (!event.target.checked) setOutput(undefined);
            }} />I reviewed the preflight and will inspect the G-code before running it.</label>
            <button type="button" disabled={reading || reviewJob !== currentJob || exportingJob === currentJob} onClick={() => void inspect()}>
              {exportingJob === currentJob ? 'Preparing G-code…' : 'Inspect G-code'}
            </button>
          </>}
          {readyCode && <>
            <label className="field code-field">Generated G-code
              <textarea ref={codeInput} value={readyCode} readOnly spellCheck={false} rows={7} />
            </label>
            <div className="actions">
              <button type="button" onClick={() => void copy()}><Clipboard />Copy G-code</button>
              {canDownload && <button type="button" className="primary" onClick={() => void download()}><Download />Download G-code</button>}
            </div>
            {!canDownload && <p className="hint">This host does not offer downloads. Copy the code to a local .gcode file.</p>}
          </>}
          {exportError && <p role="alert" className="alert">{exportError}</p>}
          {exportNotice && <p role="status" className="hint">{exportNotice}</p>}
        </section>}
      </div>
      <WorkspaceControls
        settings={settings} profile={profile} paper={paper} layout={layout} mode={mode} source={source}
        updateSettings={(patch) => {
          for (const key of Object.keys(manualSettingKeys) as (keyof typeof manualSettingKeys)[]) {
            if (key in patch) discardPending(manualSettingKeys[key]);
          }
          if (patch.lockAspect !== undefined) discardPending('widthMm', 'heightMm');
          if (patch.offsetX !== undefined || patch.offsetY !== undefined || patch.rotationDeg !== undefined) discardPending('placement');
          setConfiguration((config) => ({ ...config, settings: { ...config.settings, ...patch } }));
        }}
        selectProfile={(profile) => {
          discardPending('profile', 'feedMmMin', 'travelMmMin');
          setConfiguration((config) => ({ ...config, profile, settings: machineDefaults(config.settings, profile) }));
        }}
        updateProfile={(patch) => {
          discardPending('profile');
          setConfiguration((config) => ({ ...config, profile: { ...config.profile, ...patch } }));
        }}
        updatePaper={(patch) => {
          discardPending(...(Object.keys(patch) as (keyof typeof manualPaperKeys)[]).map((key) => manualPaperKeys[key]));
          setConfiguration((config) => {
            const nextPaper = { ...config.paper, ...patch };
            const dimensions = paperDimensions(nextPaper);
            const settings = source?.kind === 'text' && patch.margin === undefined
              ? { ...config.settings, outputWidth: dimensions.width, outputHeight: dimensions.height }
              : config.settings;
            return { ...config, paper: nextPaper, settings };
          });
          setPage(0);
        }}
        updateLayout={(patch) => {
          setConfiguration((config) => ({ ...config, layout: { ...config.layout, ...patch } }));
          setPage(0);
        }}
        setMode={(mode) => {
          discardPending('mode');
          setConfiguration((config) => ({ ...config, mode }));
        }}
        resize={(axis, value) => {
          discardPending(...placementSettings);
          lastSizeAxis.current = axis;
          setConfiguration((config) => ({ ...config, settings: resize(config.settings, axis, value, ratio, source?.kind === 'text') }));
          setPage(0);
        }}
        place={(placement) => {
          discardPending(...placementSettings);
          setConfiguration((config) => ({ ...config, settings: ownPaperPlacement(config.settings, config.paper, placement, source?.kind === 'text') }));
          setPage(0);
        }}
        resetPlacement={() => {
          discardPending(...placementSettings, 'rotationDeg');
          lastSizeAxis.current = undefined;
          setConfiguration((config) => ({
            ...config,
            settings: {
              ...config.settings,
              ...(source?.kind === 'text'
                ? { outputWidth: paperDimensions(config.paper).width, outputHeight: paperDimensions(config.paper).height }
                : resize(config.settings, 'outputWidth', initialSettings.outputWidth, ratio)),
              offsetX: 0, offsetY: 0, rotationDeg: 0,
            },
          }));
          setPage(0);
        }}
      />
    </div>
  </main>;
}

createRoot(document.getElementById('root')!).render(<Workspace />);
