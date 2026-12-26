import { useEffect, useMemo, useRef, useState } from 'react';
import { readText } from '@tauri-apps/plugin-clipboard-manager';
import {
  Ban,
  Captions,
  CheckCircle2,
  ChevronDown,
  Clapperboard,
  ClipboardPaste,
  Download,
  ExternalLink,
  FileUp,
  Film,
  FolderOpen,
  Gauge,
  ListVideo,
  LogIn,
  Music,
  RotateCw,
  Search,
  Send,
  Smartphone,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { Badge, Button, CopyButton, cx, Empty, IconButton, Notice, Progress, Spinner, Switch, useToast } from '../../components/ui';
import { useIntent, useNav } from '../../lib/nav';
import { siteOf } from '../../lib/sites';
import { INSTALL, installOs, useSystem } from '../../lib/system';
import { api, getOutputDir, invoke, isTauri, onEvent, pickFiles, pickFolder, revealPath } from '../../lib/tauri';
import { errMsg, formatBytes, formatDuration, formatSpeed, toTimestamp, uid } from '../../lib/format';
import { beginTask, cancelTask, endTask, updateTask } from '../../lib/activity';
import { downloadQueue, readLocal } from '../../lib/schema';
import { useThumbnail } from '../../lib/thumbs';
import { addRecent } from '../../lib/recent';
import { COOKIE_BROWSERS, cookieArgs, cookieLabel, setCookiePrefs, useCookiePrefs, type CookieSource } from '../../lib/mediaPrefs';
import { isAndroid } from '../../lib/platform';
import { ClipTrimmer, clock } from './ClipTrimmer';
import { getAutoTranscribe, MEDIA_EXT, onDownloadDone, setAutoTranscribe, transcribeFiles, transcribeWhenDone } from '../../lib/transcripts';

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
  handle?: string | null;
  duration: number | null;
  thumbnail: string | null;
  webpageUrl: string;
  extractor?: string | null;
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

type Preset = 'best' | '4k' | '1080' | 'datasaver' | 'mp3' | 'm4a' | 'wav' | 'opus' | 'gif' | 'subs' | 'format';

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

/** The five everyday choices, shown as pills on the preview card. */
const MAIN: { id: Preset; title: string; icon: typeof Film }[] = [
  { id: '1080', title: 'Best Video (1080p MP4)', icon: Sparkles },
  { id: 'datasaver', title: 'Data Saver (720p)', icon: Gauge },
  { id: '4k', title: '4K Ultra', icon: Film },
  { id: 'mp3', title: 'Audio Only (MP3 320k)', icon: Music },
  { id: 'subs', title: 'Subtitles (.srt)', icon: Captions },
];
const MORE: { id: Preset; title: string }[] = [
  { id: 'best', title: 'Best available (MP4)' },
  { id: 'm4a', title: 'Audio (M4A)' },
  { id: 'wav', title: 'Audio (WAV, lossless)' },
  { id: 'opus', title: 'Voice Note Audio' },
  { id: 'gif', title: 'GIF' },
];

const PRESET_LABEL: Record<Preset, string> = {
  best: 'Best MP4',
  '4k': '4K MP4',
  '1080': '1080p MP4',
  datasaver: '720p MP4',
  mp3: 'MP3 320k',
  m4a: 'M4A',
  wav: 'WAV',
  opus: 'Voice Note Audio',
  gif: 'GIF',
  subs: 'Subtitles',
  format: 'Custom',
};
const INTENT_PRESET: Record<string, Preset> = {
  best: 'best',
  '4k': '4k',
  '1080': '1080',
  '720': 'datasaver',
  datasaver: 'datasaver',
  mp3: 'mp3',
  m4a: 'm4a',
  wav: 'wav',
  opus: 'opus',
  gif: 'gif',
  subs: 'subs',
};
const VIDEO_FILE = /\.(mp4|webm|mkv|mov|m4v)$/i;
const QUEUE_KEY = 'mk.media.queue';
const LOGIN_PREFIX = 'LOGIN_REQUIRED: ';
const HEIGHT: Partial<Record<Preset, number>> = { best: 1e9, '4k': 2160, '1080': 1080, datasaver: 720 };

/** Finished downloads survive restarts; ones that were running come back as interrupted. */
const loadQueue = (): QueueItem[] =>
  readLocal(QUEUE_KEY, downloadQueue, []).map((q) => (['done', 'error', 'cancelled'].includes(q.status) ? q : { ...q, status: 'error', message: 'Interrupted when the app closed' }));

const looksLikePlaylist = (url: string) => /[?&]list=/.test(url) || /\/playlist\b/.test(url);
const isLoginWall = (msg: string | null | undefined) => !!msg && msg.startsWith(LOGIN_PREFIX);
const cleanError = (msg: string | null | undefined) => (msg ?? '').replace(LOGIN_PREFIX, '');

/** Rough output size for a preset, from the formats yt-dlp reported. */
export function estimateSize(info: MediaInfo, preset: Preset): number | null {
  const dur = info.duration ?? null;
  if (preset === 'subs' || preset === 'gif' || preset === 'format') return null;
  if (preset === 'mp3') return dur ? (dur * 320_000) / 8 : null;
  if (preset === 'opus') return dur ? (dur * 64_000) / 8 : null;
  if (preset === 'wav') return dur ? dur * 176_400 : null;
  const sizeOf = (f: FormatInfo) => f.filesize ?? (f.tbr && dur ? (f.tbr * 1000 * dur) / 8 : null);
  const audio = info.formats.filter((f) => f.kind === 'audio').sort((a, b) => (b.abr ?? 0) - (a.abr ?? 0));
  const m4a = audio.find((f) => f.ext === 'm4a') ?? audio[0];
  if (preset === 'm4a') return m4a ? sizeOf(m4a) : null;
  const cap = HEIGHT[preset] ?? 1080;
  const byQuality = (a: FormatInfo, b: FormatInfo) => (b.height ?? 0) - (a.height ?? 0) || (b.tbr ?? 0) - (a.tbr ?? 0);
  const all = info.formats.filter((f) => f.kind !== 'audio');
  // Like yt-dlp's final "/b" fallback: tall (portrait) Reels have no stream under the cap.
  const capped = all.filter((f) => (f.height ?? 0) <= cap).sort(byQuality);
  const vids = capped.length ? capped : all.sort((a, b) => (a.height ?? 0) - (b.height ?? 0));
  const v = (preset !== '4k' && vids.find((f) => f.vcodec?.startsWith('avc'))) || vids[0];
  if (!v) return null;
  const vs = sizeOf(v);
  if (vs == null) return null;
  return v.kind === 'video' && m4a ? vs + (sizeOf(m4a) ?? 0) : vs;
}

const maxHeight = (info: MediaInfo) => Math.max(0, ...info.formats.map((f) => f.height ?? 0));

export default function MediaDownloader() {
  const toast = useToast();
  const { has, report } = useSystem();
  const intent = useIntent('media');
  const cookiePrefs = useCookiePrefs();
  const [url, setUrl] = useState('');
  const [info, setInfo] = useState<MediaInfo | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspectErr, setInspectErr] = useState<string | null>(null);
  const [preset, setPreset] = useState<Preset>('1080');
  const [formatId, setFormatId] = useState<string | null>(null);
  const [playlist, setPlaylist] = useState(false);
  const [wantClip, setWantClip] = useState(false);
  const [clip, setClip] = useState<{ on: boolean; start: number; end: number }>({ on: false, start: 0, end: 0 });
  const [outputDir, setOutputDir] = useState(() => localStorage.getItem('mk.media.dir') || '');
  const [queue, setQueue] = useState<QueueItem[]>(loadQueue);
  const nav = useNav();
  const [showMore, setShowMore] = useState(false);
  const [autoTr, setAutoTr] = useState(getAutoTranscribe);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isTauri) return;
    // The saved folder counts only while it is still allowed; else use the default one.
    void (outputDir ? api.hasAccess(outputDir).catch(() => false) : Promise.resolve(false))
      .then((ok) => (ok ? null : getOutputDir()))
      .then((dir) => dir && setOutputDir(dir))
      .catch((e) => toast.error(`No download folder: ${errMsg(e)}`));
    // Once: picking a folder grants access to it.
  }, []);
  useEffect(() => {
    if (outputDir) localStorage.setItem('mk.media.dir', outputDir);
  }, [outputDir]);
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
    if (intent.data.clip) setWantClip(true);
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
      if (e.status === 'done') endTask(e.id, { status: 'done', path: e.filepath ?? undefined, size: e.total ?? undefined });
      else if (e.status === 'cancelled') endTask(e.id, { status: 'cancelled' });
      else if (e.status === 'error') endTask(e.id, { status: 'error', message: cleanError(e.message) });
      else
        updateTask(e.id, {
          percent: e.status === 'downloading' ? e.percent : null,
          detail: e.status === 'downloading' ? `${formatBytes(e.downloaded)} of ${formatBytes(e.total)}` : 'Finishing up',
          ...(e.title ? { title: `Download ${e.title}` } : {}),
        });
      setQueue((q) => q.map((it) => (it.id === e.id ? { ...it, ...e, title: e.title ?? it.title } : it)));
      if (e.status === 'done') {
        if (e.filepath) addRecent({ path: e.filepath, module: 'media', tool: 'download' });
        const queued = onDownloadDone(e.id, e.files?.length ? e.files : e.filepath ? [e.filepath] : []);
        toast.ok(
          `Saved ${e.title ?? 'your video'}${queued ? ' · transcribing next' : ''}`,
          queued ? { label: 'Open', run: () => nav.go('transcript') } : e.filepath ? { label: 'Show', run: () => void revealPath(e.filepath!) } : undefined,
        );
      }
    });
    return () => void un.then((f) => f());
  }, [toast, nav]);

  const inspect = async (u = url) => {
    const target = u.trim();
    if (!target) return;
    setInspecting(true);
    setInspectErr(null);
    setInfo(null);
    setFormatId(null);
    if (preset === 'format') setPreset('1080');
    try {
      const res = await invoke<MediaInfo>('inspect_url', { url: target, ...cookieArgs() });
      setInfo(res);
      setPlaylist(res.isPlaylist || (looksLikePlaylist(target) && playlist));
      if (res.duration && res.duration > 1) setClip({ on: wantClip && !res.isPlaylist, start: 0, end: res.duration });
      if (preset === '4k' && maxHeight(res) < 2160) setPreset('1080');
    } catch (e) {
      setInspectErr(errMsg(e));
    } finally {
      setInspecting(false);
    }
  };

  const paste = async () => {
    try {
      const t = (isTauri ? await readText() : await navigator.clipboard.readText()).trim();
      if (!t) return toast.info('Copy a video link first, then tap Paste Link');
      setUrl(t);
      if (/^https?:\/\//.test(t)) void inspect(t);
    } catch {
      toast.error('Clipboard is empty or unavailable');
    }
  };

  const connectSession = async (source: CookieSource) => {
    if (source === 'file') {
      const [f] = await pickFiles({ title: 'Choose a cookies.txt file', filters: [{ name: 'cookies.txt', extensions: ['txt'] }] });
      if (!f) return;
      setCookiePrefs({ source: 'file', file: f });
    } else setCookiePrefs({ source });
    toast.info(`Using your ${cookieLabel(source)} session`);
    void inspect();
  };

  const start = async (item?: QueueItem) => {
    const target = item?.url ?? (info?.webpageUrl || url.trim());
    if (!target) return;
    const dir = item?.outputDir ?? outputDir;
    if (!dir) return toast.error('Choose a download folder first');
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
    beginTask({ id: q.id, title: `Download ${q.label}`, module: 'media', tool: 'download', cancel: () => void api.cancelJob(q.id) });
    if (autoTr && !['subs', 'gif'].includes(q.preset)) transcribeWhenDone(q.id);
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
          ...cookieArgs(),
        },
      });
    } catch (e) {
      endTask(q.id, { status: 'error', message: errMsg(e) });
      setQueue((qs) => qs.map((x) => (x.id === q.id ? { ...x, status: 'error', message: errMsg(e) } : x)));
    }
  };

  const android = isAndroid || report?.os === 'android';
  const ytMissing = report && !android && !has('yt-dlp');
  const ffMissing = report && !android && !has('ffmpeg');
  const os = installOs(report?.os);
  const active = queue.filter((q) => q.status === 'starting' || q.status === 'downloading' || q.status === 'processing').length;
  const loginWall = isLoginWall(inspectErr) || (!!inspectErr && siteOf(url).id === 'instagram');
  const formats = useMemo(() => (info?.formats ?? []).filter((f) => f.kind !== 'audio' || f.abr), [info]);
  const canClip = !!info && !info.isPlaylist && !playlist && info.duration != null && info.duration > 1 && preset !== 'subs';
  const clipping = canClip && clip.on;
  const clipFactor = clipping && info?.duration ? (clip.end - clip.start) / info.duration : 1;
  const top = info ? maxHeight(info) : 0;

  if (android) return <AndroidNotice />;

  return (
    <div className="flex-1 overflow-x-hidden overflow-y-auto">
      <div className="mx-auto flex max-w-[860px] flex-col gap-4 px-4 py-4 md:gap-5 md:px-6 md:py-6">
        {(ytMissing || ffMissing) && (
          <Notice tone="warn" title={ytMissing ? 'yt-dlp is not installed, so downloads are off' : 'ffmpeg is not installed, so clips and MP4 conversion will fail'}>
            <div className="flex flex-col gap-1.5 pt-1">
              {(['yt-dlp', 'ffmpeg'] as const)
                .filter((b) => (b === 'yt-dlp' ? ytMissing : ffMissing))
                .map((b) => (
                  <div key={b} className="flex items-center gap-2">
                    <code className="selectable min-w-0 flex-1 truncate rounded-md bg-canvas px-2.5 py-1.5 font-mono text-small text-fg">{INSTALL[b][os]}</code>
                    <CopyButton text={INSTALL[b][os]} />
                  </div>
                ))}
            </div>
          </Notice>
        )}

        {/* Link bar */}
        <form
          className="flex flex-col gap-2 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            void inspect();
          }}
        >
          <div className="relative min-w-0 flex-1">
            <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
            <input
              ref={inputRef}
              data-testid="media-url"
              aria-label="Video link"
              className="input h-9 pl-9 text-body"
              placeholder="Instagram Reel, YouTube, X, Reddit, TikTok, Facebook link…"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              onPaste={(e) => {
                const t = e.clipboardData.getData('text').trim();
                if (/^https?:\/\//.test(t)) setTimeout(() => void inspect(t), 0);
              }}
            />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <Button size="lg" variant="primary" icon={<ClipboardPaste className="size-4" />} onClick={() => void paste()} data-testid="paste-link">
              Paste link
            </Button>
            <Button size="lg" type="submit" loading={inspecting} disabled={!url.trim()}>
              Preview
            </Button>
          </div>
        </form>

        {inspectErr && !loginWall && (
          <Notice
            title="This link could not be read"
            actions={
              <Button size="sm" onClick={() => void inspect()}>
                Try again
              </Button>
            }
          >
            {inspectErr}
          </Notice>
        )}
        {inspectErr && loginWall && <LoginPrompt error={cleanError(inspectErr)} current={cookiePrefs.source} onConnect={(s) => void connectSession(s)} />}

        {inspecting && (
          <div className="flex animate-pulse flex-col gap-4 rounded-xl border border-line bg-card p-4 sm:flex-row">
            <div className="aspect-video w-full rounded-lg bg-ink/[0.05] sm:w-56" />
            <div className="flex flex-1 flex-col gap-2 pt-1">
              <div className="h-4 w-3/4 rounded bg-ink/[0.06]" />
              <div className="h-3 w-1/3 rounded bg-ink/[0.05]" />
            </div>
          </div>
        )}

        {info && (
          <div data-testid="media-preview" className="animate-fade-in flex flex-col gap-4 rounded-xl border border-line bg-card p-3 shadow-[var(--shadow-card)] sm:p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:gap-4">
              <div className="relative aspect-video w-full shrink-0 overflow-hidden rounded-xl bg-black sm:w-56">
                <Thumb src={info.thumbnail} iconClass="size-6" />
                {info.duration != null && <span className="absolute right-1.5 bottom-1.5 rounded bg-black/80 px-1.5 py-0.5 font-mono text-caption text-white">{formatDuration(info.duration)}</span>}
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <div data-testid="media-title" className="selectable line-clamp-2 text-lead leading-snug font-semibold">
                  {info.title}
                </div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body text-muted">
                  {info.channel && <span className="font-medium text-fg">{info.channel}</span>}
                  {info.handle && info.handle !== `@${info.channel}` && <span className="text-subtle">{info.handle}</span>}
                  {info.duration != null && <span className="text-subtle">· {formatDuration(info.duration)}</span>}
                </div>
                <div className="mt-auto flex flex-wrap gap-1.5 pt-1">
                  <SiteBadge url={info.webpageUrl} />
                  {info.isPlaylist && (
                    <Badge tone="accent">
                      <ListVideo className="size-3" /> Playlist · {info.entryCount ?? '?'} videos
                    </Badge>
                  )}
                </div>
              </div>
            </div>

            {/* Format list */}
            <div role="radiogroup" aria-label="Format" className="grid overflow-hidden rounded-lg border border-line sm:grid-cols-2">
              {MAIN.filter((p) => p.id !== '4k' || top >= 2160).map((p) => {
                const Icon = p.icon;
                const sel = preset === p.id;
                const size = estimateSize(info, p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="radio"
                    aria-checked={sel}
                    data-testid={`fmt-${p.id}`}
                    onClick={() => {
                      setPreset(p.id);
                      setFormatId(null);
                    }}
                    className={cx('-mt-px flex h-10 items-center gap-2.5 border-t border-line px-3 text-left text-body', sel ? 'bg-accent/10 text-fg' : 'text-muted hover:bg-ink/[0.03] hover:text-fg')}
                  >
                    <Icon className={cx('size-3.5 shrink-0', sel ? 'text-accent' : 'text-subtle')} />
                    <span className="min-w-0 flex-1 truncate">{p.title}</span>
                    {size != null && !info.isPlaylist && <span className="text-small tabular-nums text-subtle">about {formatBytes(size * clipFactor, 0)}</span>}
                    <CheckCircle2 className={cx('size-3.5 shrink-0 text-accent', !sel && 'invisible')} aria-hidden />
                  </button>
                );
              })}
            </div>

            <div className="rounded-xl border border-line">
              <button type="button" className="flex h-10 w-full items-center gap-2 px-3 text-body text-muted hover:text-fg" onClick={() => setShowMore((s) => !s)}>
                <ChevronDown className={cx('size-3.5 transition-transform', !showMore && '-rotate-90')} />
                More formats
                {(MORE.some((m) => m.id === preset) || formatId) && <Badge tone="accent">{formatId ? `#${formatId}` : PRESET_LABEL[preset]}</Badge>}
              </button>
              {showMore && (
                <div className="flex flex-col gap-3 border-t border-line p-3">
                  <div className="flex flex-wrap gap-1.5">
                    {MORE.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setPreset(m.id);
                          setFormatId(null);
                        }}
                        className={cx('h-8 rounded-md border px-3 text-small', preset === m.id ? 'border-accent bg-accent/10 text-fg' : 'border-line bg-raised text-muted hover:text-fg')}
                      >
                        {m.title}
                      </button>
                    ))}
                  </div>
                  {formats.length > 0 && !info.isPlaylist && (
                    <div className="max-h-64 overflow-auto rounded-lg border border-line">
                      <table className="w-full text-small">
                        <thead className="sticky top-0 bg-card text-left text-caption text-subtle">
                          <tr>
                            {['ID', 'Type', 'Quality', 'Codec', 'Size'].map((h) => (
                              <th key={h} className="px-3 py-2 font-medium">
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
                              <td className="px-3 py-1.5 font-mono text-muted">{f.id}</td>
                              <td className="px-3 py-1.5">{f.kind === 'audio' ? 'audio' : f.kind === 'video' ? 'video' : 'video+audio'}</td>
                              <td className="px-3 py-1.5 font-mono">{f.height ? `${f.height}p${f.fps && f.fps > 30 ? Math.round(f.fps) : ''}` : f.abr ? `${Math.round(f.abr)}k` : (f.note ?? '—')}</td>
                              <td className="px-3 py-1.5 font-mono text-subtle">{(f.vcodec ?? f.acodec ?? '').split('.')[0]}</td>
                              <td className="px-3 py-1.5 font-mono text-subtle">{formatBytes(f.filesize)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}
            </div>

            {canClip && info.duration != null && (
              <div className="flex flex-col gap-3 rounded-xl border border-line px-3 py-3">
                <Switch
                  checked={clip.on}
                  onChange={(on) => setClip((c) => ({ on, start: c.end > c.start ? c.start : 0, end: c.end > c.start ? c.end : (info.duration ?? 0) }))}
                  label="Trim Clip"
                  hint="Only the part you pick is downloaded, not the whole video"
                />
                {clip.on && <ClipTrimmer duration={info.duration} start={clip.start} end={clip.end} thumbnail={info.thumbnail} onChange={(a, b) => setClip({ on: true, start: a, end: b })} />}
              </div>
            )}

            <Switch
              checked={autoTr}
              onChange={(on) => {
                setAutoTr(on);
                setAutoTranscribe(on);
              }}
              label="Auto-transcribe after download"
              hint="Adds the saved video to the Transcript Maker queue (local Whisper)"
            />

            {info.isPlaylist && <Switch checked={playlist} onChange={setPlaylist} label="Download the whole playlist" hint="Files are numbered in playlist order" />}

            <div className="flex flex-col gap-2 border-t border-line pt-3 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={async () => {
                  const d = await pickFolder('Download folder');
                  if (d) setOutputDir(d);
                }}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1 text-left text-muted hover:text-fg"
                title="Change download folder"
              >
                <FolderOpen className="size-4 shrink-0 text-subtle" />
                <span className="selectable min-w-0 truncate font-mono text-small">{outputDir || '~/Downloads/MK-Toolbox'}</span>
                <span className="shrink-0 text-small text-accent">Change</span>
              </button>
              <Button variant="primary" size="lg" data-testid="start-download" icon={<Download className="size-4" />} disabled={!!ytMissing} onClick={() => void start()}>
                {clipping ? `Download clip (${clock(clip.end - clip.start)})` : `Download ${preset === 'format' && formatId ? `#${formatId}` : PRESET_LABEL[preset]}`}
              </Button>
            </div>
          </div>
        )}

        {!info && !inspecting && !inspectErr && queue.length === 0 && (
          <Empty icon={<Clapperboard className="size-5" />} title="Paste a link to preview the video">
            Choose the quality, trim it if you need only a part, and it is saved as an MP4 that plays everywhere.
          </Empty>
        )}

        {/* Queue */}
        {queue.length > 0 && (
          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between">
              <span className="text-body font-semibold">Downloads {active > 0 && <span className="font-normal text-subtle">· {active} in progress</span>}</span>
              {queue.some((q) => ['done', 'error', 'cancelled'].includes(q.status)) && (
                <Button size="sm" variant="ghost" onClick={() => setQueue((qs) => qs.filter((q) => !['done', 'error', 'cancelled'].includes(q.status)))}>
                  Clear finished
                </Button>
              )}
            </div>
            {queue.map((q) => (
              <QueueRow
                key={q.id}
                q={q}
                onRetry={() => void start(q)}
                onRemove={() => setQueue((qs) => qs.filter((x) => x.id !== q.id))}
                onVisualize={(path) => nav.go('reel', 'visualize', { path, title: q.title ?? q.label, url: q.url })}
                onTranscribe={(files) => {
                  const n = transcribeFiles(files);
                  if (!n) return toast.info('Nothing to transcribe: this download has no video or audio file');
                  nav.go('transcript');
                }}
                onLogin={() => {
                  setUrl(q.url);
                  setInspectErr(`${LOGIN_PREFIX}${cleanError(q.message)}`);
                  window.scrollTo({ top: 0 });
                }}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Friendly "sign in first" card with one-click browser session choices. */
function LoginPrompt({ error, current, onConnect }: { error: string; current: CookieSource; onConnect: (s: CookieSource) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-testid="login-prompt" className="animate-reveal flex flex-col gap-3 rounded-xl border border-line bg-card p-4">
      <div className="flex items-start gap-3">
        <LogIn className="mt-0.5 size-5 shrink-0 text-accent" />
        <div className="min-w-0">
          <div className="text-lead font-semibold">This link needs you to be signed in</div>
          <p className="text-body text-muted">
            {current
              ? `Your ${cookieLabel(current)} session didn't work for this link. Make sure you're signed in there, or try another browser.`
              : 'Instagram Reels and private posts only open for signed-in accounts. MK Toolbox can use the session from a browser where you are already signed in.'}
          </p>
          <p className="selectable mt-1 line-clamp-2 font-mono text-caption text-subtle">{error}</p>
        </div>
      </div>
      {!open ? (
        <Button
          variant="primary"
          size="lg"
          className="h-auto min-h-11 self-stretch py-2 text-left whitespace-normal sm:self-start"
          data-testid="connect-session"
          icon={<LogIn className="size-4" />}
          onClick={() => setOpen(true)}
        >
          Use my browser session
        </Button>
      ) : (
        <div className="flex flex-wrap gap-2">
          {COOKIE_BROWSERS.map((b) => (
            <Button key={b} size="lg" variant={current === b ? 'primary' : 'secondary'} onClick={() => onConnect(b)} data-testid={`session-${b}`}>
              {cookieLabel(b)}
            </Button>
          ))}
          <Button size="lg" variant="ghost" icon={<FileUp className="size-4" />} onClick={() => onConnect('file')}>
            Import cookies.txt
          </Button>
        </div>
      )}
    </div>
  );
}

function AndroidNotice() {
  const nav = useNav();
  return (
    <div className="flex flex-1 items-center justify-center overflow-y-auto p-4">
      <div data-testid="android-downloader" className="flex max-w-md flex-col gap-3 rounded-xl border border-line bg-card p-5">
        <Smartphone className="size-6 text-accent" />
        <div className="text-lead font-semibold">Downloading runs on the computer app</div>
        <p className="text-body text-muted">
          Saving Reels and trimming clips needs yt-dlp and ffmpeg, which Android doesn't allow apps to run. Use MK Toolbox on Windows, macOS or Linux to download, then send the MP4 to this phone with
          LocalSend.
        </p>
        <p className="text-body text-muted">Videos already on this phone open in the Reel Visualizer.</p>
        <Button variant="primary" size="lg" icon={<Film className="size-4" />} onClick={() => nav.go('reel')}>
          Open Reel Visualizer
        </Button>
      </div>
    </div>
  );
}

/** Preview image, fetched by Rust. A film icon stands in when there is none. */
function Thumb({ src, iconClass }: { src?: string | null; iconClass: string }) {
  const { url, failed } = useThumbnail(src);
  if (url) return <img data-testid="thumb" src={url} alt="" className="h-full w-full object-cover" decoding="async" />;
  if (!failed) return <Spinner className="absolute inset-0 m-auto" />;
  return <Film className={cx('absolute inset-0 m-auto text-subtle', iconClass)} />;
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

function QueueRow({
  q,
  onRetry,
  onRemove,
  onVisualize,
  onTranscribe,
  onLogin,
}: {
  q: QueueItem;
  onRetry: () => void;
  onRemove: () => void;
  onVisualize: (path: string) => void;
  onTranscribe: (files: string[]) => void;
  onLogin: () => void;
}) {
  const toast = useToast();
  const { report } = useSystem();
  const video = q.filepath && VIDEO_FILE.test(q.filepath) ? q.filepath : null;
  const media = [...(q.files ?? []), ...(q.filepath ? [q.filepath] : [])].filter((f) => MEDIA_EXT.test(f));
  const running = q.status === 'starting' || q.status === 'downloading' || q.status === 'processing';
  const pct = q.percent ?? 0;
  const sendLocal = async () => {
    try {
      await api.launchLocalSend();
      if (q.filepath) await revealPath(q.filepath);
      toast.ok('LocalSend is open. Drag the file from the folder into it, or pick it there.');
    } catch (e) {
      toast.error(`${errMsg(e).split('.')[0]}. Install it with: ${INSTALL.localsend[installOs(report?.os)]}`);
    }
  };
  return (
    <div data-testid="queue-row" className="flex flex-col gap-3 rounded-xl border border-line bg-card p-3 sm:flex-row">
      <div className="flex min-w-0 flex-1 gap-3">
        <div className="relative aspect-video w-24 shrink-0 overflow-hidden rounded-md bg-black sm:w-28">
          <Thumb src={q.thumbnail} iconClass="size-5" />
        </div>
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-1.5">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate text-body font-medium" title={q.title ?? q.label}>
              {q.title ?? q.label}
            </span>
            <Badge>{q.section ? `Clip · ${PRESET_LABEL[q.preset]}` : PRESET_LABEL[q.preset]}</Badge>
            {q.playlist && <Badge tone="accent">Playlist{q.item ? ` ${q.item}` : ''}</Badge>}
          </div>
          {running && (
            <>
              <Progress value={pct} indeterminate={q.status === 'starting' || q.status === 'processing'} />
              <div className="flex flex-wrap gap-x-4 font-mono text-caption text-subtle">
                <span className="text-fg">
                  {q.status === 'processing' ? (q.message && !q.message.startsWith('[') ? q.message : 'Finishing up…') : q.status === 'starting' ? 'Starting…' : `${pct.toFixed(1)}%`}
                </span>
                {q.status === 'downloading' && (
                  <>
                    <span>{formatSpeed(q.speed)}</span>
                    <span>{q.eta != null ? `${formatDuration(q.eta)} left` : ''}</span>
                    <span>
                      {formatBytes(q.downloaded)} / {formatBytes(q.total)}
                    </span>
                  </>
                )}
              </div>
            </>
          )}
          {q.status === 'done' && (
            <div className="flex min-w-0 items-center gap-1.5 text-small text-ok">
              <CheckCircle2 className="size-3.5 shrink-0" /> Saved{q.files && q.files.length > 1 ? ` · ${q.files.length} files` : ''}
              {q.filepath && <span className="selectable truncate font-mono text-caption text-subtle">{q.filepath}</span>}
            </div>
          )}
          {q.status === 'error' && <div className="selectable line-clamp-2 font-mono text-small text-err">{cleanError(q.message)}</div>}
          {q.status === 'cancelled' && <div className="text-small text-subtle">Cancelled</div>}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
        {running && (
          <Button size="sm" variant="danger" icon={<Ban className="size-3.5" />} onClick={() => cancelTask(q.id)}>
            Cancel
          </Button>
        )}
        {q.status === 'done' && (
          <>
            {q.filepath && (
              <Button size="sm" icon={<ExternalLink className="size-3.5" />} onClick={() => void api.openPath(q.filepath!).catch((e) => toast.error(errMsg(e)))}>
                Open File
              </Button>
            )}
            <Button size="sm" variant="ghost" icon={<Send className="size-3.5" />} onClick={() => void sendLocal()}>
              Send via LocalSend
            </Button>
            <Button size="sm" variant="ghost" icon={<FolderOpen className="size-3.5" />} onClick={() => void revealPath(q.filepath ?? q.outputDir)}>
              Show in Folder
            </Button>
            {video && (
              <Button size="sm" variant="ghost" icon={<Clapperboard className="size-3.5" />} onClick={() => onVisualize(video)}>
                Play
              </Button>
            )}
            {media.length > 0 && (
              <Button size="sm" variant="ghost" data-testid="transcribe-download" icon={<Wand2 className="size-3.5" />} onClick={() => onTranscribe(media)}>
                Transcribe
              </Button>
            )}
          </>
        )}
        {q.status === 'error' && isLoginWall(q.message) && (
          <Button size="sm" variant="primary" icon={<LogIn className="size-3.5" />} onClick={onLogin}>
            Connect session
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
