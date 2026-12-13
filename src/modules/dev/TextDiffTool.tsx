import { useEffect, useMemo, useState, type DragEvent, type ReactNode } from 'react';
import { useIntent } from '../../lib/nav';
import { ArrowLeftRight } from 'lucide-react';
import { Badge, cx, IconButton, Segmented, Switch } from '../../components/ui';
import { diffLines, type DiffOp } from '../../lib/diff';
import { errMsg } from '../../lib/format';

const LEFT = `MK Toolbox
Offline PDF studio
Media downloader with yt-dlp
OCR for English
QR codes`;
const RIGHT = `MK Toolbox
Offline PDF studio with page grid
Media Studio with yt-dlp
OCR for English and Hindi
QR Studio with logos & gradients
Smart clipboard`;

interface Row {
  left?: { n: number; text: string };
  right?: { n: number; text: string };
  kind: 'same' | 'del' | 'add' | 'change';
}

/** Pair deletions with the additions that follow them, for a side-by-side view. */
function toRows(ops: DiffOp[], a: string[], b: string[]): Row[] {
  const rows: Row[] = [];
  let li = 0;
  let ri = 0;
  for (let i = 0; i < ops.length; ) {
    if (ops[i].type === 'same') {
      rows.push({ kind: 'same', left: { n: ++li, text: a[li - 1] }, right: { n: ++ri, text: b[ri - 1] } });
      i++;
      continue;
    }
    const dels: string[] = [];
    const adds: string[] = [];
    while (i < ops.length && ops[i].type === 'del') dels.push(ops[i++].text);
    while (i < ops.length && ops[i].type === 'add') adds.push(ops[i++].text);
    for (let k = 0; k < Math.max(dels.length, adds.length); k++) {
      const l = k < dels.length ? { n: ++li, text: a[li - 1] } : undefined;
      const r = k < adds.length ? { n: ++ri, text: b[ri - 1] } : undefined;
      rows.push({ kind: l && r ? 'change' : l ? 'del' : 'add', left: l, right: r });
    }
  }
  return rows;
}

/** Word-level highlight of what changed inside a modified line. */
function wordDiff(a: string, b: string, side: 'left' | 'right'): ReactNode {
  const ta = a.split(/(\s+|[^\w\s])/).filter(Boolean);
  const tb = b.split(/(\s+|[^\w\s])/).filter(Boolean);
  if (ta.length * tb.length > 40_000) return side === 'left' ? a : b;
  const ops = diffLines(ta, tb);
  return ops
    .filter((o) => o.type === 'same' || (side === 'left' ? o.type === 'del' : o.type === 'add'))
    .map((o, i) =>
      o.type === 'same' ? (
        <span key={i}>{o.text}</span>
      ) : (
        <mark key={i} className={cx('rounded-sm text-inherit', side === 'left' ? 'bg-err/30' : 'bg-ok/30')}>
          {o.text}
        </mark>
      ),
    );
}

export default function TextDiffTool() {
  const intent = useIntent('dev', 'diff');
  const [left, setLeft] = useState(LEFT);
  const [right, setRight] = useState(RIGHT);
  useEffect(() => {
    if (intent?.data.left) {
      setLeft(intent.data.left);
      setRight('');
    }
  }, [intent?.seq]);
  const [ignoreWs, setIgnoreWs] = useState(false);
  const [ignoreCase, setIgnoreCase] = useState(false);
  const [view, setView] = useState<'split' | 'unified'>('split');

  const result = useMemo(() => {
    const a = left.split(/\r?\n/);
    const b = right.split(/\r?\n/);
    const norm = (s: string) => {
      let t = ignoreWs ? s.replace(/\s+/g, ' ').trim() : s;
      if (ignoreCase) t = t.toLowerCase();
      return t;
    };
    try {
      const ops = diffLines(a.map(norm), b.map(norm));
      const rows = toRows(ops, a, b);
      const added = rows.filter((r) => r.right && r.kind !== 'same').length;
      const removed = rows.filter((r) => r.left && r.kind !== 'same').length;
      return { rows, added, removed };
    } catch (e) {
      return { rows: [], added: 0, removed: 0, error: errMsg(e) };
    }
  }, [left, right, ignoreWs, ignoreCase]);

  const fileDrop = (set: (s: string) => void) => ({
    onDragOver: (e: DragEvent) => e.preventDefault(),
    onDrop: (e: DragEvent) => {
      const f = e.dataTransfer.files[0];
      if (!f) return;
      e.preventDefault();
      void f.text().then(set);
    },
  });

  const cell = (side: 'left' | 'right', r: Row) => {
    const c = r[side];
    const tone = !c ? 'bg-ink/[0.015]' : r.kind === 'same' ? '' : side === 'left' ? 'bg-err/[0.08]' : 'bg-ok/[0.08]';
    return (
      <div className={cx('flex min-w-0', tone)}>
        <span className="w-10 shrink-0 pr-2 text-right text-subtle select-none">{c?.n ?? ''}</span>
        <span className="min-w-0 flex-1 pr-3 break-all whitespace-pre-wrap">
          {c && r.kind === 'change' && r.left && r.right ? wordDiff(r.left.text, r.right.text, side) : c?.text}
        </span>
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 p-6">
      <div className="grid h-[34%] min-h-[120px] grid-cols-[1fr_auto_1fr] gap-2">
        <textarea className="textarea" spellCheck={false} value={left} onChange={(e) => setLeft(e.target.value)} placeholder="Original (paste or drop a file)" {...fileDrop(setLeft)} />
        <IconButton
          label="Swap sides"
          className="self-center"
          onClick={() => {
            setLeft(right);
            setRight(left);
          }}
        >
          <ArrowLeftRight className="size-3.5" />
        </IconButton>
        <textarea className="textarea" spellCheck={false} value={right} onChange={(e) => setRight(e.target.value)} placeholder="Changed (paste or drop a file)" {...fileDrop(setRight)} />
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Segmented size="sm" value={view} onChange={setView} options={[{ value: 'split', label: 'Side by side' }, { value: 'unified', label: 'Unified' }]} />
        <Switch checked={ignoreWs} onChange={setIgnoreWs} label="Ignore whitespace" />
        <Switch checked={ignoreCase} onChange={setIgnoreCase} label="Ignore case" />
        <div className="ml-auto flex gap-2">
          <Badge tone="ok">+{result.added}</Badge>
          <Badge tone="err">−{result.removed}</Badge>
          {result.added + result.removed === 0 && !result.error && <Badge>identical</Badge>}
        </div>
      </div>
      {result.error && <div className="font-mono text-[12px] text-err">{result.error}</div>}
      <div className="selectable min-h-0 flex-1 overflow-auto rounded-xl border border-line bg-panel py-1 font-mono text-[12px] leading-[1.65]">
        {view === 'split'
          ? result.rows.map((r, i) => (
              <div key={i} className="grid grid-cols-2 divide-x divide-line">
                {cell('left', r)}
                {cell('right', r)}
              </div>
            ))
          : result.rows.flatMap((r, i) =>
              r.kind === 'same'
                ? [
                    <div key={i} className="flex text-muted">
                      <span className="w-6 shrink-0 text-center text-subtle"> </span>
                      <span className="whitespace-pre-wrap">{r.left!.text}</span>
                    </div>,
                  ]
                : [
                    r.left && (
                      <div key={`${i}-l`} className="flex bg-err/[0.08]">
                        <span className="w-6 shrink-0 text-center text-err">−</span>
                        <span className="break-all whitespace-pre-wrap">{r.right ? wordDiff(r.left.text, r.right.text, 'left') : r.left.text}</span>
                      </div>
                    ),
                    r.right && (
                      <div key={`${i}-r`} className="flex bg-ok/[0.08]">
                        <span className="w-6 shrink-0 text-center text-ok">+</span>
                        <span className="break-all whitespace-pre-wrap">{r.left ? wordDiff(r.left.text, r.right.text, 'right') : r.right.text}</span>
                      </div>
                    ),
                  ],
            )}
      </div>
    </div>
  );
}
