import { useEffect, useMemo, useRef, useState } from 'react';
import { Ban, Check, ChevronDown, Copy, Download, FileAudio, FileText, FileVideo, ListPlus, RotateCw, Trash2, X } from 'lucide-react';
import { Badge, Button, cx, Dropzone, IconButton, Progress, Segmented, Switch, ToolHeader, useToast } from '../../components/ui';
import { WhisperSetup } from '../../components/WhisperSetup';
import { clock, toSrt } from '../../lib/captions';
import { copyText, isTauri, pickFiles, saveBytes } from '../../lib/tauri';
import { errMsg, formatBytes, formatDuration } from '../../lib/format';
import { useInbox } from '../../lib/inbox';
import { modelFor, useWhisper } from '../../lib/whisper';
import { cancelJob, clearFinished, enqueue, MEDIA_EXT, plainText, removeJob, retryJob, setPrefs, stem, useJobs, usePrefs, type Language, type Quality, type TranscriptJob } from '../../lib/transcripts';

const AUDIO = /\.(mp3|m4a|aac|wav|flac|ogg|opus)$/i;
const ACCEPT = '.mp4,.mov,.mkv,.webm,.m4v,.mp3,.m4a,.aac,.wav,.flac,.ogg,.opus,video/*,audio/*';

const STATUS_LABEL: Record<TranscriptJob['status'], string> = { queued: 'Queued', processing: 'Working', done: 'Done', error: 'Failed' };

const LANG_NAME: Record<string, string> = { en: 'English', hi: 'Hindi' };

/** One line for what a processing job is doing right now. */
function stageText(j: TranscriptJob): string {
  switch (j.stage) {
    case 'audio':
      return 'Preparing audio (16 kHz mono)…';
    case 'model':
      return `Downloading the ${j.model ?? ''} model (first run only)… ${formatBytes(j.downloaded ?? 0)}${j.total ? ` / ${formatBytes(j.total)}` : ''}`;
    case 'loading':
      return 'Loading the Whisper model…';
    case 'transcribing':
      return `Transcribing${j.percent != null ? ` · ${Math.round(j.percent)}%` : '…'}${j.device ? ` · ${j.device}` : ''}`;
    default:
      return 'Starting…';
  }
}

/** Copy-ready Markdown for every finished transcript, with numbered headers. */
export function allAsMarkdown(done: TranscriptJob[], timestamps: boolean): string {
  const parts = done.map((j, i) => {
    const lang = j.detected ?? (j.language !== 'auto' ? j.language : null);
    const meta = [j.duration != null ? formatDuration(j.duration) : null, lang ? (LANG_NAME[lang] ?? lang.toUpperCase()) : null].filter(Boolean).join(' · ');
    return `## ${i + 1}. ${stem(j.name)}${meta ? ` (${meta})` : ''}\n\n${plainText(j.cues, timestamps, clock)}`;
  });
  return `# Video transcripts (${done.length})\n\n${parts.join('\n\n---\n\n')}\n`;
}

export default function TranscriptMaker() {
  const toast = useToast();
  const jobs = useJobs();
  const prefs = usePrefs();
  const [stamps, setStamps] = useState(true);
  const { status } = useWhisper();
  const done = useMemo(() => jobs.filter((j) => j.status === 'done'), [jobs]);
  const ready = !!status && (status.builtin || !!status.cli);

  useInbox('transcript', (files) => addFiles(files));

  const addFiles = (files: File[]) => {
    const ok = files.filter((f) => MEDIA_EXT.test(f.name) || /^(video|audio)\//.test(f.type));
    if (ok.length < files.length) toast.info(`${files.length - ok.length} file(s) skipped: only video and audio files can be transcribed`);
    if (ok.length) enqueue(ok.map((file) => ({ file })));
  };

  const browse = async () => {
    const paths = await pickFiles({ multiple: true, title: 'Choose videos or audio', filters: [{ name: 'Video & audio', extensions: ['mp4', 'mov', 'mkv', 'webm', 'm4v', 'mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'opus'] }] });
    if (paths.length) enqueue(paths.map((path) => ({ path })));
  };

  return (
    <>
      <ToolHeader
        title="Transcript Maker"
        description="Turn videos and voice notes into text on this computer. Drop a batch and read, copy or download each transcript."
        actions={
          <Button variant="primary" data-testid="copy-all-md" icon={<Copy className="size-4" />} disabled={!done.length} onClick={() => void copyText(allAsMarkdown(done, stamps)).then(() => toast.ok(`Copied ${done.length} transcript${done.length === 1 ? '' : 's'} as Markdown`))}>
            Copy All as Markdown
          </Button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[860px] flex-col gap-4 px-4 py-4 md:px-6 md:py-6">
          <Dropzone accept={ACCEPT} onFiles={addFiles} title="Drop videos or audio here" subtitle="MP4, MOV, MKV, WebM, MP3, M4A. Add as many as you like" icon={<ListPlus className="size-4" />} className="py-8" />
          {isTauri && (
            <div className="-mt-2 flex">
              <Button size="sm" variant="ghost" onClick={() => void browse()}>
                Choose files from disk
              </Button>
            </div>
          )}

          <div className="grid gap-4 rounded-2xl border border-line bg-panel p-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <span className="label">Quality</span>
              <Segmented<Quality>
                full
                value={prefs.quality}
                onChange={(quality) => setPrefs({ quality })}
                options={[
                  { value: 'fast', label: `Fast / ${modelFor(status, 'fast')?.label ?? 'Base'}` },
                  { value: 'accurate', label: `Accurate / ${modelFor(status, 'accurate')?.label ?? 'Small'}` },
                ]}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="label">Language</span>
              <Segmented<Language>
                full
                value={prefs.language}
                onChange={(language) => setPrefs({ language })}
                options={[
                  { value: 'auto', label: 'Auto-detect' },
                  { value: 'en', label: 'English' },
                  { value: 'hi', label: 'Hindi' },
                ]}
              />
            </div>
            <p className="text-[11.5px] text-subtle sm:col-span-2">Settings apply to files you add next. Accurate takes a few times longer. Silence and music are skipped, and Hindi works in both presets (Settings → Transcription has a Large model for Hinglish).</p>
          </div>

          <WhisperSetup quality={prefs.quality} />

          {jobs.length > 0 && (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-[13px] font-semibold">
                  Queue <span className="font-normal text-subtle">· {done.length} of {jobs.length} done</span>
                </span>
                <span className="ml-auto">
                  <Switch checked={stamps} onChange={setStamps} label="Timestamps" />
                </span>
                {jobs.some((j) => j.status === 'done' || j.status === 'error') && (
                  <Button size="sm" variant="ghost" onClick={clearFinished}>
                    Clear finished
                  </Button>
                )}
              </div>
              {jobs.map((j) => (
                <JobCard key={j.id} job={j} stamps={stamps} ready={ready} />
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}

function JobCard({ job, stamps, ready }: { job: TranscriptJob; stamps: boolean; ready: boolean }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [, tick] = useState(0);
  const live = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (job.status !== 'processing') return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [job.status]);
  useEffect(() => {
    if (job.status === 'done') setOpen(true);
  }, [job.status]);
  // Follow the newest live segment while transcribing.
  useEffect(() => {
    if (job.status === 'processing' && live.current) live.current.scrollTop = live.current.scrollHeight;
  }, [job.cues.length, job.status]);

  const elapsed = job.startedAt ? (Date.now() - job.startedAt) / 1000 : 0;
  const pct = job.stage === 'model' || job.stage === 'transcribing' ? job.percent : null;
  const Icon = AUDIO.test(job.name) ? FileAudio : FileVideo;
  const text = plainText(job.cues, stamps, clock);
  const expandable = job.status === 'done' || (job.status === 'processing' && job.cues.length > 0);
  const showText = expandable && (open || job.status === 'processing');

  const save = async (ext: 'txt' | 'srt') => {
    try {
      const data = ext === 'srt' ? toSrt(job.cues) : plainText(job.cues, stamps, clock) + '\n';
      const p = await saveBytes(`${stem(job.name)}.${ext}`, data, [{ name: ext.toUpperCase(), extensions: [ext] }]);
      if (p) toast.ok(`Saved ${ext.toUpperCase()}`);
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const meta = [job.duration != null ? formatDuration(job.duration) : null, job.status === 'done' && job.detected ? (LANG_NAME[job.detected] ?? job.detected.toUpperCase()) : null, job.engine, job.status === 'done' ? job.device : null, job.status === 'done' && job.took != null ? `took ${formatDuration(job.took)}` : null].filter(Boolean);

  return (
    <div data-testid="transcript-job" data-status={job.status} className="overflow-hidden rounded-xl border border-line bg-panel">
      <div className="flex items-center gap-3 p-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-panel-2 text-muted">
          <Icon className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium" title={job.name}>
            {job.name}
          </div>
          <div className="flex flex-wrap items-center gap-x-2 text-[11.5px] text-subtle">{meta.length ? meta.join(' · ') : '—'}</div>
        </div>
        <Badge tone={job.status === 'done' ? 'ok' : job.status === 'error' ? 'err' : job.status === 'processing' ? 'accent' : 'neutral'}>{job.status === 'processing' && pct != null ? `${Math.round(pct)}%` : STATUS_LABEL[job.status]}</Badge>
        {(job.status === 'processing' || job.status === 'queued') && (
          <Button size="sm" variant="ghost" data-testid="cancel-job" icon={<Ban className="size-3.5" />} onClick={() => cancelJob(job.id)}>
            Cancel
          </Button>
        )}
        {job.status === 'error' && (
          <IconButton label="Try again" onClick={() => retryJob(job.id)}>
            <RotateCw className="size-3.5" />
          </IconButton>
        )}
        {job.status !== 'processing' && job.status !== 'queued' && (
          <IconButton label="Remove" onClick={() => removeJob(job.id)}>
            {job.status === 'done' ? <X className="size-3.5" /> : <Trash2 className="size-3.5" />}
          </IconButton>
        )}
        {job.status === 'done' && (
          <IconButton label={open ? 'Collapse' : 'Expand'} onClick={() => setOpen((o) => !o)}>
            <ChevronDown className={cx('size-4 transition-transform', !open && '-rotate-90')} />
          </IconButton>
        )}
      </div>
      {job.status === 'processing' && (
        <div className="flex flex-col gap-1 px-3 pb-3">
          <Progress value={pct ?? 0} indeterminate={pct == null} />
          <span data-testid="job-stage" className="flex flex-wrap gap-x-3 font-mono text-[11px] text-subtle">
            <span className="text-fg">{stageText(job)}</span>
            <span>{formatDuration(elapsed)} elapsed</span>
          </span>
        </div>
      )}
      {job.status === 'queued' && !ready && <div className="px-3 pb-3 text-[11.5px] text-warn">Set up Whisper above to start.</div>}
      {job.status === 'error' && <div className="selectable px-3 pb-3 font-mono text-[11.5px] text-err">{job.error}</div>}
      {showText && (
        <div className="flex flex-col gap-3 border-t border-line p-3">
          {job.status === 'done' && (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                icon={copied ? <Check className="size-3.5 text-ok" /> : <Copy className="size-3.5" />}
                onClick={() =>
                  void copyText(text).then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1400);
                  })
                }
              >
                {copied ? 'Copied' : 'Copy'}
              </Button>
              <Button size="sm" icon={<FileText className="size-3.5" />} onClick={() => void save('txt')}>
                Download .txt
              </Button>
              <Button size="sm" icon={<Download className="size-3.5" />} onClick={() => void save('srt')}>
                Download .srt
              </Button>
            </div>
          )}
          <div ref={live} data-testid="transcript-text" className="selectable flex max-h-80 flex-col gap-1.5 overflow-y-auto rounded-lg bg-panel-2 p-3 text-[13px] leading-relaxed">
            {job.cues.map((c, i) => (
              <p key={i}>
                {stamps && <span className="mr-2 font-mono text-[11.5px] text-accent">[{clock(c.start)}]</span>}
                {c.text}
              </p>
            ))}
            {job.status === 'processing' && <p className="animate-pulse text-[12px] text-subtle">Listening…</p>}
          </div>
        </div>
      )}
    </div>
  );
}
