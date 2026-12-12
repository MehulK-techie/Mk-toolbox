import { Braces, Code2, Diff, FileJson, KeyRound, Regex, Shuffle } from 'lucide-react';
import { Segmented, ToolHeader } from '../../components/ui';
import { useNav } from '../../lib/nav';
import JsonTool from './JsonTool';
import ConvertTool from './ConvertTool';
import JwtTool from './JwtTool';
import RegexTool from './RegexTool';
import TextDiffTool from './TextDiffTool';
import GenTool from './GenTool';
import CodeCardTool from './CodeCardTool';

const TABS = [
  { value: 'json', label: 'JSON', icon: <Braces className="size-3.5" />, desc: 'Format, validate and diff JSON.' },
  { value: 'convert', label: 'JSON/YAML/CSV', icon: <FileJson className="size-3.5" />, desc: 'Convert data between JSON, YAML and CSV.' },
  { value: 'jwt', label: 'JWT', icon: <KeyRound className="size-3.5" />, desc: 'Decode and inspect JSON Web Tokens.' },
  { value: 'regex', label: 'Regex & Encoding', icon: <Regex className="size-3.5" />, desc: 'Test regular expressions; Base64 and URL encoding.' },
  { value: 'diff', label: 'Diff', icon: <Diff className="size-3.5" />, desc: 'Compare two texts line by line with word highlights.' },
  { value: 'gen', label: 'Generators', icon: <Shuffle className="size-3.5" />, desc: 'Strong passwords, UUID v4/v7 and file checksums.' },
  { value: 'card', label: 'Code Card', icon: <Code2 className="size-3.5" />, desc: 'Turn a snippet into a crisp, shareable PNG.' },
] as const;
type Tab = (typeof TABS)[number]['value'];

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
        tabs={<Segmented value={tab} onChange={(v) => nav.go('dev', v)} options={TABS.map(({ value, label, icon }) => ({ value, label, icon }))} />}
      />
      {TABS.map((t) => (
        <div key={t.value} className="flex min-h-0 flex-1 flex-col" hidden={tab !== t.value}>
          {t.value === 'json' && <JsonTool />}
          {t.value === 'convert' && <ConvertTool />}
          {t.value === 'jwt' && <JwtTool />}
          {t.value === 'regex' && <RegexTool />}
          {t.value === 'diff' && <TextDiffTool />}
          {t.value === 'gen' && <GenTool />}
          {t.value === 'card' && <CodeCardTool />}
        </div>
      ))}
    </>
  );
}
