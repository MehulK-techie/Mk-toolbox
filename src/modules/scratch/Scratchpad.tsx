import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { CheckCircle2, Columns2, Eye, FileDown, FolderOpen, Loader2, PenLine } from 'lucide-react';
import { Button, CopyButton, IconButton, Segmented, useToast } from '../../components/ui';
import { api, isTauri, revealPath, saveBytes } from '../../lib/tauri';
import { errMsg } from '../../lib/format';

type View = 'edit' | 'split' | 'preview';
const LOCAL_KEY = 'mk.scratchpad'; // browser-dev fallback only
const FILE = 'scratchpad.md';

marked.setOptions({ gfm: true, breaks: true });

export default function Scratchpad() {
  const toast = useToast();
  const [text, setText] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [view, setView] = useState<View>(() => (localStorage.getItem('mk.scratch.view') as View) || 'split');
  const [path, setPath] = useState('~/.mk-toolbox/scratchpad.md');
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef('');
  const dirty = useRef(false);

  useEffect(() => localStorage.setItem('mk.scratch.view', view), [view]);

  useEffect(() => {
    (async () => {
      try {
        if (isTauri) {
          setText((await api.storeRead(FILE)) ?? '');
          setPath(await api.storePath(FILE));
        } else setText(localStorage.getItem(LOCAL_KEY) ?? '');
      } catch (e) {
        toast.error(`Could not load scratchpad: ${errMsg(e)}`);
      } finally {
        setLoaded(true);
      }
    })();
  }, [toast]);

  const flush = useCallback(async () => {
    if (!dirty.current) return;
    dirty.current = false;
    setStatus('saving');
    try {
      if (isTauri) await api.storeWrite(FILE, latest.current);
      else localStorage.setItem(LOCAL_KEY, latest.current);
      setStatus('saved');
      setSavedAt(new Date());
    } catch (e) {
      dirty.current = true;
      setStatus('error');
      toast.error(`Autosave failed: ${errMsg(e)}`);
    }
  }, [toast]);

  const onChange = (v: string) => {
    setText(v);
    latest.current = v;
    dirty.current = true;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 600);
  };

  // Ctrl+S saves immediately; also flush when the window loses focus / closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        window.clearTimeout(timer.current);
        void flush();
      }
    };
    const onBlur = () => void flush();
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    window.addEventListener('beforeunload', onBlur);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
      window.removeEventListener('beforeunload', onBlur);
    };
  }, [flush]);

  const html = useMemo(() => (view === 'edit' ? '' : DOMPurify.sanitize(marked.parse(text, { async: false }) as string)), [text, view]);
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;

  return (
    <>
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-6 py-2">
        <div className="min-w-0 truncate text-subtle">
          <span className="font-mono text-[11.5px]">
            {path}
            {isTauri && (
              <IconButton label="Show file" className="ml-1 inline-flex size-5 align-middle" onClick={() => void revealPath(path)}>
                <FolderOpen className="size-3" />
              </IconButton>
            )}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
            <span className="flex items-center gap-1.5 text-[11.5px] text-subtle">
              {status === 'saving' && <Loader2 className="size-3 animate-spin" />}
              {status === 'saved' && <CheckCircle2 className="size-3 text-ok" />}
              {status === 'saving' ? 'Saving…' : status === 'error' ? <span className="text-err">Not saved</span> : savedAt ? `Saved ${savedAt.toLocaleTimeString()}` : 'Autosaves as you type'}
            </span>
            <Segmented
              size="sm"
              value={view}
              onChange={setView}
              options={[
                { value: 'edit', label: '', icon: <PenLine className="size-3.5" />, hint: 'Editor' },
                { value: 'split', label: '', icon: <Columns2 className="size-3.5" />, hint: 'Split' },
                { value: 'preview', label: '', icon: <Eye className="size-3.5" />, hint: 'Preview' },
              ]}
            />
            <CopyButton text={text} />
            <Button
              size="sm"
              icon={<FileDown className="size-3.5" />}
              onClick={async () => {
                const p = await saveBytes(`notes-${new Date().toISOString().slice(0, 10)}.md`, text, [{ name: 'Markdown', extensions: ['md'] }]);
                if (p) toast.ok('Exported', { label: 'Show', run: () => void revealPath(p) });
              }}
            >
              Export
            </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        {view !== 'preview' && (
          <textarea
            className="selectable h-full min-w-0 flex-1 resize-none bg-transparent px-8 py-6 font-mono text-[13.5px] leading-[1.7] text-fg outline-none placeholder:text-subtle"
            value={text}
            onChange={(e) => onChange(e.target.value)}
            disabled={!loaded}
            spellCheck={false}
            placeholder={'# Quick notes\n\nMarkdown supported. Saved locally as you type.'}
            onKeyDown={(e) => {
              if (e.key === 'Tab') {
                e.preventDefault();
                const t = e.currentTarget;
                const { selectionStart: s, selectionEnd: en } = t;
                onChange(text.slice(0, s) + '  ' + text.slice(en));
                requestAnimationFrame(() => t.setSelectionRange(s + 2, s + 2));
              }
            }}
          />
        )}
        {view !== 'edit' && (
          <div className={`selectable min-w-0 flex-1 overflow-y-auto px-8 py-6 ${view === 'split' ? 'border-l border-line bg-[#0c0c0e]' : ''}`}>
            <div className="md-preview mx-auto max-w-3xl" dangerouslySetInnerHTML={{ __html: html || '<p style="color:var(--color-subtle)">Nothing to preview yet.</p>' }} />
          </div>
        )}
      </div>
      <div className="flex h-7 shrink-0 items-center gap-4 border-t border-line px-6 font-mono text-[10.5px] text-subtle">
        <span>{words} words</span>
        <span>{text.length} chars</span>
        <span>{text ? text.split('\n').length : 0} lines</span>
        <span className="ml-auto">Ctrl+S to save now</span>
      </div>
    </>
  );
}
