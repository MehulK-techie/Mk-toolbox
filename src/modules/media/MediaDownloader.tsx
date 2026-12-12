import { useEffect, useMemo, useRef, useState } from 'react';
import { readText } from '@tauri-apps/plugin-clipboard-manager';
import {
  AlertTriangle,
  Ban,
  Captions,
  CheckCircle2,
  ChevronDown,
  ClipboardPaste,
  Download,
  Film,
  FolderOpen,
  Gauge,
  ListVideo,
  Music,
  RotateCw,
  Search,
  Smartphone,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { Badge, Button, CopyButton, cx, IconButton, Progress, Switch, ToolHeader, useToast } from '../../components/ui';
import { useIntent } from '../../lib/nav';
import { INSTALL, useSystem } from '../../lib/system';
import { api, getOutputDir, invoke, isTauri, onEvent, pickFolder, revealPath } from '../../lib/tauri';
import { errMsg, formatBytes, formatDuration, formatSpeed, uid } from '../../lib/format';

interface FormatInfo {
  id: string;
  ext: string;
  kind: 'video+audio' | 'video' | 'audio';
  height: number | null;
  fps: number | null;
  vcodec: string | null;
  acodec: string | null;
  abr: number | null;
  tbr: number | null;
  filesize: number | null;
  note: string | null;
}
interface MediaInfo {
  id: string;
  title: string;
  channel: string | null;
  duration: number | null;
  thumbnail: string | null;
  webpageUrl: string;
  isPlaylist: boolean;
  entryCount: number | null;
  viewCount: number | null;
  uploadDate: string | null;
  formats: FormatInfo[];
}
interface ProgressEvent {
  id: string;
  status: 'starting' | 'downloading' | 'processing' | 'done' | 'error' | 'cancelled';
  percent: number | null;
  downloaded: number | null;
  total: number | null;
  speed: number | null;
  eta: number | null;
  title: string | null;
  item: string | null;
  filepath: string | null;
  files: string[];
  message: string | null;
}

type Preset = 'best' | 'datasaver' | 'mp3' | 'opus' | 'subs' | 'format';

interface QueueItem extends Partial<ProgressEvent> {
  id: string;
  url: string;
  label: string;
  thumbnail: string | null;
  preset: Preset;
  formatId?: string;
  playlist: boolean;
  outputDir: string;
  status: ProgressEvent['status'];
}

const PRESETS: { id: Exclude<Preset, 'format'>; title: string; sub: string; icon: typeof Film; flags: string }[] = [
  { id: 'best', title: 'Best Video', sub: 'Up to 4K · MP4', icon: Sparkles, flags: '-f "bv*+ba/b" --merge-output-format mp4' },
  { id: 'datasaver', title: 'Data Saver', sub: '720p · MP4', icon: Gauge, flags: '-f "bv*[height<=720]+ba/b[height<=720]"' },
  { id: 'mp3', title: 'Audio MP3', sub: '320 kbps', icon: Music, flags: '-x --audio-format mp3 --audio-quality 320K' },
  { id: 'opus', title: 'Audio Opus', sub: 'Best quality', icon: Music, flags: '-x --audio-format opus' },
  { id: 'subs', title: 'Subtitles', sub: '.srt + transcript .txt', icon: Captions, flags: '--skip-download --write-subs --write-auto-subs --convert-subs srt' },
];

const PRESET_LABEL: Record<Preset, string> = { best: 'Best MP4', datasaver: '720p MP4', mp3: 'MP3 320', opus: 'Opus', subs: 'Subtitles', format: 'Custom' };
const INTENT_PRESET: Record<string, Preset> = { best: 'best', '720': 'datasaver', datasaver: 'datasaver', mp3: 'mp3', opus: 'opus', subs: 'subs' };

const looksLikePlaylist = (url: string) => /[?&]list=/.test(url) || /\/playlist\b/.test(url);

export default function MediaDownloader() {
  const toast = useToast();
  const { has, report } = useSystem();
  const intent = useIntent('media');
  const [url, setUrl] = useState('');
  const [info, setInfo] = useState<MediaInfo | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspectErr, setInspectErr] = useState<string | null>(null);
  const [preset, setPreset] = useState<Preset>('best');
  const [formatId, setFormatId] = useState<string | null>(null);
  const [playlist, setPlaylist] = useState(false);
  const [outputDir, setOutputDir] = useState(() => localStorage.getItem('mk.media.dir') || '');
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [showFormats, setShowFormats] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!outputDir && isTauri) void getOutputDir().then(setOutputDir).catch(() => {});
  }, [outputDir]);
  useEffect(() => {
    if (outputDir) localStorage.setItem('mk.media.dir', outputDir);
  }, [outputDir]);

  useEffect(() => {
    if (!intent) return;
    const p = INTENT_PRESET[intent.data.preset ?? ''];
    if (p) setPreset(p);
    if (intent.data.playlist) setPlaylist(true);
    if (intent.data.url) {
      setUrl(intent.data.url);
      void inspect(intent.data.url);
    }
    requestAnimationFrame(() => inputRef.current?.focus());
    // Re-run once per navigation (seq), not on every render of the intent object.
  }, [intent?.seq]);

  useEffect(() => {
    const un = onEvent<ProgressEvent>('download-progress', (e) => {
      setQueue((q) => q.map((it) => (it.id === e.id ? { ...it, ...e, title: e.title ?? it.title } : it)));
      if (e.status === 'done') toast.ok(`Downloaded ${e.title ?? 'media'}`, e.filepath ? { label: 'Show', run: () => void revealPath(e.filepath!) } : undefined);
    });
    return () => void un.then((f) => f());
  }, [toast]);

  const inspect = async (u = url) => {
    const target = u.trim();
    if (!target) return;
    setInspecting(true);
    setInspectErr(null);
    setInfo(null);
    setFormatId(null);
    if (preset === 'format') setPreset('best');
    try {
      const res = await invoke<MediaInfo>('inspect_url', { url: target });
      setInfo(res);
      setPlaylist(res.isPlaylist || (looksLikePlaylist(target) && playlist));
    } catch (e) {
      setInspectErr(errMsg(e));
    } finally {
      setInspecting(false);
    }
  };

  const paste = async () => {
    try {
      const t = (isTauri ? await readText() : await navigator.clipboard.readText()).trim();
      if (!t) return;
      setUrl(t);
      if (/^https?:\/\//.test(t)) void inspect(t);
    } catch {
      toast.error('Clipboard is empty or unavailable');
    }
  };

  const start = async (item?: QueueItem) => {
    const target = item?.url ?? (info?.webpageUrl || url.trim());
    if (!target) return;
    const dir = item?.outputDir ?? outputDir;
    if (!dir) return toast.error('Choose an output folder first');
    const q: QueueItem = item
      ? { ...item, id: uid('dl'), status: 'starting', percent: 0, message: null, files: [], filepath: null }
      : {
          id: uid('dl'),
          url: target,
          label: info?.title ?? target,
          thumbnail: info?.thumbnail ?? null,
          preset,
          formatId: formatId ?? undefined,
          playlist,
          outputDir: dir,
          status: 'starting',
          percent: 0,
        };
    setQueue((qs) => [q, ...qs.filter((x) => x.id !== item?.id)]);
    try {
      await invoke('start_download', {
        req: { id: q.id, url: q.url, preset: q.preset, outputDir: q.outputDir, playlist: q.playlist, formatId: q.formatId ?? null },
      });
    } catch (e) {
      setQueue((qs) => qs.map((x) => (x.id === q.id ? { ...x, status: 'error', message: errMsg(e) } : x)));
    }
  };

  const android = report?.os === 'android';
  const ytMissing = report && !android && !has('yt-dlp');
  const ffMissing = report && !android && !has('ffmpeg');
  const hasInput = !!url.trim() || !!info || inspecting;
  const os = report?.os === 'windows' ? 'windows' : 'fedora';
  const active = queue.filter((q) => q.status === 'starting' || q.status === 'downloading' || q.status === 'processing').length;

  const formats = useMemo(() => (info?.formats ?? []).filter((f) => f.kind !== 'audio' || f.abr), [info]);

  return (
    <>
      <ToolHeader
        title="Media Downloader"
        description="Paste a video, Short or playlist link: pick a preset, and it lands in your Downloads."
        actions={
          <>
            {active > 0 && <Badge tone="accent">{active} active</Badge>}
            {isTauri && !android && (
              <Button size="sm" icon={<FolderOpen className="size-3.5" />} disabled={!outputDir} onClick={() => void revealPath(outputDir)}>
                Open Folder
              </Button>
            )}
          </>
        }
      />
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[980px] flex-col gap-5 px-6 py-6">
          {android && (
            <div className="flex items-start gap-3 rounded-xl border border-line bg-panel p-4">
              <Smartphone className="mt-0.5 size-4 shrink-0 text-accent" />
              <div className="text-[12.5px] text-muted">
                <div className="mb-0.5 text-[13px] font-medium text-fg">Downloads run on the desktop app</div>
                Android can't run yt-dlp and ffmpeg, so this tool works on the Windows and Linux builds of MK Toolbox. Every other tool works on this phone offline.
              </div>
            </div>
          )}

          {(ytMissing || ffMissing) && (
            <div className="flex flex-col gap-2 rounded-xl border border-warn/25 bg-warn/[0.06] p-4">
              <div className="flex items-center gap-2 text-[13px] font-medium text-warn">
                <AlertTriangle className="size-4" />
                {ytMissing ? 'yt-dlp is not installed' : 'ffmpeg is not installed — merging and MP3 conversion will fail'}
              </div>
              {[ytMissing && 'yt-dlp', ffMissing && 'ffmpeg'].filter(Boolean).map((b) => (
                <div key={b as string} className="flex items-center gap-2">
                  <code className="selectable min-w-0 flex-1 truncate rounded-md bg-bg px-2.5 py-1.5 font-mono text-[11.5px] text-fg">{INSTALL[b as 'yt-dlp'][os]}</code>
                  <CopyButton text={INSTALL[b as 'yt-dlp'][os]} />
                </div>
              ))}
            </div>
          )}

          {/* URL bar */}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void inspect();
            }}
          >
            <div className="relative flex-1">
              <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
              <input
                ref={inputRef}
                className="input h-12 rounded-xl pl-9 text-[14px]"
                placeholder="https://www.youtube.com/watch?v=…"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onPaste={(e) => {
                  const t = e.clipboardData.getData('text').trim();
                  if (/^https?:\/\//.test(t)) setTimeout(() => void inspect(t), 0);
                }}
              />
            </div>
            <Button size="lg" variant="secondary" className="h-12" icon={<ClipboardPaste className="size-4" />} onClick={() => void paste()} disabled={android}>
              Paste
            </Button>
            <Button size="lg" type="submit" variant="primary" className="h-12" loading={inspecting} disabled={!url.trim() || android}>
              Inspect
            </Button>
          </form>

          {inspectErr && <div className="selectable rounded-lg border border-err/20 bg-err/[0.06] px-3 py-2 font-mono text-[12px] text-err">{inspectErr}</div>}

          {inspecting && (
            <div className="flex animate-pulse gap-4 rounded-xl border border-line bg-panel p-4">
              <div className="aspect-video w-56 rounded-lg bg-white/[0.05]" />
              <div className="flex flex-1 flex-col gap-2 pt-1">
                <div className="h-4 w-3/4 rounded bg-white/[0.06]" />
                <div className="h-3 w-1/3 rounded bg-white/[0.05]" />
              </div>
            </div>
          )}

          {info && (
            <div className="animate-fade-in flex gap-4 rounded-xl border border-line bg-panel p-4">
              <div className="relative aspect-video w-60 shrink-0 overflow-hidden rounded-lg bg-black">
                {info.thumbnail ? <img src={info.thumbnail} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" /> : <Film className="m-auto size-6 text-subtle" />}
                {info.duration != null && <span className="absolute right-1.5 bottom-1.5 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[11px]">{formatDuration(info.duration)}</span>}
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="selectable line-clamp-2 text-[15px] font-medium leading-snug">{info.title}</div>
                <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
                  {info.channel && <span>{info.channel}</span>}
                  {info.viewCount != null && <span className="text-subtle">· {info.viewCount.toLocaleString()} views</span>}
                  {info.uploadDate && <span className="text-subtle">· {info.uploadDate.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3')}</span>}
                </div>
                <div className="mt-auto flex flex-wrap gap-1.5">
                  {info.isPlaylist && (
                    <Badge tone="accent">
                      <ListVideo className="size-3" /> Playlist · {info.entryCount ?? '?'} videos
                    </Badge>
                  )}
                  {formats.length > 0 && <Badge>{formats.length} formats</Badge>}
                  {info.formats.some((f) => (f.height ?? 0) >= 2160) && <Badge tone="ok">4K</Badge>}
                </div>
              </div>
            </div>
          )}

          {!hasInput && queue.length === 0 && (
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <div className="flex gap-2">
                {PRESETS.map((p) => {
                  const Icon = p.icon;
                  return (
                    <span key={p.id} className="flex items-center gap-1.5 rounded-full border border-line bg-panel px-3 py-1 text-[11.5px] text-muted">
                      <Icon className="size-3 text-accent" />
                      {p.title}
                    </span>
                  );
                })}
              </div>
              <div className="max-w-md text-[12px] text-subtle">Paste a link above. The quality presets and the download folder show up once there's something to download.</div>
            </div>
          )}

          {hasInput && (
            <div className="animate-reveal flex flex-col gap-5">
          {/* Presets */}
          <div className="grid grid-cols-5 gap-3">
            {PRESETS.map((p) => {
              const Icon = p.icon;
              const sel = preset === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setPreset(p.id);
                    setFormatId(null);
                  }}
                  title={p.flags}
                  className={cx(
                    'flex flex-col items-start gap-2 rounded-xl border p-3.5 text-left transition-all',
                    sel ? 'border-accent/60 bg-accent/[0.08] shadow-[0_0_0_3px_rgb(34_211_238/0.12)]' : 'border-line bg-panel hover:-translate-y-0.5 hover:border-line-strong',
                  )}
                >
                  <Icon className={cx('size-4', sel ? 'text-accent' : 'text-muted')} />
                  <div>
                    <div className="text-[13px] font-medium">{p.title}</div>
                    <div className="text-[11.5px] text-subtle">{p.sub}</div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Formats */}
          {info && formats.length > 0 && !info.isPlaylist && preset !== 'subs' && (
            <div className="rounded-xl border border-line bg-panel">
              <button type="button" className="flex h-10 w-full items-center gap-2 px-4 text-[12.5px] text-muted hover:text-fg" onClick={() => setShowFormats((s) => !s)}>
                <ChevronDown className={cx('size-3.5 transition-transform', !showFormats && '-rotate-90')} />
                Pick an exact format
                {formatId && <Badge tone="accent">#{formatId} selected</Badge>}
              </button>
              {showFormats && (
                <div className="max-h-72 overflow-y-auto border-t border-line">
                  <table className="w-full text-[12px]">
                    <thead className="sticky top-0 bg-panel text-left text-[10.5px] tracking-wider text-subtle uppercase">
                      <tr>
                        {['ID', 'Type', 'Quality', 'Codec', 'Ext', 'Size'].map((h) => (
                          <th key={h} className="px-4 py-2 font-medium">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {formats.map((f) => (
                        <tr
                          key={f.id}
                          onClick={() => {
                            setFormatId(f.id);
                            setPreset('format');
                          }}
                          className={cx('cursor-default border-t border-line', formatId === f.id ? 'bg-accent/10' : 'hover:bg-white/[0.03]')}
                        >
                          <td className="px-4 py-1.5 font-mono text-muted">{f.id}</td>
                          <td className="px-4 py-1.5">{f.kind === 'audio' ? <Badge>audio</Badge> : f.kind === 'video' ? <Badge tone="accent">video</Badge> : <Badge tone="ok">av</Badge>}</td>
                          <td className="px-4 py-1.5 font-mono">{f.height ? `${f.height}p${f.fps && f.fps > 30 ? Math.round(f.fps) : ''}` : f.abr ? `${Math.round(f.abr)}k` : f.note ?? '—'}</td>
                          <td className="px-4 py-1.5 font-mono text-subtle">{(f.vcodec ?? f.acodec ?? '').split('.')[0]}</td>
                          <td className="px-4 py-1.5 font-mono text-subtle">{f.ext}</td>
                          <td className="px-4 py-1.5 font-mono text-subtle">{formatBytes(f.filesize)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Options */}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-xl border border-line bg-panel px-4 py-3">
            <Switch checked={playlist} onChange={setPlaylist} label="Playlist mode" hint="Whole playlist, numbered files" />
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <FolderOpen className="size-4 shrink-0 text-subtle" />
              <span className="selectable min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted" title={outputDir}>
                {outputDir || '~/Downloads/MK-Toolbox'}
              </span>
              <Button
                size="sm"
                onClick={async () => {
                  const d = await pickFolder('Download folder');
                  if (d) setOutputDir(d);
                }}
              >
                Change
              </Button>
              <IconButton label="Open folder" disabled={!outputDir} onClick={() => void revealPath(outputDir)}>
                <FolderOpen className="size-3.5" />
              </IconButton>
            </div>
            <Button variant="primary" size="lg" icon={<Download className="size-4" />} disabled={!url.trim() || !!ytMissing || android} onClick={() => void start()}>
              Download {preset === 'format' && formatId ? `#${formatId}` : PRESET_LABEL[preset]}
            </Button>
          </div>

            </div>
          )}

          {/* Queue */}
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="label">Queue</span>
              {queue.some((q) => ['done', 'error', 'cancelled'].includes(q.status)) && (
                <Button size="sm" variant="ghost" onClick={() => setQueue((qs) => qs.filter((q) => !['done', 'error', 'cancelled'].includes(q.status)))}>
                  Clear finished
                </Button>
              )}
            </div>
            {queue.length === 0 && <div className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-[12.5px] text-subtle">Downloads appear here with live speed and ETA.</div>}
            {queue.map((q) => (
              <QueueRow key={q.id} q={q} onRetry={() => void start(q)} onRemove={() => setQueue((qs) => qs.filter((x) => x.id !== q.id))} />
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

function QueueRow({ q, onRetry, onRemove }: { q: QueueItem; onRetry: () => void; onRemove: () => void }) {
  const running = q.status === 'starting' || q.status === 'downloading' || q.status === 'processing';
  const pct = q.percent ?? 0;
  return (
    <div className="flex gap-3 rounded-xl border border-line bg-panel p-3">
      <div className="relative aspect-video w-28 shrink-0 overflow-hidden rounded-md bg-black">
        {q.thumbnail ? <img src={q.thumbnail} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" /> : <Film className="m-auto mt-5 size-5 text-subtle" />}
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium" title={q.title ?? q.label}>
            {q.title ?? q.label}
          </span>
          <Badge>{PRESET_LABEL[q.preset]}</Badge>
          {q.playlist && <Badge tone="accent">Playlist{q.item ? ` ${q.item}` : ''}</Badge>}
        </div>
        {running && (
          <>
            <Progress value={pct} indeterminate={q.status === 'starting' || q.status === 'processing'} />
            <div className="flex gap-4 font-mono text-[11px] text-subtle">
              <span className="text-fg">{q.status === 'processing' ? 'Processing (ffmpeg)…' : q.status === 'starting' ? 'Starting…' : `${pct.toFixed(1)}%`}</span>
              {q.status === 'downloading' && (
                <>
                  <span>{formatSpeed(q.speed)}</span>
                  <span>ETA {q.eta != null ? formatDuration(q.eta) : '—'}</span>
                  <span>
                    {formatBytes(q.downloaded)} / {formatBytes(q.total)}
                  </span>
                </>
              )}
            </div>
          </>
        )}
        {q.status === 'done' && (
          <div className="flex items-center gap-1.5 text-[12px] text-ok">
            <CheckCircle2 className="size-3.5" /> Done{q.files && q.files.length > 1 ? ` · ${q.files.length} files` : ''}
            {q.filepath && <span className="selectable truncate font-mono text-[11px] text-subtle">{q.filepath}</span>}
          </div>
        )}
        {q.status === 'error' && <div className="selectable line-clamp-2 font-mono text-[11.5px] text-err">{q.message}</div>}
        {q.status === 'cancelled' && <div className="text-[12px] text-subtle">Cancelled</div>}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {running && (
          <Button size="sm" variant="danger" icon={<Ban className="size-3.5" />} onClick={() => void api.cancelJob(q.id)}>
            Cancel
          </Button>
        )}
        {q.status === 'done' && (
          <Button size="sm" icon={<FolderOpen className="size-3.5" />} onClick={() => void revealPath(q.filepath ?? q.outputDir)}>
            Show in File Manager
          </Button>
        )}
        {(q.status === 'error' || q.status === 'cancelled') && (
          <Button size="sm" icon={<RotateCw className="size-3.5" />} onClick={onRetry}>
            Retry
          </Button>
        )}
        {!running && (
          <IconButton label="Remove" onClick={onRemove}>
            {q.status === 'done' ? <X className="size-3.5" /> : <Trash2 className="size-3.5" />}
          </IconButton>
        )}
      </div>
    </div>
  );
}

