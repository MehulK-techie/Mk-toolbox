import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { CheckCircle2, ChevronDown, Columns2, Eye, FileDown, FileText, FolderOpen, LayoutTemplate, Loader2, PenLine, Sigma } from 'lucide-react';
import { Button, CopyButton, cx, IconButton, Segmented, useToast } from '../../components/ui';
import { api, isTauri, revealPath, safeFileName, saveBytes } from '../../lib/tauri';
import { errMsg } from '../../lib/format';
import { shortcut } from '../../lib/platform';
import { useScratchInbox } from '../../lib/scratchInbox';
import { PDF_FILTER } from '../../lib/pdf';
import { useNav } from '../../lib/nav';
import { TEMPLATES } from './templates';

type View = 'edit' | 'split' | 'preview';
const LOCAL_KEY = 'mk.scratchpad'; // browser-dev fallback only
const FILE = 'scratchpad.md';

type MathLib = typeof import('../../lib/math');
let mathLib: Promise<MathLib> | null = null;
const loadMath = () => (mathLib ??= import('../../lib/math'));

const fallback = (src: string) => DOMPurify.sanitize(marked.parse(src, { async: false, gfm: true, breaks: true }) as string);

export default function Scratchpad() {
  const toast = useToast();
  const nav = useNav();
  const [text, setText] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [view, setView] = useState<View>(() => (localStorage.getItem('mk.scratch.view') as View) || 'split');
  const [path, setPath] = useState('~/.mk-toolbox/scratchpad.md');
  const [math, setMath] = useState<MathLib | null>(null);
  const [menu, setMenu] = useState(false);
  const [exporting, setExporting] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const latest = useRef('');
  const dirty = useRef(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => localStorage.setItem('mk.scratch.view', view), [view]);

  // KaTeX only loads once the preview is on screen.
  useEffect(() => {
    if (view !== 'edit' && !math) void loadMath().then(setMath);
  }, [view, math]);

  useEffect(() => {
    (async () => {
      try {
        if (isTauri) {
          const t = (await api.storeRead(FILE)) ?? '';
          setText(t);
          latest.current = t;
          setPath(await api.storePath(FILE));
        } else {
          const t = localStorage.getItem(LOCAL_KEY) ?? '';
          setText(t);
          latest.current = t;
        }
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

  const onChange = useCallback(
    (v: string) => {
      setText(v);
      latest.current = v;
      dirty.current = true;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void flush(), 600);
    },
    [flush],
  );

  /** Insert at the cursor (or append when the editor is hidden). */
  const insert = useCallback(
    (snippet: string, atEnd = false) => {
      const cur = latest.current;
      const t = area.current;
      const pos = !atEnd && t && document.activeElement === t ? t.selectionStart : cur.length;
      const before = cur.slice(0, pos);
      const sep = before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
      const next = before + sep + snippet + (cur.slice(pos) ? '\n\n' : '\n') + cur.slice(pos).replace(/^\n+/, '');
      onChange(next);
      requestAnimationFrame(() => {
        if (!t) return;
        const at = (before + sep + snippet).length;
        t.focus();
        t.setSelectionRange(at, at);
        if (atEnd) t.scrollTop = t.scrollHeight;
      });
    },
    [onChange],
  );

  // Text sent from OCR, PDF → Text or Math Studio lands at the end.
  useScratchInbox(loaded, (md) => {
    insert(md, true);
    toast.ok('Added to Scratchpad');
  });

  // Ctrl/⌘+S saves immediately; also flush when the window loses focus / closes.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (nav.module !== 'scratch') return;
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
  }, [flush, nav.module]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(false);
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [menu]);

  const html = useMemo(() => {
    if (view === 'edit') return '';
    try {
      return math ? math.renderMarkdown(text) : fallback(text);
    } catch {
      return fallback(text);
    }
  }, [text, view, math]);
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;

  const exportPdf = async () => {
    setExporting(true);
    try {
      const [{ parseDocument, renderPdf }, md] = await Promise.all([import('../../lib/mdpdf'), mathToImages(latest.current)]);
      const title = /^#\s+(.+)$/m.exec(latest.current)?.[1]?.trim();
      const bytes = await renderPdf(parseDocument(md, 'markdown'), { pageSize: 'a4', fontSize: 11, margin: 56, pageNumbers: true, title });
      const p = await saveBytes(`${safeFileName(title || `notes-${new Date().toISOString().slice(0, 10)}`)}.pdf`, bytes, PDF_FILTER);
      if (p) toast.ok('Exported to PDF', { label: 'Show', run: () => void revealPath(p) });
    } catch (e) {
      toast.error(`PDF export failed: ${errMsg(e)}`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line px-6 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div ref={menuRef} className="relative">
            <Button size="sm" variant="subtle" icon={<LayoutTemplate className="size-3.5" />} onClick={() => setMenu((m) => !m)} aria-expanded={menu}>
              Templates <ChevronDown className={cx('size-3 transition-transform', menu && 'rotate-180')} />
            </Button>
            {menu && (
              <div className="animate-pop-in absolute top-full left-0 z-40 mt-1 w-64 rounded-xl bg-panel-2 p-1 shadow-pop">
                {TEMPLATES.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      insert(t.body(new Date()));
                      setMenu(false);
                    }}
                    className="flex w-full flex-col items-start gap-0.5 rounded-lg px-2.5 py-2 text-left hover:bg-white/[0.06]"
                  >
                    <span className="text-[12.5px] font-medium text-fg">{t.label}</span>
                    <span className="text-[11px] text-subtle">{t.hint}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <Button size="sm" variant="ghost" icon={<Sigma className="size-3.5" />} onClick={() => insert('$$\n\\int_a^b f(x)\\,dx = F(b) - F(a)\n$$')} title="Insert a display equation ($$ … $$)">
            Math
          </Button>
          <span className="hidden min-w-0 truncate font-mono text-[11px] text-subtle lg:inline">
            {path}
            {isTauri && (
              <IconButton label="Show file" className="ml-1 inline-flex size-5 align-middle" onClick={() => void revealPath(path)}>
                <FolderOpen className="size-3" />
              </IconButton>
            )}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="hidden items-center gap-1.5 text-[11.5px] text-subtle md:flex">
            {status === 'saving' && <Loader2 className="size-3 animate-spin" />}
            {status === 'saved' && <CheckCircle2 className="size-3 text-ok" />}
            {status === 'saving' ? 'Saving…' : status === 'error' ? <span className="text-err">Not saved</span> : savedAt ? `Saved ${savedAt.toLocaleTimeString()}` : 'Autosaves as you type'}
          </span>
          <Segmented
            size="sm"
            value={view}
            onChange={setView}
            options={[
              { value: 'edit', label: '', icon: <PenLine className="size-3.5" />, hint: 'Editor only' },
              { value: 'split', label: '', icon: <Columns2 className="size-3.5" />, hint: 'Editor + live preview' },
              { value: 'preview', label: '', icon: <Eye className="size-3.5" />, hint: 'Preview only' },
            ]}
          />
          <CopyButton text={text} />
          <Button
            size="sm"
            icon={<FileDown className="size-3.5" />}
            disabled={!text}
            onClick={async () => {
              const p = await saveBytes(`notes-${new Date().toISOString().slice(0, 10)}.md`, text, [{ name: 'Markdown', extensions: ['md'] }]);
              if (p) toast.ok('Exported', { label: 'Show', run: () => void revealPath(p) });
            }}
          >
            .md
          </Button>
          <Button size="sm" variant="primary" icon={<FileText className="size-3.5" />} disabled={!text.trim()} loading={exporting} onClick={() => void exportPdf()}>
            Export to PDF
          </Button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        {view !== 'preview' && (
          <textarea
            ref={area}
            className="selectable h-full min-w-0 flex-1 resize-none bg-transparent px-8 py-6 font-mono text-[13.5px] leading-[1.7] text-fg outline-none placeholder:text-subtle"
            value={text}
            onChange={(e) => onChange(e.target.value)}
            disabled={!loaded}
            spellCheck={false}
            placeholder={'# Quick notes\n\nMarkdown and math supported: $E = mc^2$, or a block:\n\n$$\n\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}\n$$\n\nPick a template above to start a lab record, cheat sheet or todo list.'}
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
          <div className={cx('selectable min-w-0 flex-1 overflow-y-auto px-8 py-6', view === 'split' && 'border-l border-line bg-[#0c0c0e]')}>
            <div className="md-preview mx-auto max-w-3xl" dangerouslySetInnerHTML={{ __html: html || '<p style="color:var(--color-subtle)">Nothing to preview yet.</p>' }} />
          </div>
        )}
      </div>
      <div className="flex h-7 shrink-0 items-center gap-4 border-t border-line px-6 font-mono text-[10.5px] text-subtle">
        <span>{words} words</span>
        <span>{text.length} chars</span>
        <span>{text ? text.split('\n').length : 0} lines</span>
        <span className="ml-auto">{shortcut('S')} to save now</span>
      </div>
    </>
  );
}

/**
 * For PDF export: $$display$$ math becomes a hi-DPI PNG (rendered by
 * MathJax), $inline$ math becomes monospace LaTeX. Fenced code is untouched.
 */
async function mathToImages(md: string): Promise<string> {
  if (!md.includes('$')) return md;
  const { texToPng } = await import('../../lib/mathSvg');
  const parts = md.split(/(^```[\s\S]*?^```\s*$|^~~~[\s\S]*?^~~~\s*$)/m);
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    let seg = parts[i];
    if (i % 2 === 1) {
      out.push(seg);
      continue;
    }
    const blocks = [...seg.matchAll(/^ {0,3}\$\$([\s\S]+?)\$\$[ \t]*$/gm)];
    for (const m of blocks.reverse()) {
      let repl: string;
      try {
        const { png } = await texToPng(m[1].trim(), { display: true, color: '#1a1a1f', scale: 4, padding: 2 });
        const b64 = await blobToBase64(png);
        repl = `\n<img src="data:image/png;base64,${b64}" alt="equation" data-scale="0.25" data-align="center">\n`;
      } catch {
        repl = '```\n' + m[1].trim() + '\n```';
      }
      seg = seg.slice(0, m.index) + repl + seg.slice(m.index! + m[0].length);
    }
    seg = seg.replace(/(^|[^\\$])\$(?!\s)((?:\\.|[^\\$\n])+?)(?<!\s)\$(?!\d)/g, (_, pre: string, tex: string) => `${pre}\`${tex}\``);
    out.push(seg);
  }
  return out.join('');
}

async function blobToBase64(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
