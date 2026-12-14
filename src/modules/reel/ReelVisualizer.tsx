// Reel & Video Visualizer: paste one or many Reel / video URLs (desktop,
// through yt-dlp) or pick local videos (everywhere, including the Android
// gallery). Each video gets a speed-controlled player, a storyboard frame
// strip, a synced clickable transcript with search, exports (.md / .srt) and
// a structured "AI digest" prompt for Gemini / Claude.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import {
  AlertTriangle,
  Captions,
  ClipboardCopy,
  Clapperboard,
  Cpu,
  Download,
  FileText,
  Film,
  FolderOpen,
  ImagePlus,
  Link2,
  ListVideo,
  Monitor,
  RefreshCw,
  Repeat,
  Search,
  Sparkles,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { Badge, Button, CopyButton, cx, Empty, IconButton, Progress, Segmented, Spinner, Switch, ToolHeader, useToast } from '../../components/ui';
import { ShareButton } from '../../components/Share';
import { buildDigest, clock, cueAt, parseCaptions, toMarkdown, toSrt, toTimestampedText, type Cue } from '../../lib/captions';
import { desktopProcesses, useCapabilities } from '../../lib/capabilities';
import { errMsg, formatBytes } from '../../lib/format';
import { useInbox } from '../../lib/inbox';
import { useIntent } from '../../lib/nav';
import { extractUrls, siteOf } from '../../lib/sites';
import { INSTALL_WHISPER, installOs } from './whisper';
import { baseName, copyText, fileToTempPath, invoke, isTauri, onEvent, safeFileName, saveBytes, stripExt } from '../../lib/tauri';

type Status = 'queued' | 'fetching' | 'ready' | 'error';
type TranscriptSource = 'captions' | 'whisper' | 'embedded' | 'imported';

interface Frame {
  t: number;
  src: string;
}

interface Reel {
  id: string;
  title: string;
  url?: string;
  platform?: string;
  /** Playable source: blob: (picked file) or asset: (desktop path). */
  src?: string;
  /** Real file path on desktop (ffmpeg / whisper need one). */
  path?: string;
  file?: File;
  status: Status;
  progress?: number | null;
  message?: string;
  uploader?: string;
  duration?: number;
  description?: string;
  cues: Cue[];
  source?: TranscriptSource;
  frames: Frame[];
  framesBusy?: boolean;
  transcribing?: boolean;
}

interface DlEvent {
  id: string;
  status: 'starting' | 'downloading' | 'processing' | 'done' | 'error' | 'cancelled';
  percent: number | null;
  message: string | null;
}

interface ReelAssets {
  video: string | null;
  subtitles: { lang: string; path: string; text: string }[];
  info: { title?: string; uploader?: string; duration?: number; webpageUrl?: string; extractor?: string; description?: string } | null;
}

interface WhisperStatus {
  engine: string | null;
  binary: string | null;
  needsModel: boolean;
  models: string[];
  availableModels: [string, number][];
  modelsDir: string;
  ffmpeg: boolean;
}

const SPEEDS = ['1', '1.25', '1.5', '2'] as const;
type Speed = (typeof SPEEDS)[number];
const FRAME_COUNT = 12;
const VIDEO_RE = /\.(mp4|webm|mov|m4v|mkv|3gp|ogv)$/i;
const SUB_RE = /\.(srt|vtt)$/i;

let seq = 0;
const newId = () => `reel-${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Sample frames in the WebView: works for picked files on every platform (no ffmpeg). */
async function sampleFrames(src: string, times: number[], width = 320): Promise<Frame[]> {
  const v = document.createElement('video');
  v.muted = true;
  v.preload = 'auto';
  v.playsInline = true;
  v.src = src;
  await new Promise<void>((res, rej) => {
    v.onloadeddata = () => res();
    v.onerror = () => rej(new Error('This video format cannot be decoded here'));
  });
  const ratio = v.videoHeight / Math.max(1, v.videoWidth);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.max(1, Math.round(width * ratio));
  const ctx = canvas.getContext('2d')!;
  const out: Frame[] = [];
  for (const t of times) {
    await new Promise<void>((res) => {
      const done = () => {
        v.removeEventListener('seeked', done);
        res();
      };
      v.addEventListener('seeked', done);
      v.currentTime = t;
      window.setTimeout(done, 3000);
    });
    ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
    out.push({ t, src: canvas.toDataURL('image/jpeg', 0.72) });
  }
  v.removeAttribute('src');
  v.load();
  canvas.width = canvas.height = 0;
  return out;
}

const frameTimes = (duration: number, n = FRAME_COUNT) => Array.from({ length: n }, (_, i) => Math.max(0, Math.min(duration - 0.1, (duration * (i + 0.5)) / n)));

export default function ReelVisualizer() {
  const toast = useToast();
  const caps = useCapabilities();
  const intent = useIntent('reel');
  const [reels, setReels] = useState<Reel[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [urlText, setUrlText] = useState('');
  const waiters = useRef(new Map<string, (e: DlEvent) => void>());
  const reelsRef = useRef(reels);
  reelsRef.current = reels;
  const canFetch = desktopProcesses && (caps?.supportsYtDlp ?? true);

  const patch = useCallback((id: string, p: Partial<Reel> | ((r: Reel) => Partial<Reel>)) => {
    setReels((rs) => rs.map((r) => (r.id === id ? { ...r, ...(typeof p === 'function' ? p(r) : p) } : r)));
  }, []);

  // yt-dlp progress for reel downloads (ids start with "reel-").
  useEffect(() => {
    if (!isTauri) return;
    const un = onEvent<DlEvent>('download-progress', (e) => {
      if (!e.id.startsWith('reel-')) return;
      patch(e.id, { progress: e.status === 'downloading' ? e.percent : null, message: e.status === 'processing' ? 'Merging audio and video…' : undefined });
      if (e.status === 'done' || e.status === 'error' || e.status === 'cancelled') {
        waiters.current.get(e.id)?.(e);
        waiters.current.delete(e.id);
      }
    });
    return () => void un.then((f) => f());
  }, [patch]);

  // Revoke object URLs when the module unmounts.
  useEffect(() => () => reelsRef.current.forEach((r) => r.src?.startsWith('blob:') && URL.revokeObjectURL(r.src)), []);

  const fetchOne = useCallback(
    async (reel: Reel) => {
      patch(reel.id, { status: 'fetching', progress: null, message: 'Fetching video and captions…' });
      try {
        const dir = await invoke<string>('reel_cache_dir', { id: reel.id });
        const finished = new Promise<DlEvent>((res) => waiters.current.set(reel.id, res));
        await invoke('start_download', {
          req: {
            id: reel.id,
            url: reel.url,
            preset: 'reel',
            outputDir: dir,
            playlist: false,
            formatId: null,
            sectionStart: null,
            sectionEnd: null,
            cookiesBrowser: localStorage.getItem('mk.media.cookies') || null,
          },
        });
        const ev = await finished;
        if (ev.status !== 'done') throw new Error(ev.message || 'Download failed');
        const a = await invoke<ReelAssets>('reel_collect', { dir });
        if (!a.video) throw new Error('yt-dlp finished without a playable video');
        const sub = a.subtitles[0];
        patch(reel.id, {
          status: 'ready',
          progress: null,
          message: undefined,
          path: a.video,
          src: convertFileSrc(a.video),
          title: a.info?.title || reel.title,
          uploader: a.info?.uploader,
          duration: a.info?.duration,
          description: a.info?.description,
          platform: a.info?.extractor && a.info.extractor !== 'Generic' ? a.info.extractor : reel.platform,
          url: a.info?.webpageUrl || reel.url,
          cues: sub ? parseCaptions(sub.text) : [],
          source: sub ? 'captions' : undefined,
        });
      } catch (e) {
        waiters.current.delete(reel.id);
        patch(reel.id, { status: 'error', progress: null, message: errMsg(e) });
      }
    },
    [patch],
  );

  const addUrls = useCallback(
    async (text: string) => {
      const urls = extractUrls(text);
      if (!urls.length) return toast.error('Paste one or more links that start with http(s)://');
      if (!canFetch) return toast.error('Fetching from links needs the desktop app (yt-dlp). On this device, pick a video file instead.');
      const fresh: Reel[] = urls.map((url) => ({ id: newId(), title: url, url, platform: siteOf(url).label, status: 'queued', cues: [], frames: [] }));
      setReels((rs) => [...rs, ...fresh]);
      setActiveId((a) => a ?? fresh[0].id);
      setUrlText('');
      // Two at a time: fast for batches without hammering the site.
      let next = 0;
      const worker = async () => {
        while (next < fresh.length) await fetchOne(fresh[next++]);
      };
      await Promise.all([worker(), worker()]);
    },
    [canFetch, fetchOne, toast],
  );

  const addFiles = useCallback(
    (files: File[]) => {
      const videos = files.filter((f) => f.type.startsWith('video/') || VIDEO_RE.test(f.name));
      const subs = files.filter((f) => SUB_RE.test(f.name));
      const fresh: Reel[] = videos.map((file) => ({
        id: newId(),
        title: stripExt(file.name),
        file,
        src: URL.createObjectURL(file),
        platform: 'Local file',
        status: 'ready',
        cues: [],
        frames: [],
      }));
      setReels((rs) => [...rs, ...fresh]);
      if (fresh.length) setActiveId(fresh[0].id);
      // Caption files attach to the video with the same name, else to the active one.
      for (const sf of subs) {
        void sf.text().then((text) => {
          const cues = parseCaptions(text);
          if (!cues.length) return toast.error(`${sf.name} has no readable captions`);
          const stem = stripExt(sf.name).replace(/\.[a-z]{2}(-[A-Za-z]+)?$/, '');
          setReels((rs) => {
            const target = rs.find((r) => r.title === stem) ?? rs.find((r) => r.id === (fresh[0]?.id ?? activeId)) ?? rs[rs.length - 1];
            return target ? rs.map((r) => (r.id === target.id ? { ...r, cues, source: 'imported' } : r)) : rs;
          });
        });
      }
      if (!videos.length && !subs.length) toast.error('Pick a video (.mp4, .webm, .mov) or a caption file (.srt, .vtt)');
    },
    [activeId, toast],
  );

  const addPath = useCallback((path: string, title?: string, url?: string) => {
    const id = newId();
    setReels((rs) => [...rs, { id, title: title || stripExt(baseName(path)), path, src: convertFileSrc(path), url, platform: url ? siteOf(url).label : 'Local file', status: 'ready', cues: [], frames: [] }]);
    setActiveId(id);
  }, []);

  useInbox('reel', addFiles);

  useEffect(() => {
    if (!intent) return;
    const { path, url, title } = intent.data;
    if (path && isTauri) addPath(path, title, url);
    else if (url) {
      setUrlText(url);
      if (canFetch) void addUrls(url);
    }
    // Once per navigation.
  }, [intent?.seq]);

  const remove = (id: string) => {
    const r = reels.find((x) => x.id === id);
    if (r?.src?.startsWith('blob:')) URL.revokeObjectURL(r.src);
    setReels((rs) => rs.filter((x) => x.id !== id));
    if (activeId === id) setActiveId(reels.find((x) => x.id !== id)?.id ?? null);
  };

  const active = reels.find((r) => r.id === activeId) ?? null;
  const digestable = reels.filter((r) => r.status === 'ready');

  const copyDigest = async () => {
    const list = digestable.length ? digestable : reels;
    if (!list.length) return;
    await copyText(buildDigest(list.map((r) => ({ title: r.title, url: r.url, platform: r.platform, uploader: r.uploader, duration: r.duration, description: r.description, cues: r.cues }))));
    const missing = list.filter((r) => !r.cues.length).length;
    toast.ok(`AI digest copied (${list.length} ${list.length === 1 ? 'video' : 'videos'}). Paste it into Gemini or Claude.${missing ? ` ${missing} without transcript.` : ''}`);
  };

  return (
    <>
      <ToolHeader
        title="Reel Visualizer"
        description="Play Reels and videos with speed control, see a storyboard, read a synced transcript and copy an AI-ready digest. Transcripts stay on this device."
        actions={
          reels.length > 0 && (
            <Button size="sm" variant="primary" icon={<Sparkles className="size-3.5" />} onClick={() => void copyDigest()} data-testid="copy-digest">
              Copy AI Summary Digest{reels.length > 1 ? ` (${digestable.length || reels.length})` : ''}
            </Button>
          )
        }
      />
      <div className="@container flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto @4xl:flex-row @4xl:overflow-hidden">
          <aside className="flex shrink-0 flex-col gap-4 border-line bg-sunken p-4 @max-4xl:border-b @4xl:w-[300px] @4xl:overflow-y-auto @4xl:border-r">
            <Sources canFetch={canFetch} urlText={urlText} setUrlText={setUrlText} onUrls={(t) => void addUrls(t)} onFiles={addFiles} />
            {reels.length > 0 && <ReelList reels={reels} activeId={activeId} onPick={setActiveId} onRemove={remove} onRetry={(r) => void fetchOne(r)} />}
          </aside>
          <section className={cx('min-w-0 flex-1 @4xl:overflow-y-auto', active && '@max-4xl:order-first @max-4xl:border-b @max-4xl:border-line')}>
            {active ? (
              <Workspace key={active.id} reel={active} patch={patch} />
            ) : (
              <div className="flex h-full min-h-[320px] items-center justify-center p-6">
                <Empty icon={<Clapperboard className="size-6" />} title="No video yet">
                  {canFetch ? 'Paste Reel or video links on the left (one per line), or pick video files.' : 'Pick a video from your gallery or files. Link fetching runs in the desktop app.'}
                </Empty>
              </div>
            )}
          </section>
        </div>
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Sources

function Sources({ canFetch, urlText, setUrlText, onUrls, onFiles }: { canFetch: boolean; urlText: string; setUrlText: (v: string) => void; onUrls: (t: string) => void; onFiles: (f: File[]) => void }) {
  const pick = useRef<HTMLInputElement>(null);
  const subs = useRef<HTMLInputElement>(null);
  const n = extractUrls(urlText).length;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="label flex items-center gap-1.5">
            <Link2 className="size-3" /> Links
          </span>
          {!canFetch && (
            <Badge tone="warn" className="gap-1">
              <Monitor className="size-3" /> Desktop Only
            </Badge>
          )}
        </div>
        <textarea
          data-testid="reel-urls"
          className="input min-h-[84px] resize-y py-2 font-mono text-[12px] leading-relaxed"
          placeholder={'https://www.instagram.com/reel/…\nhttps://youtu.be/…\nOne link per line for a batch'}
          value={urlText}
          onChange={(e) => setUrlText(e.target.value)}
          disabled={!canFetch}
          spellCheck={false}
        />
        <Button variant="primary" icon={<Download className="size-4" />} disabled={!canFetch || !n} onClick={() => onUrls(urlText)}>
          {n > 1 ? `Fetch ${n} videos` : 'Fetch video + captions'}
        </Button>
        {!canFetch && <p className="text-[11.5px] text-subtle">Downloading from links uses yt-dlp in the desktop app. Local videos work here.</p>}
      </div>
      <div className="flex flex-col gap-2">
        <span className="label flex items-center gap-1.5">
          <Film className="size-3" /> Local videos
        </span>
        <Button size="lg" icon={<ImagePlus className="size-4" />} onClick={() => pick.current?.click()} data-testid="reel-pick">
          Pick videos
        </Button>
        <Button icon={<Captions className="size-4" />} onClick={() => subs.current?.click()}>
          Add caption file (.srt / .vtt)
        </Button>
        <input ref={pick} type="file" accept="video/*,.mkv,.srt,.vtt" multiple hidden data-testid="reel-file" onChange={(e) => (e.target.files?.length ? onFiles(Array.from(e.target.files)) : undefined, (e.target.value = ''))} />
        <input ref={subs} type="file" accept=".srt,.vtt,text/vtt" multiple hidden data-testid="reel-subs" onChange={(e) => (e.target.files?.length ? onFiles(Array.from(e.target.files)) : undefined, (e.target.value = ''))} />
      </div>
    </div>
  );
}

function ReelList({ reels, activeId, onPick, onRemove, onRetry }: { reels: Reel[]; activeId: string | null; onPick: (id: string) => void; onRemove: (id: string) => void; onRetry: (r: Reel) => void }) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="label flex items-center gap-1.5">
        <ListVideo className="size-3" /> Videos · {reels.length}
      </span>
      {reels.map((r) => (
        <div
          key={r.id}
          role="button"
          tabIndex={0}
          onClick={() => onPick(r.id)}
          onKeyDown={(e) => e.key === 'Enter' && onPick(r.id)}
          className={cx('group flex min-h-12 items-center gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors', r.id === activeId ? 'border-accent/40 bg-accent/[0.08]' : 'border-line bg-panel hover:border-line-strong')}
        >
          <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-md bg-black/40">
            {r.frames[0] ? <img src={r.frames[Math.min(2, r.frames.length - 1)].src} alt="" className="h-full w-full object-cover" /> : r.status === 'fetching' || r.status === 'queued' ? <Spinner className="size-3.5" /> : <Film className="size-3.5 text-subtle" />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px] font-medium">{r.title}</span>
            <span className="block truncate text-[11px] text-subtle">
              {r.status === 'fetching' ? (r.progress != null ? `${r.progress.toFixed(0)}% · downloading` : (r.message ?? 'Fetching…')) : r.status === 'queued' ? 'Queued' : r.status === 'error' ? 'Failed' : [r.platform, r.duration ? clock(r.duration) : null, r.cues.length ? 'transcript' : null].filter(Boolean).join(' · ')}
            </span>
            {r.status === 'fetching' && <Progress className="mt-1" value={r.progress ?? 0} indeterminate={r.progress == null} />}
          </span>
          {r.status === 'error' && (
            <IconButton label="Retry" onClick={(e) => (e.stopPropagation(), onRetry(r))}>
              <RefreshCw className="size-3.5" />
            </IconButton>
          )}
          <IconButton label="Remove" onClick={(e) => (e.stopPropagation(), onRemove(r.id))}>
            <X className="size-3.5" />
          </IconButton>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- Workspace

function Workspace({ reel, patch }: { reel: Reel; patch: (id: string, p: Partial<Reel> | ((r: Reel) => Partial<Reel>)) => void }) {
  const toast = useToast();
  const video = useRef<HTMLVideoElement>(null);
  const [speed, setSpeed] = useState<Speed>('1');
  const [loop, setLoop] = useState(false);
  const [time, setTime] = useState(0);

  useEffect(() => {
    if (video.current) video.current.playbackRate = Number(speed);
  }, [speed, reel.src]);

  const seek = (t: number) => {
    const v = video.current;
    if (!v) return;
    v.currentTime = t;
    void v.play().catch(() => {});
  };

  const makeFrames = useCallback(
    async (duration: number) => {
      if (!reel.src || reel.framesBusy) return;
      patch(reel.id, { framesBusy: true });
      const times = frameTimes(duration);
      try {
        let frames: Frame[];
        if (reel.path && desktopProcesses) {
          const paths = await invoke<string[]>('reel_frames', { id: reel.id, path: reel.path, times });
          frames = paths.map((p, i) => ({ t: times[i] ?? 0, src: `${convertFileSrc(p)}?v=${Date.now()}` }));
        } else frames = await sampleFrames(reel.src, times);
        patch(reel.id, { frames, framesBusy: false });
      } catch (e) {
        patch(reel.id, { framesBusy: false });
        toast.error(`Storyboard: ${errMsg(e)}`);
      }
    },
    [reel.id, reel.src, reel.path, reel.framesBusy, patch, toast],
  );

  if (reel.status !== 'ready') {
    return (
      <div className="flex flex-col gap-4 p-4 md:p-6">
        <Header reel={reel} />
        {reel.status === 'error' ? (
          <div className="selectable flex items-start gap-2 rounded-xl border border-err/25 bg-err/[0.06] p-3.5 font-mono text-[12px] text-err">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 break-words">{reel.message}</span>
          </div>
        ) : (
          <div className="flex flex-col gap-2 rounded-xl border border-line bg-panel p-4">
            <span className="text-[12.5px] text-muted">{reel.status === 'queued' ? 'Waiting for the previous video…' : (reel.message ?? 'Fetching…')}</span>
            <Progress value={reel.progress ?? 0} indeterminate={reel.progress == null} />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="@container flex flex-col gap-4 p-4 md:p-6">
      <Header reel={reel} />
      <div className="grid min-w-0 gap-4 @3xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-3">
          <div className="overflow-hidden rounded-xl border border-line bg-black">
            <video
              ref={video}
              data-testid="reel-video"
              src={reel.src}
              controls
              playsInline
              preload="metadata"
              loop={loop}
              className="mx-auto block max-h-[min(62vh,560px)] w-full object-contain"
              onLoadedMetadata={(e) => {
                const d = e.currentTarget.duration;
                e.currentTarget.playbackRate = Number(speed);
                if (Number.isFinite(d) && d > 0) {
                  if (!reel.duration) patch(reel.id, { duration: d });
                  if (!reel.frames.length) void makeFrames(d);
                }
              }}
              onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented<Speed> size="sm" value={speed} onChange={setSpeed} options={SPEEDS.map((s) => ({ value: s, label: `${s}x` }))} />
            <label className="flex items-center gap-2 text-[12.5px] text-muted">
              <Repeat className="size-3.5" />
              <Switch checked={loop} onChange={setLoop} label="Loop" />
            </label>
          </div>
          <Storyboard reel={reel} time={time} onSeek={seek} onRegenerate={() => reel.duration && void makeFrames(reel.duration)} />
        </div>
        <TranscriptPanel reel={reel} time={time} onSeek={seek} patch={patch} />
      </div>
    </div>
  );
}

function Header({ reel }: { reel: Reel }) {
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <h2 className="selectable line-clamp-2 text-[16px] leading-snug font-semibold tracking-tight break-words">{reel.title}</h2>
      <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
        {reel.platform && <Badge>{reel.platform}</Badge>}
        {reel.uploader && <span>{reel.uploader}</span>}
        {reel.duration ? <span className="font-mono text-subtle">· {clock(reel.duration)}</span> : null}
        {reel.file && <span className="font-mono text-subtle">· {formatBytes(reel.file.size)}</span>}
        {reel.url && (
          <a href={reel.url} target="_blank" rel="noreferrer" className="touch-exempt max-w-full truncate font-mono text-[11px] text-accent hover:underline">
            {reel.url}
          </a>
        )}
      </div>
    </div>
  );
}

function Storyboard({ reel, time, onSeek, onRegenerate }: { reel: Reel; time: number; onSeek: (t: number) => void; onRegenerate: () => void }) {
  const current = reel.frames.reduce((best, f, i) => (f.t <= time + 0.01 ? i : best), -1);
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-panel p-3">
      <div className="flex items-center justify-between">
        <span className="label">Storyboard</span>
        {reel.framesBusy ? (
          <span className="flex items-center gap-1.5 text-[11.5px] text-subtle">
            <Spinner className="size-3" /> Sampling frames…
          </span>
        ) : (
          reel.duration && (
            <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3" />} onClick={onRegenerate}>
              Refresh
            </Button>
          )
        )}
      </div>
      <div data-testid="storyboard" className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {reel.frames.length
          ? reel.frames.map((f, i) => (
              <button
                key={f.src}
                type="button"
                onClick={() => onSeek(f.t)}
                className={cx('touch-exempt group relative h-[72px] shrink-0 overflow-hidden rounded-md border bg-black transition-all', i === current ? 'border-accent ring-2 ring-accent/30' : 'border-line hover:border-line-strong')}
                title={`Jump to ${clock(f.t)}`}
              >
                <img src={f.src} alt={`Frame at ${clock(f.t)}`} className="h-full w-auto max-w-[140px] object-cover" draggable={false} />
                <span className="absolute right-1 bottom-1 rounded bg-black/75 px-1 font-mono text-[10px] text-white">{clock(f.t)}</span>
              </button>
            ))
          : Array.from({ length: 6 }, (_, i) => <span key={i} className="h-[72px] w-[96px] shrink-0 animate-pulse rounded-md bg-ink/[0.05]" />)}
      </div>
    </div>
  );
}

// --------------------------------------------------------------- Transcript

function highlight(text: string, q: string): ReactNode {
  if (!q) return text;
  const re = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig');
  return text.split(re).map((part, i) => (i % 2 ? <mark key={i} className="rounded bg-accent/25 px-0.5 text-fg">{part}</mark> : part));
}

function TranscriptPanel({ reel, time, onSeek, patch }: { reel: Reel; time: number; onSeek: (t: number) => void; patch: (id: string, p: Partial<Reel>) => void }) {
  const toast = useToast();
  const [q, setQ] = useState('');
  const [follow, setFollow] = useState(true);
  const list = useRef<HTMLDivElement>(null);
  const activeIdx = cueAt(reel.cues, time);
  const query = q.trim().toLowerCase();
  const shown = useMemo(() => reel.cues.map((c, i) => ({ c, i })).filter(({ c }) => !query || c.text.toLowerCase().includes(query)), [reel.cues, query]);

  useEffect(() => {
    if (!follow || query || activeIdx < 0) return;
    const box = list.current;
    const el = box?.querySelector<HTMLElement>(`[data-cue="${activeIdx}"]`);
    if (!box || !el) return;
    const top = el.offsetTop - box.clientHeight / 3;
    if (Math.abs(box.scrollTop - top) > 24) box.scrollTo({ top, behavior: 'smooth' });
  }, [activeIdx, follow, query]);

  const base = safeFileName(reel.title).slice(0, 80) || 'transcript';
  const digestSrc = { title: reel.title, url: reel.url, platform: reel.platform, uploader: reel.uploader, duration: reel.duration, description: reel.description, cues: reel.cues };

  const exportFile = async (kind: 'md' | 'srt') => {
    const text = kind === 'md' ? toMarkdown(digestSrc) : toSrt(reel.cues);
    const p = await saveBytes(`${base}.${kind}`, text, [{ name: kind === 'md' ? 'Markdown' : 'SubRip', extensions: [kind] }]);
    if (p) toast.ok(`Saved ${baseName(p)}`);
  };

  return (
    <div className="flex min-h-[360px] min-w-0 flex-col overflow-hidden rounded-xl border border-line bg-panel @3xl:max-h-[calc(100vh-220px)]">
      <div className="flex flex-col gap-2 border-b border-line p-3">
        <div className="flex items-center justify-between gap-2">
          <span className="label flex items-center gap-1.5">
            <FileText className="size-3" /> Transcript
            {reel.source && <Badge className="normal-case">{reel.source === 'captions' ? 'Captions' : reel.source === 'whisper' ? 'Whisper (offline)' : reel.source === 'embedded' ? 'Embedded' : 'Imported'}</Badge>}
          </span>
          {reel.cues.length > 0 && <span className="font-mono text-[11px] text-subtle">{reel.cues.length} lines</span>}
        </div>
        {reel.cues.length > 0 && (
          <div className="relative">
            <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-subtle" />
            <input data-testid="transcript-search" className="input h-9 pl-8 text-[12.5px]" placeholder="Search transcript…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        )}
      </div>

      {reel.cues.length ? (
        <>
          <div ref={list} data-testid="transcript" className="relative min-h-0 flex-1 overflow-y-auto p-1.5" onWheel={() => setFollow(false)} onTouchMove={() => setFollow(false)}>
            {shown.length === 0 && <div className="p-4 text-center text-[12px] text-subtle">No line contains “{q}”.</div>}
            {shown.map(({ c, i }) => (
              <button
                key={i}
                type="button"
                data-cue={i}
                onClick={() => {
                  setFollow(true);
                  onSeek(c.start);
                }}
                className={cx('touch-exempt flex w-full gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] leading-relaxed transition-colors', i === activeIdx ? 'bg-accent/[0.12] text-fg' : 'text-muted hover:bg-ink/[0.04] hover:text-fg')}
              >
                <span className={cx('mt-px shrink-0 font-mono text-[11px] tabular-nums', i === activeIdx ? 'text-accent' : 'text-subtle')}>{clock(c.start)}</span>
                <span className="min-w-0 break-words">{highlight(c.text, q.trim())}</span>
              </button>
            ))}
          </div>
          {!follow && !query && (
            <button type="button" onClick={() => setFollow(true)} className="touch-exempt border-t border-line py-1.5 text-[11.5px] text-accent hover:bg-accent/5">
              Follow playback
            </button>
          )}
          <div className="flex flex-wrap gap-1.5 border-t border-line p-2.5">
            <CopyButton text={toTimestampedText(reel.cues)} label="Copy Transcript" />
            <Button size="sm" icon={<Download className="size-3.5" />} onClick={() => void exportFile('md')}>
              .md
            </Button>
            <Button size="sm" icon={<Download className="size-3.5" />} onClick={() => void exportFile('srt')}>
              .srt
            </Button>
            <Button
              size="sm"
              icon={<ClipboardCopy className="size-3.5" />}
              onClick={async () => {
                await copyText(buildDigest([digestSrc]));
                toast.ok('AI digest copied: paste it into Gemini or Claude');
              }}
            >
              AI Digest
            </Button>
            <ShareButton size="sm" label="Share .md" file={async () => ({ name: `${base}.md`, data: toMarkdown(digestSrc), type: 'text/markdown' })} />
          </div>
        </>
      ) : (
        <NoTranscript reel={reel} patch={patch} />
      )}
    </div>
  );
}

function NoTranscript({ reel, patch }: { reel: Reel; patch: (id: string, p: Partial<Reel>) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<'embedded' | 'whisper' | null>(null);
  const subs = useRef<HTMLInputElement>(null);

  /** ffmpeg / whisper need a real path: picked files are streamed to $TEMP first. */
  const ensurePath = async (): Promise<string> => {
    if (reel.path) return reel.path;
    if (!reel.file) throw new Error('No local file for this video');
    const p = await fileToTempPath(reel.file);
    patch(reel.id, { path: p });
    return p;
  };

  const embedded = async () => {
    setBusy('embedded');
    try {
      const vtt = await invoke<string>('extract_embedded_subs', { path: await ensurePath() });
      const cues = parseCaptions(vtt);
      if (!cues.length) throw new Error('The subtitle track is empty');
      patch(reel.id, { cues, source: 'embedded' });
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const whisper = async () => {
    setBusy('whisper');
    patch(reel.id, { transcribing: true });
    try {
      const res = await invoke<{ engine: string; srt: string }>('transcribe_media', { req: { id: `${reel.id}-stt`, path: await ensurePath(), model: null, language: null } });
      const cues = parseCaptions(res.srt);
      if (!cues.length) throw new Error('No speech was recognised');
      patch(reel.id, { cues, source: 'whisper', transcribing: false });
      toast.ok(`Transcribed offline with ${res.engine}`);
    } catch (e) {
      patch(reel.id, { transcribing: false });
      toast.error(`Transcription failed: ${errMsg(e)}`);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
      <p className="text-[12.5px] text-muted">{reel.url ? 'This video has no captions on the site.' : 'Local videos need a transcript source.'} Pick one:</p>
      {desktopProcesses ? (
        <>
          <WhisperSetup busy={busy === 'whisper'} onTranscribe={() => void whisper()} />
          <Button icon={<Captions className="size-4" />} loading={busy === 'embedded'} disabled={!!busy} onClick={() => void embedded()}>
            Find captions inside the file
          </Button>
        </>
      ) : (
        <div className="flex items-start gap-2 rounded-lg border border-line bg-panel-2 p-3 text-[12px] text-muted">
          <Cpu className="mt-0.5 size-4 shrink-0 text-accent" />
          <span>
            <Badge tone="warn" className="mr-1">
              Desktop Only
            </Badge>
            Offline speech-to-text (Whisper) runs in the desktop app. Here you can import the video's caption file.
          </span>
        </div>
      )}
      <Button icon={<Upload className="size-4" />} disabled={!!busy} onClick={() => subs.current?.click()}>
        Import .srt / .vtt
      </Button>
      <input
        ref={subs}
        type="file"
        accept=".srt,.vtt,text/vtt"
        hidden
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          const cues = parseCaptions(await f.text());
          if (!cues.length) return toast.error(`${f.name} has no readable captions`);
          patch(reel.id, { cues, source: 'imported' });
        }}
      />
    </div>
  );
}

// ------------------------------------------------------- Whisper setup helper

function WhisperSetup({ busy, onTranscribe }: { busy: boolean; onTranscribe: () => void }) {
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
      <Button variant="primary" icon={<Wand2 className="size-4" />} loading={busy} disabled={!ready || busy} onClick={onTranscribe}>
        {busy ? 'Transcribing on this device…' : 'Generate transcript'}
      </Button>
      {st.modelsDir && st.engine === 'whisper.cpp' && (
        <span className="flex items-center gap-1 truncate font-mono text-[10.5px] text-subtle" title={st.modelsDir}>
          <FolderOpen className="size-3 shrink-0" /> {st.modelsDir}
        </span>
      )}
    </div>
  );
}
