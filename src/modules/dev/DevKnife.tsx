import { lazy } from 'react';
import { Binary, Braces, CalendarClock, Code2, Diff, FileJson, KeyRound, Palette, Regex, Shuffle, Wand2 } from 'lucide-react';
import { Segmented, ToolHeader } from '../../components/ui';
import { LazyPanes } from '../../components/LazyPanes';
import { useNav } from '../../lib/nav';

const TABS = [
  { value: 'auto', label: 'Auto', icon: <Wand2 className="size-3.5" />, desc: 'Paste anything: JSON, JWT, Base64, URLs, timestamps, cron and colors are recognized and decoded.' },
  { value: 'json', label: 'JSON', icon: <Braces className="size-3.5" />, desc: 'Format, validate, minify and diff JSON.' },
  { value: 'convert', label: 'YAML/CSV', icon: <FileJson className="size-3.5" />, desc: 'Convert data between JSON, YAML and CSV.' },
  { value: 'jwt', label: 'JWT', icon: <KeyRound className="size-3.5" />, desc: 'Decode, inspect and verify JSON Web Tokens.' },
  { value: 'diff', label: 'Diff', icon: <Diff className="size-3.5" />, desc: 'Side-by-side text diff with word highlights.' },
  { value: 'regex', label: 'Regex & Encode', icon: <Regex className="size-3.5" />, desc: 'Regex tester with match highlights; Base64, URL encoding and hashes.' },
  { value: 'gen', label: 'Generate', icon: <Shuffle className="size-3.5" />, desc: 'Strong passwords, UUID v4/v7 and file checksums.' },
  { value: 'bits', label: 'Time & Bases', icon: <Binary className="size-3.5" />, desc: 'Unix time, number bases, bitwise ops, ASCII/Unicode.' },
  { value: 'cron', label: 'Cron', icon: <CalendarClock className="size-3.5" />, desc: 'Explain a cron expression in plain English and preview its next runs.' },
  { value: 'color', label: 'Color', icon: <Palette className="size-3.5" />, desc: 'Convert colors, check WCAG contrast and build tint scales.' },
  { value: 'card', label: 'Code Card', icon: <Code2 className="size-3.5" />, desc: 'Turn a snippet into a crisp, shareable PNG.' },
] as const;
type Tab = (typeof TABS)[number]['value'];

// One chunk per tab (Code Card pulls in the syntax highlighter, for example).
const PANES = [
  { value: 'auto' as const, Component: lazy(() => import('./AutoTool')) },
  { value: 'json' as const, Component: lazy(() => import('./JsonTool')) },
  { value: 'convert' as const, Component: lazy(() => import('./ConvertTool')) },
  { value: 'jwt' as const, Component: lazy(() => import('./JwtTool')) },
  { value: 'diff' as const, Component: lazy(() => import('./TextDiffTool')) },
  { value: 'regex' as const, Component: lazy(() => import('./RegexTool')) },
  { value: 'gen' as const, Component: lazy(() => import('./GenTool')) },
  { value: 'bits' as const, Component: lazy(() => import('./BitsTool')) },
  { value: 'cron' as const, Component: lazy(() => import('./CronTool')) },
  { value: 'color' as const, Component: lazy(() => import('./ColorTool')) },
  { value: 'card' as const, Component: lazy(() => import('./CodeCardTool')) },
];

export default function DevKnife() {
  const nav = useNav();
  const tab = (TABS.some((t) => t.value === nav.tools.dev) ? nav.tools.dev : 'auto') as Tab;
  return (
    <>
      <ToolHeader
        title="Dev Knife"
        description={
          <>
            {TABS.find((t) => t.value === tab)!.desc} <span className="text-subtle">Runs locally; nothing leaves this device.</span>
          </>
        }
        tabs={<Segmented scroll value={tab} onChange={(v) => nav.go('dev', v)} options={TABS.map(({ value, label, icon }) => ({ value, label, icon }))} />}
      />
      <LazyPanes active={tab} panes={PANES} />
    </>
  );
}
