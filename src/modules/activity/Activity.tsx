import { useState } from 'react';
import { Activity as ActivityIcon, AlertTriangle, Ban, CheckCircle2, CircleSlash, FolderOpen, Trash2 } from 'lucide-react';
import { Button, Empty, Panel, Progress, Segmented, ToolHeader, useToast } from '../../components/ui';
import { cancelTask, clearHistory, useActivity, type ActivityItem } from '../../lib/activity';
import { confirmAction } from '../../lib/confirm';
import { errMsg, formatBytes, formatDuration } from '../../lib/format';
import { screenInfo, useNav } from '../../lib/nav';
import { clearRecent, useRecent } from '../../lib/recent';
import { isTauri, revealPath } from '../../lib/tauri';

type Filter = 'all' | 'done' | 'error';

const when = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export default function Activity() {
  const { running, history } = useActivity();
  const recent = useRecent();
  const [filter, setFilter] = useState<Filter>('all');
  const nav = useNav();
  const list = history.filter((h) => filter === 'all' || h.status === filter);

  const clear = async () => {
    const ok = await confirmAction({
      title: 'Clear activity history?',
      body: `Removes ${history.length} task entries and ${recent.length} recent file links from this app. The files themselves stay where they are.`,
      confirm: 'Clear history',
      danger: true,
    });
    if (!ok) return;
    clearHistory();
    clearRecent();
  };

  return (
    <>
      <ToolHeader
        title="Activity"
        description="What is running now, and how earlier tasks ended."
        actions={
          <Button icon={<Trash2 className="size-3.5" />} disabled={!history.length && !recent.length} onClick={() => void clear()}>
            Clear history
          </Button>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-4xl flex-col gap-4 p-4 md:p-6">
          {running.length > 0 && (
            <Panel title="Running">
              {running.map((t) => (
                <div key={t.id} className="flex items-center gap-3 border-line px-4 py-3 not-first:border-t">
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <div className="flex items-baseline gap-3">
                      <button type="button" className="min-w-0 flex-1 truncate text-left text-body font-medium hover:underline" onClick={() => nav.go(t.module, t.tool)}>
                        {t.title}
                      </button>
                      <span className="text-small text-subtle tabular-nums">{t.detail}</span>
                    </div>
                    <Progress label={t.title} value={t.percent ?? 0} indeterminate={t.percent === null} />
                  </div>
                  {t.cancel && (
                    <Button size="sm" disabled={t.cancelling} icon={<Ban className="size-3.5" />} onClick={() => cancelTask(t.id)}>
                      {t.cancelling ? 'Stopping' : 'Cancel'}
                    </Button>
                  )}
                </div>
              ))}
            </Panel>
          )}
          <Panel
            title="History"
            actions={
              <Segmented<Filter>
                size="sm"
                label="Show"
                value={filter}
                onChange={setFilter}
                options={[
                  { value: 'all', label: 'All' },
                  { value: 'done', label: 'Finished' },
                  { value: 'error', label: 'Failed' },
                ]}
              />
            }
          >
            {list.length === 0 ? (
              <Empty icon={<ActivityIcon className="size-5" />} title={history.length ? 'Nothing here' : 'No tasks yet'}>
                {history.length ? 'No task matches this filter.' : 'Compress a PDF, download a clip or scan a photo, and it will be listed here with its result.'}
              </Empty>
            ) : (
              list.map((h) => <HistoryRow key={h.id} h={h} />)
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}

function HistoryRow({ h }: { h: ActivityItem }) {
  const nav = useNav();
  const toast = useToast();
  const Icon = h.status === 'done' ? CheckCircle2 : h.status === 'error' ? AlertTriangle : CircleSlash;
  const tone = h.status === 'done' ? 'text-ok' : h.status === 'error' ? 'text-err' : 'text-subtle';
  return (
    <div data-testid="activity-row" className="flex items-center gap-3 border-line px-4 py-2 not-first:border-t">
      <Icon className={`size-4 shrink-0 ${tone}`} aria-label={h.status === 'done' ? 'Finished' : h.status === 'error' ? 'Failed' : 'Cancelled'} />
      <div className="min-w-0 flex-1">
        <button type="button" className="block max-w-full truncate text-left text-body font-medium hover:underline" onClick={() => nav.go(h.module, h.tool)}>
          {h.title}
        </button>
        <div className="selectable truncate text-small text-subtle" title={h.path ?? h.message}>
          {h.path ? <span className="font-mono text-caption">{h.path}</span> : (h.message ?? (h.status === 'cancelled' ? 'Cancelled' : screenInfo(h.module, h.tool).label))}
        </div>
      </div>
      <div className="hidden shrink-0 text-right text-small text-subtle tabular-nums sm:block">
        <div>{when(h.startedAt)}</div>
        <div>
          {h.endedAt ? formatDuration((h.endedAt - h.startedAt) / 1000) : ''}
          {h.size ? ` · ${formatBytes(h.size)}` : ''}
        </div>
      </div>
      {h.path && isTauri && (
        <Button size="sm" variant="ghost" icon={<FolderOpen className="size-3.5" />} onClick={() => void revealPath(h.path!).catch((e) => toast.error(errMsg(e)))}>
          Open folder
        </Button>
      )}
    </div>
  );
}
