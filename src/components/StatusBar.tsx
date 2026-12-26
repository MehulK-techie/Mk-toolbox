import { useEffect, useState } from 'react';
import { AlertTriangle, Ban, CheckCircle2, CircleSlash, FolderOpen, X } from 'lucide-react';
import { cancelTask, dismissLast, useActivity, type Task } from '../lib/activity';
import { formatBytes, formatDuration } from '../lib/format';
import { screenInfo, useNav } from '../lib/nav';
import { isTauri, revealPath } from '../lib/tauri';
import { useSystem } from '../lib/system';
import { shortcut } from '../lib/platform';
import { Button, CopyButton, IconButton, Progress, Spinner, useToast } from './ui';

/** Re-render once a second while something is running, for the elapsed time. */
function useClock(on: boolean) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(t);
  }, [on]);
}

/** Bottom strip: what is running now, or how the last task ended. */
export function StatusBar() {
  const { running, last } = useActivity();
  const nav = useNav();
  useClock(running.length > 0);
  return (
    <footer data-testid="statusbar" className="shrink-0 border-t border-line bg-sidebar" aria-label="Tasks">
      {running.slice(0, 2).map((t) => (
        <RunningRow key={t.id} t={t} />
      ))}
      {running.length > 2 && (
        <button type="button" className="flex h-7 w-full items-center border-t border-line px-4 text-small text-muted hover:text-fg" onClick={() => nav.go('activity')}>
          {running.length - 2} more running
        </button>
      )}
      {running.length === 0 && (last ? <LastRow t={last} /> : <IdleRow />)}
    </footer>
  );
}

function RunningRow({ t }: { t: Task }) {
  const nav = useNav();
  const Icon = screenInfo(t.module, t.tool).icon;
  return (
    <div data-testid="job-running" className="relative flex h-9 items-center gap-3 border-line pr-2 pl-4 not-first:border-t">
      <Icon className="size-3.5 shrink-0 text-accent" aria-hidden />
      <button type="button" onClick={() => nav.go(t.module, t.tool)} className="min-w-0 max-w-[40%] truncate text-small font-medium hover:underline" title={t.title}>
        {t.title}
      </button>
      <div className="w-32 shrink-0 lg:w-48">
        <Progress label={t.title} value={t.percent ?? 0} indeterminate={t.percent === null} />
      </div>
      <span className="shrink-0 font-mono text-caption text-muted tabular-nums">{t.percent === null ? '' : `${Math.floor(t.percent)}%`}</span>
      <span className="min-w-0 flex-1 truncate text-small text-subtle tabular-nums">{t.detail}</span>
      <span className="shrink-0 font-mono text-caption text-subtle tabular-nums">{formatDuration((Date.now() - t.startedAt) / 1000)}</span>
      {t.cancel && (
        <Button size="sm" variant="ghost" className="h-6" data-testid="job-cancel" disabled={t.cancelling} icon={t.cancelling ? <Spinner className="size-3" /> : <Ban className="size-3" />} onClick={() => cancelTask(t.id)}>
          {t.cancelling ? 'Stopping' : 'Cancel'}
        </Button>
      )}
    </div>
  );
}

function LastRow({ t }: { t: Task }) {
  const toast = useToast();
  const nav = useNav();
  const Icon = t.status === 'done' ? CheckCircle2 : t.status === 'error' ? AlertTriangle : CircleSlash;
  const tone = t.status === 'done' ? 'text-ok' : t.status === 'error' ? 'text-err' : 'text-subtle';
  return (
    <div data-testid="job-last" className="flex h-9 items-center gap-3 pr-2 pl-4 text-small">
      <Icon className={`size-3.5 shrink-0 ${tone}`} aria-hidden />
      <button type="button" className="min-w-0 truncate font-medium hover:underline" onClick={() => nav.go(t.module, t.tool)}>
        {t.title}
      </button>
      <span className="min-w-0 flex-1 truncate text-subtle tabular-nums">
        {t.status === 'done' ? (t.message ?? 'Done') : t.status === 'error' ? (t.message ?? 'Failed') : 'Cancelled, nothing was saved'}
        {t.size ? ` · ${formatBytes(t.size)}` : ''}
        {t.endedAt ? ` · ${formatDuration((t.endedAt - t.startedAt) / 1000)}` : ''}
      </span>
      {t.copy && <CopyButton text={t.copy} label="Copy result" variant="ghost" />}
      {t.path && isTauri && (
        <Button size="sm" variant="ghost" className="h-6" icon={<FolderOpen className="size-3" />} onClick={() => void revealPath(t.path!).catch((e) => toast.error(String(e)))}>
          Open folder
        </Button>
      )}
      <IconButton label="Dismiss" side="top" className="size-6" onClick={dismissLast}>
        <X className="size-3.5" />
      </IconButton>
    </div>
  );
}

function IdleRow() {
  const nav = useNav();
  const { report } = useSystem();
  const missing = isTauri ? (report?.binaries.filter((b) => !b.found && (b.name === 'yt-dlp' || b.name === 'ffmpeg')) ?? []) : [];
  return (
    <div className="flex h-7 items-center gap-4 px-4 text-small text-subtle">
      <span className="flex-1">No tasks running</span>
      {missing.length > 0 && (
        <button type="button" className="flex items-center gap-1.5 text-warn hover:underline" onClick={() => nav.go('settings', 'general', { section: 'environment' })}>
          <AlertTriangle className="size-3" /> {missing.map((m) => m.name).join(' and ')} not found
        </button>
      )}
      <span className="font-mono text-caption">{shortcut('K')} to search</span>
    </div>
  );
}
