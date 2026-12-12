import { useEffect, useRef, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { save as saveDialog } from '@tauri-apps/plugin-dialog';
import { AlertTriangle, Ban, CheckCircle2, Clapperboard, FileVideo, FolderOpen, Minimize2, Music, Scissors } from 'lucide-react';
import { Badge, Button, CopyButton, Field, Progress, Segmented, Slider, StatRow, Switch, useToast } from '../../components/ui';
import { useIntent } from '../../lib/nav';
import { INSTALL, useSystem } from '../../lib/system';
import { api, baseName, dirName, fileToTempPath, getOutputDir, invoke, isTauri, isTempCopy, onEvent, pickFiles, revealPath, stripExt } from '../../lib/tauri';
import { join } from '@tauri-apps/api/path';
import { useInbox } from '../../lib/inbox';
import { errMsg, formatBytes, formatDuration, parseTimestamp, savings, toTimestamp, uid } from '../../lib/format';

interface Probe {
  duration: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
  size: number;
  summary: string[];
}
interface FfEvent {
  id: string;
  status: 'running' | 'done' | 'error' | 'cancelled';
  percent: number | null;
  speed: string | null;
  output: string | null;
  size: number | null;
  message: string | null;
}

const MEDIA_FILTERS = [
  { name: 'Video & audio', extensions: ['mp4', 'mkv', 'mov', 'webm', 'avi', 'm4v', 'flv', 'wmv', 'ts', 'mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus'] },
];

export default function Trimmer() {
  const toast = useToast();
  const { has, report } = useSystem();
  const intent = useIntent('image');
  const [path, setPath] = useState<string | null>(null);
  const [probe, setProbe] = useState<Probe | null>(null);
  const [mode, setMode] = useState<'trim' | 'compress'>('trim');
  const [start, setStart] = useState('00:00:00');
  const [end, setEnd] = useState('00:00:00');
  const [reencode, setReencode] = useState(false);
  const [crf, setCrf] = useState(24);
  const [preset, setPreset] = useState<'veryfast' | 'medium' | 'slow'>('medium');
  const [maxH, setMaxH] = useState<'0' | '1080' | '720' | '480'>('0');
  const [job, setJob] = useState<(FfEvent & { input: string }) | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const m = intent?.data.mode;
    if (m === 'trim' || m === 'compress') setMode(m);
  }, [intent?.seq, intent?.data.mode]);

  useEffect(() => {
    const un = onEvent<FfEvent>('ffmpeg-progress', (e) => setJob((j) => (j && j.id === e.id ? { ...j, ...e } : j)));
    return () => void un.then((f) => f());
  }, []);

  const [importing, setImporting] = useState(false);
  const fromFile = async (f: File) => {
    setImporting(true);
    try {
      await load(await fileToTempPath(f));
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setImporting(false);
    }
  };
  useInbox('image:trim', (files) => void fromFile(files[0]));

  const open = async () => {
    const [p] = await pickFiles({ filters: MEDIA_FILTERS, title: 'Choose a video or audio file' });
    if (p) await load(p);
  };

  const load = async (p: string) => {
    try {
      const pr = await invoke<Probe>('probe_media', { path: p });
      setPath(p);
      setProbe(pr);
      setStart('00:00:00');
      setEnd(toTimestamp(pr.duration ?? 0, true));
      setJob(null);
      if (!pr.hasVideo) setMode('trim');
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const s = parseTimestamp(start);
  const e = parseTimestamp(end);
  const dur = probe?.duration ?? 0;
  const rangeError = mode === 'trim' && (s == null || e == null ? 'Use HH:MM:SS' : e <= s ? 'End must be after start' : dur && e > dur + 0.5 ? `File is only ${formatDuration(dur)} long` : null);

  const run = async () => {
    if (!path || !probe) return;
    const ext = mode === 'compress' ? 'mp4' : (path.split('.').pop() ?? 'mp4');
    const suffix = mode === 'compress' ? `-crf${crf}` : `-trim`;
    // Dropped files live in a temp copy: suggest the Downloads folder instead.
    const defaultOut = isTempCopy(path)
      ? await join(await getOutputDir(), `${stripExt(baseName(path).replace(/^[0-9a-z]+-/, ''))}${suffix}.${ext}`)
      : `${stripExt(path)}${suffix}.${ext}`;
    const out = await saveDialog({ defaultPath: defaultOut, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!out) return;
    const id = uid('ff');
    setJob({ id, status: 'running', percent: 0, speed: null, output: null, size: null, message: null, input: path });
    try {
      await invoke('start_ffmpeg_job', {
        req: {
          id,
          input: path,
          output: out,
          mode,
          start: mode === 'trim' ? start : null,
          end: mode === 'trim' ? end : null,
          reencode,
          crf,
          preset,
          maxHeight: mode === 'compress' && maxH !== '0' ? Number(maxH) : null,
          audioBitrate: 128,
          hasVideo: probe.hasVideo,
          duration: probe.duration,
        },
      });
    } catch (err) {
      setJob((j) => (j ? { ...j, status: 'error', message: errMsg(err) } : j));
    }
  };

  const os = report?.os === 'windows' ? 'windows' : 'fedora';
  const preview = path && isTauri ? convertFileSrc(path) : null;

  return (
    <div className="flex min-h-0 flex-1">
      <div className="min-w-0 flex-1 overflow-y-auto p-6">
        <div className="flex flex-col gap-4">
          {report && !has('ffmpeg') && (
            <div className="flex flex-col gap-2 rounded-xl border border-warn/25 bg-warn/[0.06] p-4">
              <div className="flex items-center gap-2 text-[13px] font-medium text-warn">
                <AlertTriangle className="size-4" /> ffmpeg is required for trimming and compression
              </div>
              <div className="flex items-center gap-2">
                <code className="selectable min-w-0 flex-1 truncate rounded-md bg-bg px-2.5 py-1.5 font-mono text-[11.5px]">{INSTALL.ffmpeg[os]}</code>
                <CopyButton text={INSTALL.ffmpeg[os]} />
              </div>
            </div>
          )}
          {!path ? (
            <button
              type="button"
              onClick={() => void open()}
              disabled={importing}
              onDragOver={(e) => {
                e.preventDefault();
                e.currentTarget.classList.add('dropzone-active');
              }}
              onDragLeave={(e) => e.currentTarget.classList.remove('dropzone-active')}
              onDrop={(e) => {
                e.preventDefault();
                e.currentTarget.classList.remove('dropzone-active');
                const f = e.dataTransfer.files[0];
                if (f) void fromFile(f);
              }}
              className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong bg-panel/60 px-6 py-12 transition-colors hover:border-white/25 hover:bg-panel"
            >
              <div className="mb-1 flex size-11 items-center justify-center rounded-xl border border-line bg-panel-2 text-muted">
                <Clapperboard className="size-4" />
              </div>
              <div className="text-[13px] font-medium">{importing ? 'Preparing file…' : 'Drop or choose a video or audio file'}</div>
              <div className="text-[11.5px] text-subtle">MP4, MKV, MOV, WebM, MP3, M4A, WAV, FLAC… processed locally by ffmpeg</div>
            </button>
          ) : (
            <>
              <div className="flex items-center gap-3 rounded-xl border border-line bg-panel px-3.5 py-2.5">
                <div className="flex size-8 items-center justify-center rounded-lg bg-accent/10 text-accent">{probe?.hasVideo ? <FileVideo className="size-4" /> : <Music className="size-4" />}</div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium" title={path}>
                    {baseName(path)}
                  </div>
                  <div className="font-mono text-[11px] text-subtle">
                    {formatBytes(probe?.size)} · {formatDuration(probe?.duration)} · {probe?.hasVideo ? 'video' : 'audio only'}
                  </div>
                </div>
                <Button size="sm" onClick={() => void open()}>
                  Change
                </Button>
              </div>
              {preview && (
                <div className="overflow-hidden rounded-xl border border-line bg-black">
                  {probe?.hasVideo ? (
                    <video ref={videoRef} src={preview} controls className="max-h-[360px] w-full" />
                  ) : (
                    <audio ref={videoRef as unknown as React.RefObject<HTMLAudioElement>} src={preview} controls className="w-full p-3" />
                  )}
                </div>
              )}
              {probe && (
                <details className="rounded-lg border border-line bg-panel px-3 py-2 text-[11.5px] text-subtle">
                  <summary className="cursor-default text-muted">Streams</summary>
                  <div className="selectable mt-2 flex flex-col gap-1 font-mono">
                    {probe.summary.map((l, i) => (
                      <div key={i} className="truncate">
                        {l}
                      </div>
                    ))}
                  </div>
                </details>
              )}
              {job && (
                <div className="flex flex-col gap-3 rounded-xl border border-line bg-panel p-4">
                  <div className="flex items-center gap-2">
                    {job.status === 'running' && <Badge tone="accent">Encoding{job.speed ? ` · ${job.speed}` : ''}</Badge>}
                    {job.status === 'done' && (
                      <Badge tone="ok">
                        <CheckCircle2 className="size-3" /> Done
                      </Badge>
                    )}
                    {job.status === 'error' && <Badge tone="err">Failed</Badge>}
                    {job.status === 'cancelled' && <Badge>Cancelled</Badge>}
                    <span className="ml-auto font-mono text-[12px]">{Math.round(job.percent ?? 0)}%</span>
                  </div>
                  {job.status === 'running' && <Progress value={job.percent ?? 0} />}
                  {job.status === 'done' && probe && (
                    <StatRow
                      items={[
                        { label: 'Before', value: formatBytes(probe.size) },
                        { label: 'After', value: formatBytes(job.size), tone: 'accent' },
                        { label: 'Change', value: job.size ? savings(probe.size, job.size) : '—', tone: (job.size ?? 0) <= probe.size ? 'ok' : 'err' },
                      ]}
                    />
                  )}
                  {job.message && <div className="selectable font-mono text-[11.5px] whitespace-pre-wrap text-err">{job.message}</div>}
                  <div className="flex gap-2">
                    {job.status === 'running' && (
                      <Button size="sm" variant="danger" icon={<Ban className="size-3.5" />} onClick={() => void api.cancelJob(job.id)}>
                        Cancel
                      </Button>
                    )}
                    {job.status === 'done' && job.output && (
                      <Button size="sm" icon={<FolderOpen className="size-3.5" />} onClick={() => void revealPath(job.output!)}>
                        Show in File Manager
                      </Button>
                    )}
                    {job.status === 'done' && job.output && (
                      <Button size="sm" variant="ghost" onClick={() => void revealPath(dirName(job.output!))}>
                        Open folder
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <aside className="w-[300px] shrink-0 overflow-y-auto border-l border-line bg-[#0c0c0e] p-5">
        <div className="flex flex-col gap-5">
          <Field label="Mode">
            <Segmented
              full
              size="sm"
              value={mode}
              onChange={setMode}
              options={[
                { value: 'trim', label: 'Trim', icon: <Scissors className="size-3.5" /> },
                { value: 'compress', label: 'Compress', icon: <Minimize2 className="size-3.5" />, disabled: !!probe && !probe.hasVideo },
              ]}
            />
          </Field>
          {mode === 'trim' ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Start">
                  <input className="input font-mono" value={start} onChange={(ev) => setStart(ev.target.value)} placeholder="00:01:15" />
                </Field>
                <Field label="End">
                  <input className="input font-mono" value={end} onChange={(ev) => setEnd(ev.target.value)} placeholder="00:03:40" />
                </Field>
              </div>
              {preview && (
                <div className="flex gap-2">
                  <Button size="sm" className="flex-1" onClick={() => videoRef.current && setStart(toTimestamp(videoRef.current.currentTime, true))}>
                    Set start = playhead
                  </Button>
                  <Button size="sm" className="flex-1" onClick={() => videoRef.current && setEnd(toTimestamp(videoRef.current.currentTime, true))}>
                    Set end
                  </Button>
                </div>
              )}
              {rangeError ? (
                <span className="text-[11.5px] text-err">{rangeError}</span>
              ) : (
                s != null && e != null && <span className="text-[11.5px] text-subtle">Clip length {formatDuration(e - s)}</span>
              )}
              <Switch checked={reencode} onChange={setReencode} label="Frame-accurate" hint={reencode ? 'Re-encodes (H.264/AAC) — slower' : 'Stream copy: instant, cuts on keyframes'} />
              {reencode && probe?.hasVideo && <Slider label="Quality (CRF)" min={16} max={34} value={crf} onChange={setCrf} />}
            </>
          ) : (
            <>
              <Slider label="Quality (CRF)" min={16} max={34} value={crf} onChange={setCrf} format={(v) => `${v}${v === 24 ? ' · default' : ''}`} />
              <p className="-mt-3 text-[11px] text-subtle">Lower = better quality, bigger file. 24 is a great default for screen recordings.</p>
              <Field label="Speed">
                <Segmented
                  full
                  size="sm"
                  value={preset}
                  onChange={setPreset}
                  options={[
                    { value: 'veryfast', label: 'Fast' },
                    { value: 'medium', label: 'Balanced' },
                    { value: 'slow', label: 'Smallest' },
                  ]}
                />
              </Field>
              <Field label="Max resolution">
                <Segmented
                  full
                  size="sm"
                  value={maxH}
                  onChange={setMaxH}
                  options={[
                    { value: '0', label: 'Original' },
                    { value: '1080', label: '1080p' },
                    { value: '720', label: '720p' },
                    { value: '480', label: '480p' },
                  ]}
                />
              </Field>
            </>
          )}
          <Button
            variant="primary"
            size="lg"
            icon={mode === 'trim' ? <Scissors className="size-4" /> : <Minimize2 className="size-4" />}
            disabled={!path || !!rangeError || job?.status === 'running' || !has('ffmpeg')}
            onClick={() => void run()}
          >
            {mode === 'trim' ? 'Trim & save…' : 'Compress to MP4…'}
          </Button>
          <p className="font-mono text-[10.5px] leading-relaxed break-all text-subtle">
            {mode === 'trim'
              ? `ffmpeg -ss ${start} -i in -t … ${reencode ? `-c:v libx264 -crf ${crf}` : '-c copy'}`
              : `ffmpeg -i in ${maxH !== '0' ? `-vf scale=-2:${maxH} ` : ''}-c:v libx264 -crf ${crf} -preset ${preset} -c:a aac -b:a 128k`}
          </p>
        </div>
      </aside>
    </div>
  );
}
