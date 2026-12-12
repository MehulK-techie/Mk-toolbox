import { lazy } from 'react';
import { Binary, Braces, Code2, Diff, FileJson, KeyRound, Regex, Shuffle } from 'lucide-react';
import { Segmented, ToolHeader } from '../../components/ui';
import { LazyPanes } from '../../components/LazyPanes';
import { useNav } from '../../lib/nav';

const TABS = [
  { value: 'json', label: 'JSON', icon: <Braces className="size-3.5" />, desc: 'Format, validate and diff JSON.' },
  { value: 'convert', label: 'JSON/YAML/CSV', icon: <FileJson className="size-3.5" />, desc: 'Convert data between JSON, YAML and CSV.' },
  { value: 'jwt', label: 'JWT', icon: <KeyRound className="size-3.5" />, desc: 'Decode and inspect JSON Web Tokens.' },
  { value: 'regex', label: 'Regex & Encoding', icon: <Regex className="size-3.5" />, desc: 'Test regular expressions; Base64 and URL encoding.' },
  { value: 'diff', label: 'Diff', icon: <Diff className="size-3.5" />, desc: 'Compare two texts line by line with word highlights.' },
  { value: 'bits', label: 'Bits & Bases', icon: <Binary className="size-3.5" />, desc: "Number bases, two's complement, bitwise ops and shifts, ASCII/Unicode, Unix time." },
  { value: 'gen', label: 'Generators', icon: <Shuffle className="size-3.5" />, desc: 'Strong passwords, UUID v4/v7 and file checksums.' },
  { value: 'card', label: 'Code Card', icon: <Code2 className="size-3.5" />, desc: 'Turn a snippet into a crisp, shareable PNG.' },
] as const;
type Tab = (typeof TABS)[number]['value'];

// One chunk per tab (Code Card pulls in the syntax highlighter, for example).
const PANES = [
  { value: 'json' as const, Component: lazy(() => import('./JsonTool')) },
  { value: 'convert' as const, Component: lazy(() => import('./ConvertTool')) },
  { value: 'jwt' as const, Component: lazy(() => import('./JwtTool')) },
  { value: 'regex' as const, Component: lazy(() => import('./RegexTool')) },
  { value: 'diff' as const, Component: lazy(() => import('./TextDiffTool')) },
  { value: 'bits' as const, Component: lazy(() => import('./BitsTool')) },
  { value: 'gen' as const, Component: lazy(() => import('./GenTool')) },
  { value: 'card' as const, Component: lazy(() => import('./CodeCardTool')) },
];

export default function DevKnife() {
  const nav = useNav();
  const tab = (TABS.some((t) => t.value === nav.tools.dev) ? nav.tools.dev : 'json') as Tab;
  return (
    <>
      <ToolHeader
        title="Dev Knife"
        description={
          <>
            {TABS.find((t) => t.value === tab)!.desc} <span className="text-subtle">Runs locally; nothing leaves this machine.</span>
          </>
        }
        tabs={<Segmented scroll value={tab} onChange={(v) => nav.go('dev', v)} options={TABS.map(({ value, label, icon }) => ({ value, label, icon }))} />}
      />
      <LazyPanes active={tab} panes={PANES} />
    </>
  );
}
