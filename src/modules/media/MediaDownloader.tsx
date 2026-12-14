import { useEffect, useMemo, useRef, useState } from 'react';
import { readText } from '@tauri-apps/plugin-clipboard-manager';
import {
  AlertTriangle,
  Ban,
  Captions,
  CheckCircle2,
  ChevronDown,
  Clapperboard,
  Cookie,
  ExternalLink,
  ClipboardPaste,
  Download,
  Film,
  Image as ImageIcon,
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
import { Badge, Button, CopyButton, cx, IconButton, Progress, Select, Switch, useToast } from '../../components/ui';
import { useIntent, useNav } from '../../lib/nav';
import { siteOf } from '../../lib/sites';
import { INSTALL, installOs, useSystem } from '../../lib/system';
import { api, getOutputDir, invoke, isTauri, onEvent, pickFolder, revealPath } from '../../lib/tauri';
import { errMsg, formatBytes, formatDuration, formatSpeed, toTimestamp, uid } from '../../lib/format';
import { TrimBar } from './Trimmer';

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

type Preset = 'best' | '1080' | 'datasaver' | 'mp3' | 'm4a' | 'wav' | 'opus' | 'gif' | 'subs' | 'format';

interface QueueItem extends Partial<ProgressEvent> {
  id: string;
  url: string;
  label: string;
  thumbnail: string | null;
  preset: Preset;
  formatId?: string;
  section?: [string, string];
  playlist: boolean;
  outputDir: string;
  status: ProgressEvent['status'];
}

const PRESETS: { id: Exclude<Preset, 'format'>; title: string; sub: string; icon: typeof Film; flags: string }[] = [
  { id: 'best', title: 'Best MP4', sub: 'Up to 4K', icon: Sparkles, flags: '-f "bv*+ba/b" --merge-output-format mp4' },
  { id: '1080', title: '1080p', sub: 'Full HD · MP4', icon: Film, flags: '-f "bv*[height<=1080]+ba/b[height<=1080]"' },
  { id: 'datasaver', title: '720p', sub: 'Data saver · MP4', icon: Gauge, flags: '-f "bv*[height<=720]+ba/b[height<=720]"' },
  { id: 'mp3', title: 'MP3 320k', sub: 'Audio only', icon: Music, flags: '-x --audio-format mp3 --audio-quality 320K' },
  { id: 'm4a', title: 'M4A', sub: 'Audio · AAC', icon: Music, flags: '-x --audio-format m4a' },
  { id: 'wav', title: 'WAV', sub: 'Audio · lossless', icon: Music, flags: '-x --audio-format wav' },
  { id: 'gif', title: 'GIF', sub: 'Short clip, 480p', icon: ImageIcon, flags: '--recode-video gif' },
  { id: 'subs', title: 'Subtitles', sub: '.srt + transcript .txt', icon: Captions, flags: '--skip-download --write-subs --write-auto-subs --convert-subs srt' },
];

const PRESET_LABEL: Record<Preset, string> = { best: 'Best MP4', '1080': '1080p MP4', datasaver: '720p MP4', mp3: 'MP3 320k', m4a: 'M4A', wav: 'WAV', opus: 'Opus', gif: 'GIF', subs: 'Subtitles', format: 'Custom' };
const INTENT_PRESET: Record<string, Preset> = { best: 'best', '1080': '1080', '720': 'datasaver', datasaver: 'datasaver', mp3: 'mp3', m4a: 'm4a', wav: 'wav', opus: 'opus', gif: 'gif', subs: 'subs' };
const COOKIE_BROWSERS = ['chrome', 'edge', 'firefox', 'brave'] as const;
const VIDEO_FILE = /\.(mp4|webm|mkv|mov|m4v)$/i;
const QUEUE_KEY = 'mk.media.queue';

/** Finished downloads survive restarts; ones that were running come back as interrupted. */
function loadQueue(): QueueItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]') as QueueItem[];
    return raw.slice(0, 50).map((q) => (['done', 'error', 'cancelled'].includes(q.status) ? q : { ...q, status: 'error', message: 'Interrupted when the app closed' }));
  } catch {
    return [];
  }
}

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
  const [clip, setClip] = useState<{ on: boolean; start: number; end: number }>({ on: false, start: 0, end: 0 });
  const [outputDir, setOutputDir] = useState(() => localStorage.getItem('mk.media.dir') || '');
  const [queue, setQueue] = useState<QueueItem[]>(loadQueue);
  const [cookies, setCookies] = useState(() => localStorage.getItem('mk.media.cookies') || '');
  const nav = useNav();
  const [showFormats, setShowFormats] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!outputDir && isTauri) void getOutputDir().then(setOutputDir).catch(() => {});
  }, [outputDir]);
  useEffect(() => {
    if (outputDir) localStorage.setItem('mk.media.dir', outputDir);
  }, [outputDir]);
  useEffect(() => localStorage.setItem('mk.media.cookies', cookies), [cookies]);
  useEffect(() => {
    // Throttled by React batching; progress ticks only touch running items.
    const t = window.setTimeout(() => localStorage.setItem(QUEUE_KEY, JSON.stringify(queue.slice(0, 50))), 400);
    return () => window.clearTimeout(t);
  }, [queue]);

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
      if (e.id.startsWith('reel-')) return; // Reel Visualizer fetches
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
          section: clip.on && !playlist ? [toTimestamp(clip.start, true), toTimestamp(clip.end, true)] : undefined,
          outputDir: dir,
          status: 'starting',
          percent: 0,
        };
    setQueue((qs) => [q, ...qs.filter((x) => x.id !== item?.id)]);
    try {
      await invoke('start_download', {
        req: {
          id: q.id,
          url: q.url,
          preset: q.preset,
          outputDir: q.outputDir,
          playlist: q.playlist,
          formatId: q.formatId ?? null,
          sectionStart: q.section?.[0] ?? null,
          sectionEnd: q.section?.[1] ?? null,
          cookiesBrowser: cookies || null,
        },
      });
    } catch (e) {
      setQueue((qs) => qs.map((x) => (x.id === q.id ? { ...x, status: 'error', message: errMsg(e) } : x)));
    }
  };

  const android = report?.os === 'android';
  const ytMissing = report && !android && !has('yt-dlp');
  const ffMissing = report && !android && !has('ffmpeg');
  const hasInput = !!url.trim() || !!info || inspecting;
  const os = installOs(report?.os);
  const active = queue.filter((q) => q.status === 'starting' || q.status === 'downloading' || q.status === 'processing').length;

  const formats = useMemo(() => (info?.formats ?? []).filter((f) => f.kind !== 'audio' || f.abr), [info]);

  return (
    <>
      <div className="flex-1 overflow-x-hidden overflow-y-auto">
        <div className="mx-auto flex max-w-[980px] flex-col gap-5 px-4 py-4 md:px-6 md:py-6">
          {(active > 0 || (isTauri && !android)) && (
            <div className="-mb-2 flex items-center justify-end gap-2">
              {active > 0 && <Badge tone="accent">{active} active</Badge>}
              {isTauri && !android && (
                <Button size="sm" variant="ghost" icon={<FolderOpen className="size-3.5" />} disabled={!outputDir} onClick={() => void revealPath(outputDir)}>
                  Open in Folder
                </Button>
              )}
            </div>
          )}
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
            className="flex flex-wrap gap-2 sm:flex-nowrap"
            onSubmit={(e) => {
              e.preventDefault();
              void inspect();
            }}
          >
            <div className="relative min-w-0 flex-1 basis-full sm:basis-auto">
              <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
              <input
                ref={inputRef}
                className="input h-12 rounded-xl pl-9 text-[14px]"
                placeholder="Paste any video link: YouTube, Instagram Reel, X, Reddit, Vimeo, .mp4, .m3u8…"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onPaste={(e) => {
                  const t = e.clipboardData.getData('text').trim();
                  if (/^https?:\/\//.test(t)) setTimeout(() => void inspect(t), 0);
                }}
              />
            </div>
            <Button size="lg" variant="secondary" className="h-12 flex-1 sm:flex-none" icon={<ClipboardPaste className="size-4" />} onClick={() => void paste()} disabled={android}>
              Paste
            </Button>
            <Button size="lg" type="submit" variant="primary" className="h-12 flex-1 sm:flex-none" loading={inspecting} disabled={!url.trim() || android}>
              Inspect
            </Button>
          </form>

          {inspectErr && <div className="selectable rounded-lg border border-err/20 bg-err/[0.06] px-3 py-2 font-mono text-[12px] text-err">{inspectErr}</div>}

          {inspecting && (
            <div className="flex animate-pulse gap-4 rounded-xl border border-line bg-panel p-4">
              <div className="aspect-video w-56 rounded-lg bg-ink/[0.05]" />
              <div className="flex flex-1 flex-col gap-2 pt-1">
                <div className="h-4 w-3/4 rounded bg-ink/[0.06]" />
                <div className="h-3 w-1/3 rounded bg-ink/[0.05]" />
              </div>
            </div>
          )}

          {info && (
            <div className="animate-fade-in flex flex-col gap-4 rounded-xl border border-line bg-panel p-4 sm:flex-row">
              <div className="relative aspect-video w-full shrink-0 sm:w-60 overflow-hidden rounded-lg bg-black">
                {info.thumbnail ? <img src={info.thumbnail} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" /> : <Film className="m-auto size-6 text-subtle" />}
                {info.duration != null && <span className="absolute right-1.5 bottom-1.5 rounded bg-black/80 px-1.5 py-0.5 font-mono text-[11px] text-white">{formatDuration(info.duration)}</span>}
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="selectable line-clamp-2 text-[15px] font-medium leading-snug">{info.title}</div>
                <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted">
                  {info.channel && <span>{info.channel}</span>}
                  {info.viewCount != null && <span className="text-subtle">· {info.viewCount.toLocaleString()} views</span>}
                  {info.uploadDate && <span className="text-subtle">· {info.uploadDate.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3')}</span>}
                </div>
                <div className="mt-auto flex flex-wrap gap-1.5">
                  <SiteBadge url={info.webpageUrl} />
                  {[...new Set(info.formats.map((f) => f.height).filter((h): h is number => !!h && h >= 240))]
                    .sort((a, b) => b - a)
                    .slice(0, 6)
                    .map((h) => (
                      <Badge key={h}>{h >= 2160 ? '4K' : `${h}p`}</Badge>
                    ))}
                  {info.isPlaylist && (
                    <Badge tone="accent">
                      <ListVideo className="size-3" /> Playlist · {info.entryCount ?? '?'} videos
                    </Badge>
                  )}
                  {formats.length > 0 && <Badge>{formats.length} formats</Badge>}
                </div>
              </div>
            </div>
          )}

          {!hasInput && queue.length === 0 && (
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <div className="flex flex-wrap justify-center gap-2">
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
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:grid-cols-7">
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
                    sel ? 'border-accent/60 bg-accent/[0.08] shadow-[0_0_0_3px_color-mix(in_oklab,var(--color-accent)_14%,transparent)]' : 'border-line bg-panel hover:-translate-y-0.5 hover:border-line-strong',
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
                          className={cx('cursor-default border-t border-line', formatId === f.id ? 'bg-accent/10' : 'hover:bg-ink/[0.03]')}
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

          {/* Clip range */}
          {info && !info.isPlaylist && info.duration != null && info.duration > 1 && preset !== 'subs' && (
            <div className="flex flex-col gap-3 rounded-xl border border-line bg-panel px-4 py-3">
              <Switch
                checked={clip.on}
                onChange={(on) => setClip({ on, start: 0, end: Math.min(info.duration ?? 0, preset === 'gif' ? 8 : info.duration ?? 0) })}
                label="Download only a clip"
                hint={preset === 'gif' ? 'Recommended for GIFs: keep it short' : 'Cuts on the server side; only that section is downloaded'}
              />
              {clip.on && <TrimBar duration={info.duration} start={clip.start} end={clip.end} onChange={(a, b) => setClip({ on: true, start: a, end: b })} />}
            </div>
          )}

          {/* Options */}
          <div className="flex flex-col gap-3 rounded-xl border border-line bg-panel px-4 py-3 md:flex-row md:flex-wrap md:items-center md:gap-x-6">
            <Switch checked={playlist} onChange={setPlaylist} label="Playlist mode" hint="Whole playlist, numbered files" />
            <div className="flex items-center gap-2">
              <Switch checked={!!cookies} onChange={(on) => setCookies(on ? 'chrome' : '')} label="Use browser cookies" hint="For login-gated Reels and posts" />
              {cookies && (
                <Select<string> value={cookies} onChange={setCookies} className="w-28" options={COOKIE_BROWSERS.map((b) => ({ value: b, label: b[0].toUpperCase() + b.slice(1) }))} />
              )}
              {cookies && <Cookie className="size-3.5 shrink-0 text-subtle" aria-hidden />}
            </div>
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
              <QueueRow
                key={q.id}
                q={q}
                onRetry={() => void start(q)}
                onRemove={() => setQueue((qs) => qs.filter((x) => x.id !== q.id))}
                onVisualize={(path) => nav.go('reel', 'visualize', { path, title: q.title ?? q.label, url: q.url })}
              />
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

function SiteBadge({ url }: { url: string }) {
  const site = siteOf(url);
  return (
    <Badge>
      <span className={cx('size-1.5 rounded-full', site.tone)} />
      {site.label}
    </Badge>
  );
}

function QueueRow({ q, onRetry, onRemove, onVisualize }: { q: QueueItem; onRetry: () => void; onRemove: () => void; onVisualize: (path: string) => void }) {
  const toast = useToast();
  const video = q.filepath && VIDEO_FILE.test(q.filepath) ? q.filepath : null;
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
          <div className="flex flex-wrap justify-end gap-1">
            {q.filepath && (
              <Button size="sm" icon={<ExternalLink className="size-3.5" />} onClick={() => void api.openPath(q.filepath!).catch((e) => toast.error(errMsg(e)))}>
                Open File
              </Button>
            )}
            <Button size="sm" variant="ghost" icon={<FolderOpen className="size-3.5" />} onClick={() => void revealPath(q.filepath ?? q.outputDir)}>
              Reveal in Folder
            </Button>
            {video && (
              <Button size="sm" variant="ghost" icon={<Clapperboard className="size-3.5" />} onClick={() => onVisualize(video)}>
                Send to Reel Visualizer
              </Button>
            )}
          </div>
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

