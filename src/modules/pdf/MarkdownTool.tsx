import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { marked } from 'marked';
import { safeFragment } from '../../lib/sanitize';
import { FileDown, FileText } from 'lucide-react';
import { Button, Dropzone, Field, HeaderAction, Segmented, Switch, useToast } from '../../components/ui';
import { isCancelled, runTask, saved } from '../../lib/activity';
import { useInbox } from '../../lib/inbox';
import { useIntent } from '../../lib/nav';
import { parseDocument, renderPdf } from '../../lib/mdpdf';
import { revealPath, safeFileName, saveBytes, stripExt } from '../../lib/tauri';
import { errMsg } from '../../lib/format';
import { PDF_FILTER } from '../../lib/pdf';

const SAMPLE = `# Project notes

A **clean PDF** from Markdown, with _real_, selectable text. Links like [MK Toolbox](https://github.com) stay clickable.

## Checklist

- [x] Headings, lists and \`inline code\`
- [ ] Tables and quotes
  - Nested items work too

> Everything is generated on this computer. Nothing is uploaded.

| Tool | Offline | Notes |
| --- | --- | --- |
| PDF Studio | Yes | Merge, split, sign |
| OCR | Yes | English + Hindi |

\`\`\`ts
const greet = (name: string) => \`Hello, \${name}!\`;
\`\`\`
`;

export default function MarkdownTool() {
  const toast = useToast();
  const intent = useIntent('pdf');
  const [format, setFormat] = useState<'markdown' | 'html'>('markdown');
  const [src, setSrc] = useState(SAMPLE);
  const [name, setName] = useState('document');
  const [pageSize, setPageSize] = useState<'a4' | 'letter'>('a4');
  const [fontSize, setFontSize] = useState<'10' | '11' | '12'>('11');
  const [margin, setMargin] = useState<'normal' | 'narrow'>('normal');
  const [pageNumbers, setPageNumbers] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (intent?.data.format === 'html') setFormat('html');
  }, [intent?.seq, intent?.data.format]);

  const loadFile = async (f: File) => {
    const text = await f.text();
    setFormat(/\.html?$/i.test(f.name) ? 'html' : 'markdown');
    setSrc(text);
    setName(stripExt(f.name));
  };
  useInbox('pdf:markdown', (files) => void loadFile(files[0]));

  const preview = useMemo(() => {
    const html = format === 'markdown' ? (marked.parse(src, { async: false, gfm: true }) as string) : src;
    return safeFragment(html);
  }, [src, format]);
  const paper = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => paper.current?.replaceChildren(preview.cloneNode(true)), [preview]);

  const create = async () => {
    setBusy(true);
    try {
      await runTask(
        { title: `Create ${name || 'document'}.pdf`, module: 'pdf', tool: 'markdown' },
        async ({ tick }) => {
          const bytes = await renderPdf(parseDocument(src, format), {
            pageSize,
            fontSize: Number(fontSize),
            margin: margin === 'normal' ? 64 : 40,
            pageNumbers,
          });
          tick(null, 'Choose where to save');
          const p = await saveBytes(`${safeFileName(name || 'document')}.pdf`, bytes, PDF_FILTER);
          if (p) toast.ok('PDF created', { label: 'Show', run: () => void revealPath(p) });
          return saved(p, bytes.length);
        },
        (r) => r,
      );
    } catch (e) {
      if (!isCancelled(e)) toast.error(`Could not create PDF: ${errMsg(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1">
      <HeaderAction>
        <Button variant="primary" icon={<FileDown className="size-4" />} loading={busy} disabled={!src.trim()} onClick={() => void create()}>
          Create PDF
        </Button>
      </HeaderAction>
      <div className="grid min-w-0 flex-1 grid-cols-2">
        <div className="flex min-h-0 flex-col gap-3 border-r border-line p-5">
          <div className="flex items-center gap-2">
            <Segmented size="sm" value={format} onChange={setFormat} options={[{ value: 'markdown', label: 'Markdown' }, { value: 'html', label: 'HTML' }]} />
            <span className="ml-auto text-caption text-subtle">{src.length.toLocaleString()} chars</span>
          </div>
          <textarea className="textarea min-h-0 flex-1" spellCheck={false} value={src} onChange={(e) => setSrc(e.target.value)} />
          <Dropzone compact accept=".md,.markdown,.txt,.html,.htm" multiple={false} onFiles={(f) => void loadFile(f[0])} title="Open a .md or .html file" icon={<FileText className="size-4" />} />
        </div>
        <div className="min-h-0 overflow-y-auto bg-sidebar p-6">
          {/* A "paper" preview; the PDF uses the same structure with print typography. */}
          <div ref={paper} className="md-preview mx-auto max-w-[620px] rounded-lg bg-white px-10 py-9 text-zinc-900 shadow-pop [&_a]:text-blue-700 [&_blockquote]:text-zinc-500 [&_code]:bg-zinc-100 [&_pre]:border-zinc-200 [&_pre]:bg-zinc-100 [&_td]:border-zinc-200 [&_th]:border-zinc-200" onClick={(e) => e.target instanceof Element && e.target.closest('a') && e.preventDefault()} />
        </div>
      </div>
      <aside className="flex w-[260px] shrink-0 flex-col gap-4 overflow-y-auto border-l border-line bg-sidebar p-5">
        <Field label="File name">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Page">
          <Segmented full size="sm" value={pageSize} onChange={setPageSize} options={[{ value: 'a4', label: 'A4' }, { value: 'letter', label: 'Letter' }]} />
        </Field>
        <Field label="Text size">
          <Segmented full size="sm" value={fontSize} onChange={setFontSize} options={[{ value: '10', label: 'Small' }, { value: '11', label: 'Normal' }, { value: '12', label: 'Large' }]} />
        </Field>
        <Field label="Margins">
          <Segmented full size="sm" value={margin} onChange={setMargin} options={[{ value: 'normal', label: 'Normal' }, { value: 'narrow', label: 'Narrow' }]} />
        </Field>
        <Switch checked={pageNumbers} onChange={setPageNumbers} label="Page numbers" />
        <div className="text-caption leading-relaxed text-subtle">Latin, Greek and Cyrillic text is embedded. Other scripts show as “?”: use the Text Scanner for those.</div>
      </aside>
    </div>
  );
}
