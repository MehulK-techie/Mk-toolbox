import { useEffect, useMemo, useRef, useState } from 'react';
import { readText } from '@tauri-apps/plugin-clipboard-manager';
import { Check, ClipboardPaste, Copy, Pin, PinOff, Plus, Search, Trash2 } from 'lucide-react';
import { Button, cx, Empty, IconButton, useToast } from '../../components/ui';
import { copyText, isTauri } from '../../lib/tauri';
import { loadJson, saveJson } from '../../lib/store';
import { errMsg } from '../../lib/format';
import { shortcut } from '../../lib/platform';

interface PinItem {
  id: string;
  text: string;
  label: string;
  starred: boolean;
  created: number;
  uses: number;
}

const FILE = 'pins.json';

async function readClipboard(): Promise<string> {
  if (isTauri) {
    try {
      return await readText();
    } catch {
      /* fall back to the web API */
    }
  }
  return navigator.clipboard.readText();
}

export default function PinsTool() {
  const toast = useToast();
  const [pins, setPins] = useState<PinItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [q, setQ] = useState('');
  const [draft, setDraft] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const saveTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    void loadJson<PinItem[]>(FILE, []).then((p) => {
      setPins(Array.isArray(p) ? p : []);
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    if (!loaded) return;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveJson(FILE, pins).catch((e) => toast.error(`Could not save pins: ${errMsg(e)}`));
    }, 300);
  }, [pins, loaded, toast]);

  const add = (text: string) => {
    const t = text.replace(/\s+$/, '');
    if (!t.trim()) return toast.info('Nothing to pin. The text is empty.');
    if (pins.some((p) => p.text === t)) return toast.info('Already pinned');
    const label = t.trim().split('\n')[0].slice(0, 60);
    setPins((p) => [{ id: crypto.randomUUID(), text: t, label, starred: false, created: Date.now(), uses: 0 }, ...p]);
  };

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return pins
      .filter((p) => !needle || p.text.toLowerCase().includes(needle) || p.label.toLowerCase().includes(needle))
      .sort((a, b) => Number(b.starred) - Number(a.starred) || b.created - a.created);
  }, [pins, q]);

  const copy = async (p: PinItem) => {
    await copyText(p.text);
    setCopied(p.id);
    setTimeout(() => setCopied((c) => (c === p.id ? null : c)), 1200);
    setPins((all) => all.map((x) => (x.id === p.id ? { ...x, uses: x.uses + 1 } : x)));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
      <div className="flex flex-col gap-2 rounded-xl border border-line bg-panel p-3">
        <textarea
          className="textarea h-20"
          value={draft}
          placeholder="Type or paste a snippet: an address, a reply template, an API key you use daily…"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              add(draft);
              setDraft('');
            }
          }}
        />
        <div className="flex items-center gap-2">
          <Button
            variant="primary"
            size="sm"
            icon={<Plus className="size-3.5" />}
            disabled={!draft.trim()}
            onClick={() => {
              add(draft);
              setDraft('');
            }}
          >
            Pin it
          </Button>
          <Button
            size="sm"
            icon={<ClipboardPaste className="size-3.5" />}
            onClick={async () => {
              try {
                add(await readClipboard());
              } catch (e) {
                toast.error(`Clipboard unavailable: ${errMsg(e)}`);
              }
            }}
          >
            Pin current clipboard
          </Button>
          <span className="ml-auto text-[11px] text-subtle">{shortcut('Enter')} to pin · saved to pins.json</span>
        </div>
      </div>

      {pins.length > 0 && (
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-subtle" />
          <input className="input pl-8" placeholder={`Search ${pins.length} pins…`} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      )}

      {loaded && pins.length === 0 && (
        <Empty icon={<Pin className="size-4" />} title="No pins yet">
          Pin text you paste again and again. Click a pin to copy it back to the clipboard.
        </Empty>
      )}

      <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2.5">
        {shown.map((p, i) => (
          <div
            key={p.id}
            className="group animate-rise flex flex-col gap-2 rounded-xl border border-line bg-panel p-3 transition-colors hover:border-line-strong"
            style={{ animationDelay: `${Math.min(i, 12) * 25}ms` }}
          >
            <div className="flex items-center gap-1.5">
              <input
                className="min-w-0 flex-1 truncate bg-transparent text-[12.5px] font-medium text-fg outline-none"
                value={p.label}
                onChange={(e) => setPins((all) => all.map((x) => (x.id === p.id ? { ...x, label: e.target.value } : x)))}
              />
              <IconButton
                label={p.starred ? 'Unstar' : 'Keep on top'}
                onClick={() => setPins((all) => all.map((x) => (x.id === p.id ? { ...x, starred: !x.starred } : x)))}
              >
                {p.starred ? <Pin className="size-3.5 fill-coral text-coral" /> : <PinOff className="size-3.5" />}
              </IconButton>
              <IconButton label="Delete" onClick={() => setPins((all) => all.filter((x) => x.id !== p.id))}>
                <Trash2 className="size-3.5" />
              </IconButton>
            </div>
            <button
              type="button"
              onClick={() => void copy(p)}
              title="Click to copy"
              className={cx(
                'selectable relative max-h-32 overflow-hidden rounded-lg border border-line bg-bg px-2.5 py-2 text-left font-mono text-[11.5px] leading-relaxed whitespace-pre-wrap text-muted transition-colors hover:text-fg',
                copied === p.id && 'border-ok/40',
              )}
            >
              {p.text}
              <span className="absolute right-1.5 bottom-1.5 flex items-center gap-1 rounded-md bg-panel-3 px-1.5 py-0.5 font-sans text-[10.5px] text-subtle opacity-0 transition-opacity group-hover:opacity-100">
                {copied === p.id ? <Check className="size-3 text-ok" /> : <Copy className="size-3" />}
                {copied === p.id ? 'Copied' : 'Copy'}
              </span>
            </button>
            <div className="text-[10.5px] text-subtle">
              {p.text.length} chars · used {p.uses}×
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
