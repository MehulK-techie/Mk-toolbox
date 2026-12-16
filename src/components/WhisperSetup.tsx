import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Download, FolderOpen, RefreshCw, Wand2 } from 'lucide-react';
import { Button, CopyButton, IconButton, Progress, useToast } from './ui';
import { useCapabilities } from '../lib/capabilities';
import { formatBytes } from '../lib/format';
import { invoke, onEvent } from '../lib/tauri';
import { INSTALL_WHISPER, installOs } from '../modules/reel/whisper';

export interface WhisperStatus {
  engine: string | null;
  binary: string | null;
  needsModel: boolean;
  models: string[];
  availableModels: [string, number][];
  modelsDir: string;
  ffmpeg: boolean;
}


/** Engine detection, install hint and one-click model download for local Whisper. */
export function WhisperSetup({ busy = false, onTranscribe, onStatus }: { busy?: boolean; onTranscribe?: () => void; onStatus?: (s: WhisperStatus | null) => void }) {
  const toast = useToast();
  const caps = useCapabilities();
  const [st, setSt] = useState<WhisperStatus | null>(null);
  const [dl, setDl] = useState<{ model: string; done: number; total: number | null } | null>(null);

  const refresh = useCallback(() => {
    void invoke<WhisperStatus>('whisper_status')
      .then(setSt)
      .catch(() => setSt(null));
  }, []);
  useEffect(refresh, [refresh]);
  useEffect(() => onStatus?.(st), [st, onStatus]);

  useEffect(() => {
    const un = onEvent<{ id: string; downloaded: number; total: number | null; done: boolean; error: string | null }>('whisper-model-progress', (e) => {
      if (!e.id.startsWith('whisper-')) return;
      if (e.done) {
        setDl(null);
        if (e.error) toast.error(`Model download failed: ${e.error}`);
        else {
          toast.ok('Whisper model ready');
          refresh();
        }
      } else setDl((d) => (d ? { ...d, done: e.downloaded, total: e.total } : d));
    });
    return () => void un.then((f) => f());
  }, [refresh, toast]);

  const download = (model: string) => {
    setDl({ model, done: 0, total: null });
    void invoke('whisper_download_model', { id: `whisper-${Date.now().toString(36)}`, model }).catch(() => {});
  };

  if (!st) return null;
  const os = installOs(caps?.platform);
  const ready = !!st.engine && !st.needsModel;
  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-line bg-panel-2 p-3">
      <div className="flex items-center gap-2 text-[12.5px]">
        <Wand2 className="size-4 text-accent" />
        <span className="flex-1 font-medium">Offline transcript (Whisper)</span>
        <IconButton label="Re-detect" onClick={refresh}>
          <RefreshCw className="size-3.5" />
        </IconButton>
      </div>
      {st.engine ? (
        <span className="text-[11.5px] text-subtle">
          Found <span className="font-mono text-fg">{st.engine}</span>
          {st.models.length > 0 && <> · models: {st.models.join(', ')}</>}
        </span>
      ) : (
        <div className="flex flex-col gap-1.5">
          <span className="text-[11.5px] text-subtle">Install one local engine (one time), then press re-detect:</span>
          <div className="flex items-center gap-2">
            <code className="selectable min-w-0 flex-1 truncate rounded-md bg-bg px-2 py-1.5 font-mono text-[11px]">{INSTALL_WHISPER[os]}</code>
            <CopyButton text={INSTALL_WHISPER[os]} />
          </div>
        </div>
      )}
      {st.engine === 'whisper.cpp' && (
        <div className="flex flex-col gap-1.5">
          {dl ? (
            <>
              <span className="text-[11.5px] text-muted">
                Downloading {dl.model}… {formatBytes(dl.done)}
                {dl.total ? ` / ${formatBytes(dl.total)}` : ''}
              </span>
              <Progress value={dl.total ? (dl.done / dl.total) * 100 : 0} indeterminate={!dl.total} />
            </>
          ) : (
            st.needsModel && (
              <div className="flex flex-wrap gap-1.5">
                {st.availableModels
                  .filter(([m]) => m === 'base.en' || m === 'base' || m === 'small')
                  .map(([m, mb]) => (
                    <Button key={m} size="sm" icon={<Download className="size-3.5" />} onClick={() => download(m)}>
                      {m} · {mb} MB
                    </Button>
                  ))}
              </div>
            )
          )}
          {st.needsModel && !dl && <span className="text-[11px] text-subtle">One-click model setup: base.en is the best speed/accuracy trade-off for English; base handles Hindi and other languages.</span>}
        </div>
      )}
      {!st.ffmpeg && st.engine === 'whisper.cpp' && (
        <span className="flex items-center gap-1.5 text-[11.5px] text-warn">
          <AlertTriangle className="size-3.5" /> ffmpeg is needed to prepare audio for whisper.cpp
        </span>
      )}
      {onTranscribe && (
        <Button variant="primary" icon={<Wand2 className="size-4" />} loading={busy} disabled={!ready || busy} onClick={onTranscribe}>
          {busy ? 'Transcribing on this device…' : 'Generate transcript'}
        </Button>
      )}
      {st.modelsDir && st.engine === 'whisper.cpp' && (
        <span className="flex items-center gap-1 truncate font-mono text-[10.5px] text-subtle" title={st.modelsDir}>
          <FolderOpen className="size-3 shrink-0" /> {st.modelsDir}
        </span>
      )}
    </div>
  );
}
