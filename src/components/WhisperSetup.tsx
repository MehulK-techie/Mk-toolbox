import { useEffect, useState } from 'react';
import { AlertTriangle, Check, Cpu, Download, FolderOpen, HardDrive, Settings2, Trash2, Wand2, X, Zap } from 'lucide-react';
import { Badge, Button, CopyButton, IconButton, Progress, Segmented, Switch, useToast } from './ui';
import { useCapabilities } from '../lib/capabilities';
import { confirmAction } from '../lib/confirm';
import { errMsg, formatBytes } from '../lib/format';
import { useNav } from '../lib/nav';
import { revealPath } from '../lib/tauri';
import { cancelModelDownload, deleteModel, deviceLabel, downloadModel, modelFor, refreshWhisper, selectModel, setEnginePrefs, useWhisper, type EnginePref, type ModelInfo } from '../lib/whisper';
import { INSTALL_WHISPER, installOs } from '../modules/reel/whisper';

/** Load the engine status once per mount (cheap: no model is loaded). */
function useWhisperStatus() {
  const w = useWhisper();
  useEffect(() => {
    void refreshWhisper();
  }, []);
  return w;
}

/**
 * Compact engine card for the Transcript Maker and Reel Visualizer: which
 * engine / model / device will run, and what the first run downloads.
 */
export function WhisperSetup({ busy = false, busyLabel, quality = 'fast', onTranscribe }: { busy?: boolean; busyLabel?: string; quality?: 'fast' | 'accurate'; onTranscribe?: () => void }) {
  const { status: st, prefs, downloads } = useWhisperStatus();
  const nav = useNav();
  if (!st) return null;
  const model = modelFor(st, quality);
  const dl = model && downloads[model.id];
  const cliMode = prefs.engine === 'cli' || !st.builtin;
  const blocked = cliMode && !st.cli;
  return (
    <div data-testid="whisper-setup" className="flex flex-col gap-2 rounded-lg border border-line bg-raised p-3">
      <div className="flex items-center gap-2 text-body">
        <Wand2 className="size-4 text-accent" />
        <span className="min-w-0 flex-1 truncate font-medium">{cliMode ? (st.cli?.engine ?? 'External Whisper') : `Built-in Whisper · ${model?.label ?? 'Base'}`}</span>
        <Badge tone={blocked ? 'warn' : 'ok'} className="normal-case">
          {blocked ? 'Not set up' : deviceLabel(st, cliMode ? { ...prefs, engine: 'cli' } : prefs)}
        </Badge>
        <IconButton label="Transcription settings" onClick={() => nav.go('settings', undefined, { section: 'transcription' })}>
          <Settings2 className="size-3.5" />
        </IconButton>
      </div>
      {dl ? (
        <>
          <span className="text-small text-muted">
            Downloading {model?.label} model… {formatBytes(dl.downloaded)}
            {dl.total ? ` / ${formatBytes(dl.total)}` : ''}
          </span>
          <Progress value={dl.percent ?? 0} indeterminate={dl.percent == null} />
        </>
      ) : (
        !cliMode &&
        model &&
        !model.installed && (
          <span className="text-small text-subtle">
            The first transcript downloads the {model.label} model ({formatBytes(model.sizeBytes, 0)}) once. After that everything runs offline.
          </span>
        )
      )}
      {!st.builtin && <span className="text-small text-warn">{st.builtinError}. Using an external Whisper instead.</span>}
      {blocked && <span className="text-small text-warn">No external Whisper found. Switch back to Built-in in Settings, or install one.</span>}
      {!st.ffmpeg && (
        <span className="flex items-center gap-1.5 text-small text-warn">
          <AlertTriangle className="size-3.5" /> ffmpeg is needed to read audio from videos
        </span>
      )}
      {onTranscribe && (
        <Button variant="primary" icon={<Wand2 className="size-4" />} loading={busy} disabled={busy || blocked} onClick={onTranscribe}>
          {busy ? (busyLabel ?? 'Transcribing on this device…') : 'Generate transcript'}
        </Button>
      )}
    </div>
  );
}

// ------------------------------------------------------------ Settings

/** Settings → Transcription: engine, GPU, presets and the model manager. */
export function TranscriptionSettings() {
  const toast = useToast();
  const caps = useCapabilities();
  const { status: st, prefs, downloads, loading } = useWhisperStatus();
  if (!st) return <span className="text-small text-subtle">{loading ? 'Checking the Whisper engine…' : 'Transcription is available in the desktop app.'}</span>;
  const os = installOs(caps?.platform);

  const run = (p: Promise<unknown>, ok?: string) =>
    void p.then(
      () => ok && toast.ok(ok),
      (e) => {
        const m = errMsg(e);
        if (m !== 'Cancelled') toast.error(m);
      },
    );

  return (
    <>
      <div className="flex flex-col gap-1.5">
        <span className="label">Engine</span>
        <Segmented<EnginePref>
          value={prefs.engine}
          onChange={(engine) => setEnginePrefs({ engine })}
          options={[
            { value: 'builtin', label: 'Built-in (recommended)' },
            { value: 'cli', label: 'External CLI' },
          ]}
        />
        <span className="text-small text-subtle">
          {prefs.engine === 'builtin'
            ? `whisper.cpp ${st.whisperCpp} runs inside MK Toolbox. Nothing to install.`
            : st.cli
              ? `Using ${st.cli.engine} at ${st.cli.binary}`
              : 'No whisper-cli, whisper-ctranslate2 or whisper found on this computer.'}
        </span>
        {prefs.engine === 'cli' && !st.cli && (
          <div className="flex items-center gap-2">
            <code className="selectable min-w-0 flex-1 truncate rounded-md bg-canvas px-2 py-1.5 font-mono text-caption">{INSTALL_WHISPER[os]}</code>
            <CopyButton text={INSTALL_WHISPER[os]} />
          </div>
        )}
        {!st.builtin && <span className="text-small text-warn">{st.builtinError}. The external engine is used instead.</span>}
      </div>

      {prefs.engine === 'builtin' && (
        <Switch
          checked={prefs.gpu && !!st.gpuBackend}
          disabled={!st.gpuBackend}
          onChange={(gpu) => setEnginePrefs({ gpu })}
          label="Use the GPU when available"
          hint={
            st.gpuBackend
              ? `${st.gpuDevice ?? `${st.gpuBackend} GPU`}. Falls back to the CPU automatically if the GPU can't start.`
              : 'This build runs Whisper on the CPU (all cores).'
          }
        />
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <span className="label">Fast preset</span>
          <div className="flex h-8 items-center gap-2 rounded-lg border border-line px-2.5 text-body">
            <Zap className="size-3.5 text-accent" /> {st.models.find((m) => m.id === st.selection.fast)?.label ?? 'Base'}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="label">Accurate preset</span>
          <Segmented<string>
            full
            value={st.selection.accurate}
            onChange={(m) => run(selectModel('accurate', m))}
            options={st.models.filter((m) => m.id !== st.selection.fast).map((m) => ({ value: m.id, label: m.label }))}
          />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <span className="label">Models</span>
        {st.models.map((m) => (
          <ModelRow key={m.id} m={m} inUse={m.id === st.selection.fast || m.id === st.selection.accurate} dl={downloads[m.id]} onDownload={() => run(downloadModel(m.id), `${m.label} model ready`)} onCancel={() => cancelModelDownload(m.id)} onDelete={() => void confirmAction({ title: `Delete the ${m.label} model?`, body: `This frees ${formatBytes(m.sizeBytes)}. It can be downloaded again later.`, items: [`${st.modelsDir}/${m.file}`], confirm: 'Delete model', danger: true }).then((ok) => ok && run(deleteModel(m.id), `${m.label} model deleted`))} />
        ))}
        <span className="flex items-center gap-1.5 text-small text-subtle">
          {st.vadInstalled ? <Check className="size-3.5 text-ok" /> : <Cpu className="size-3.5" />}
          Silence filter (Silero VAD, under 1 MB) {st.vadInstalled ? 'installed' : 'downloads with the first model'}
        </span>
        <button type="button" className="flex min-w-0 items-center gap-1 self-start truncate font-mono text-caption text-subtle hover:text-fg" title={st.modelsDir} onClick={() => void revealPath(st.modelsDir).catch(() => {})}>
          <FolderOpen className="size-3 shrink-0" /> {st.modelsDir}
        </button>
      </div>
    </>
  );
}

function ModelRow({ m, inUse, dl, onDownload, onCancel, onDelete }: { m: ModelInfo; inUse: boolean; dl?: { downloaded: number; total: number | null; percent: number | null }; onDownload: () => void; onCancel: () => void; onDelete: () => void }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <div data-testid={`model-${m.id}`} className="flex flex-col gap-2 rounded-lg border border-line p-2.5">
      <div className="flex items-center gap-2.5">
        <HardDrive className="size-4 shrink-0 text-muted" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-body font-medium">
            {m.label}
            <span className="font-normal text-subtle">{formatBytes(m.sizeBytes, 0)}</span>
            {m.installed && <Badge tone="ok">Installed</Badge>}
            {inUse && <Badge tone="accent">In use</Badge>}
          </div>
          <div className="truncate text-small text-subtle">{m.note}</div>
        </div>
        {dl ? (
          <IconButton label="Cancel download" onClick={onCancel}>
            <X className="size-3.5" />
          </IconButton>
        ) : m.installed ? (
          confirm ? (
            <>
              <Button size="sm" variant="danger" onClick={onDelete}>
                Delete
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>
                Keep
              </Button>
            </>
          ) : (
            <IconButton label="Delete model" onClick={() => setConfirm(true)}>
              <Trash2 className="size-3.5" />
            </IconButton>
          )
        ) : (
          <Button size="sm" icon={<Download className="size-3.5" />} onClick={onDownload}>
            Download
          </Button>
        )}
      </div>
      {dl && (
        <div className="flex flex-col gap-1">
          <Progress value={dl.percent ?? 0} indeterminate={dl.percent == null} />
          <span className="font-mono text-caption text-subtle">
            {dl.percent != null ? `${dl.percent.toFixed(0)}% · ` : ''}
            {formatBytes(dl.downloaded)}
            {dl.total ? ` / ${formatBytes(dl.total)}` : ''}
          </span>
        </div>
      )}
    </div>
  );
}
