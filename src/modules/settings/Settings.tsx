import { useEffect, useState, type ReactNode } from 'react';
import { ArrowUpCircle, AudioLines, Check, Copy, Download, ExternalLink, FileUp, FolderOpen, Info, Monitor, Moon, RefreshCw, ScrollText, Send, ShieldCheck, SlidersHorizontal, Sun, Terminal, type LucideIcon } from 'lucide-react';
import { Badge, Button, cx, Notice, Progress, Segmented, Select, Skeleton, Spinner, Switch, ToolHeader, useToast } from '../../components/ui';
import { clearClipboard } from '../../components/Clipboard';
import { TranscriptionSettings } from '../../components/WhisperSetup';
import { clipboardStore, useClipboardState } from '../../lib/clipboard';
import { confirmAction } from '../../lib/confirm';
import { useIntent } from '../../lib/nav';
import { INSTALL, installOs, useSystem } from '../../lib/system';
import { setThemePref, useThemePref, type ThemePref } from '../../lib/theme';
import { useUpdates } from '../../lib/updates';
import { RELEASES_URL } from '../../lib/updater';
import { backupNow } from '../../lib/store';
import { api, copyText, isTauri, openExternal, pickFiles, revealPath, type BinaryName } from '../../lib/tauri';
import { errMsg, formatBytes } from '../../lib/format';
import { isAndroid, kbdLabel, shortcut } from '../../lib/platform';
import { setDevTools, useDevTools } from '../../lib/devmode';
import { COOKIE_BROWSERS, cookieLabel, setCookiePrefs, useCookiePrefs, type CookieSource } from '../../lib/mediaPrefs';

type Page = 'general' | 'environment' | 'transcription' | 'downloader' | 'security' | 'updates' | 'diagnostics' | 'about';

const PAGES: { id: Page; label: string; icon: LucideIcon; body: () => ReactNode; desktop?: boolean }[] = [
  { id: 'general', label: 'General', icon: SlidersHorizontal, body: () => <General /> },
  { id: 'environment', label: 'Environment', icon: Terminal, body: () => <Environment />, desktop: true },
  { id: 'transcription', label: 'Transcription', icon: AudioLines, body: () => <Transcription />, desktop: true },
  { id: 'downloader', label: 'Downloader', icon: Download, body: () => <DownloaderPrefs />, desktop: true },
  { id: 'security', label: 'Security & privacy', icon: ShieldCheck, body: () => <Security /> },
  { id: 'updates', label: 'Updates', icon: ArrowUpCircle, body: () => <Updates /> },
  { id: 'diagnostics', label: 'Diagnostics', icon: ScrollText, body: () => <Diagnostics /> },
  { id: 'about', label: 'About', icon: Info, body: () => <About /> },
];
const LIST = PAGES.filter((p) => !(isAndroid && p.desktop));
/** Older links pointed at single cards. */
const ALIAS: Record<string, Page> = { theme: 'general', devtools: 'general', shortcuts: 'general', system: 'environment', clipboard: 'security' };

function Section({ title, children, desc, action }: { title: string; desc?: ReactNode; action?: ReactNode; children?: ReactNode }) {
  return (
    <section className="card">
      <div className="flex items-start justify-between gap-4 px-4 pt-3.5 pb-3">
        <div className="min-w-0">
          <h2 className="text-body font-semibold">{title}</h2>
          {desc && <p className="text-small text-subtle">{desc}</p>}
        </div>
        {action}
      </div>
      {children && <div className="flex flex-col gap-4 px-4 pb-4">{children}</div>}
    </section>
  );
}

export default function Settings() {
  const intent = useIntent('settings');
  const [page, setPage] = useState<Page>('general');

  useEffect(() => {
    const s = intent?.data.section;
    const to = s ? (ALIAS[s] ?? LIST.find((p) => p.id === s)?.id) : undefined;
    if (to) setPage(to);
  }, [intent?.seq, intent?.data.section]);

  const cur = LIST.find((p) => p.id === page) ?? LIST[0];
  return (
    <>
      <ToolHeader title="Settings & security" />
      <div className="flex min-h-0 flex-1 max-md:flex-col">
        <nav aria-label="Settings sections" className="hidden w-48 shrink-0 flex-col gap-px overflow-y-auto border-r border-line p-3 md:flex">
          {LIST.map((p) => (
            <button
              key={p.id}
              type="button"
              data-testid={`settings-tab-${p.id}`}
              aria-current={p.id === cur.id ? 'page' : undefined}
              onClick={() => setPage(p.id)}
              className={cx('flex h-8 shrink-0 items-center gap-2.5 rounded-md px-2 text-left text-body transition-colors duration-100', p.id === cur.id ? 'bg-ink/[0.08] font-medium text-fg' : 'text-muted hover:bg-ink/[0.04] hover:text-fg')}
            >
              <p.icon className={cx('size-4', p.id === cur.id && 'text-accent')} strokeWidth={1.75} aria-hidden />
              {p.label}
            </button>
          ))}
        </nav>
        <div className="px-4 pt-4 md:hidden">
          <Select<Page> label="Settings section" value={cur.id} onChange={setPage} options={LIST.map((p) => ({ value: p.id, label: p.label }))} />
        </div>
        <div key={cur.id} data-testid={`settings-${cur.id}`} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-2xl flex-col gap-4 p-4 md:p-6">{cur.body()}</div>
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- General

function General() {
  const pref = useThemePref();
  const dev = useDevTools();
  return (
    <>
      <Section title="Theme">
        <Segmented<ThemePref>
          full
          label="Theme"
          value={pref}
          onChange={setThemePref}
          options={[
            { value: 'dark', label: 'Dark', icon: <Moon className="size-3.5" /> },
            { value: 'light', label: 'Light', icon: <Sun className="size-3.5" /> },
            { value: 'system', label: 'Match system', icon: <Monitor className="size-3.5" /> },
          ]}
        />
      </Section>
      <Section title="Developer tools">
        <Switch checked={dev} onChange={setDevTools} label="Show developer tools" hint="JSON, JWT, regex, API tester, whiteboard and more, in the sidebar and in search." />
      </Section>
      {!isAndroid && (
        <Section title="Keyboard shortcuts">
          <dl className="grid gap-x-8 gap-y-2 sm:grid-cols-2">
            {SHORTCUTS.map(([label, keys]) => (
              <div key={label} className="flex items-center justify-between gap-3 text-body">
                <dt className="text-muted">{label}</dt>
                <dd className="kbd shrink-0">{keys}</dd>
              </div>
            ))}
          </dl>
        </Section>
      )}
    </>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Command palette', kbdLabel('K')],
  ['Clipboard history', shortcut('V', 'shift')],
  ['Collapse sidebar', kbdLabel('B')],
  ['Home', kbdLabel('0')],
  ['PDF, QR, Images, Scanner, Downloader', `${kbdLabel('1')} – ${kbdLabel('5')}`],
  ['Reels, Developer, Notes, Whiteboard', `${kbdLabel('6')} – ${kbdLabel('9')}`],
  ['Settings', kbdLabel(',')],
  ['Paste a file, picture or link on Home', kbdLabel('V')],
];


// ------------------------------------------------------------ Environment

const USED_FOR: Record<BinaryName, string> = {
  'yt-dlp': 'Video downloader',
  ffmpeg: 'Trimming, conversion, clips, transcripts',
  tesseract: 'Faster text recognition',
  whisper: 'External transcription engine',
};
const OPTIONAL: BinaryName[] = ['tesseract', 'whisper'];

/** Which helper programs were found, and how to install the missing ones. */
function Environment() {
  const { report, loading, refresh } = useSystem();
  const toast = useToast();
  const os = installOs(report?.os);
  const launch = async () => {
    try {
      await api.launchLocalSend();
      toast.ok('LocalSend is open');
    } catch (e) {
      toast.error(errMsg(e));
    }
  };
  return (
    <>
      {!isTauri && (
        <Notice tone="info" title="Running in a browser">
          Helper programs are only used by the desktop app.
        </Notice>
      )}
      <Section
        title="Helper programs"
        desc="Bundled copies are used first, then the ones on your PATH."
        action={
          <Button size="sm" loading={loading} icon={<RefreshCw className="size-3.5" />} onClick={() => void refresh()}>
            Check again
          </Button>
        }
      >
        {!report ? (
          <Skeleton rows={4} />
        ) : (
          <div className="flex flex-col divide-y divide-line rounded-md border border-line">
            {report.binaries.map((b) => {
              const optional = OPTIONAL.includes(b.name);
              return (
                <div key={b.name} data-testid={`env-${b.name}`} className="flex flex-col gap-2 px-3 py-2.5">
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className="font-mono text-body">{b.name}</span>
                        {b.version && <span className="truncate font-mono text-caption text-subtle tabular-nums">{b.version.replace(/^(ffmpeg version|tesseract)\s*/i, '').split(' ')[0]}</span>}
                      </div>
                      <div className="truncate text-small text-subtle" title={b.path ?? undefined}>
                        {b.path ? <span className="font-mono text-caption">{b.source === 'bundled' ? 'Included with the app' : b.path}</span> : USED_FOR[b.name]}
                      </div>
                    </div>
                    <Badge tone={b.found ? 'ok' : optional ? 'neutral' : 'err'}>{b.found ? 'Found' : optional ? 'Not installed (optional)' : 'Missing'}</Badge>
                  </div>
                  {!b.found && isTauri && (
                    <>
                      <InstallCmd cmd={INSTALL[b.name][os]} />
                      {INSTALL[b.name].note && <p className="text-small text-subtle">{INSTALL[b.name].note}</p>}
                    </>
                  )}
                </div>
              );
            })}
            <div data-testid="env-localsend" className="flex flex-col gap-2 px-3 py-2.5">
              <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="text-body">LocalSend</div>
                  <div className="text-small text-subtle">Send files to a phone over Wi-Fi</div>
                </div>
                {report.localsend ? (
                  <Button size="sm" icon={<Send className="size-3.5" />} onClick={() => void launch()}>
                    Open
                  </Button>
                ) : (
                  <Badge>Not installed (optional)</Badge>
                )}
              </div>
              {!report.localsend && isTauri && <InstallCmd cmd={INSTALL.localsend[os]} />}
            </div>
          </div>
        )}
      </Section>
    </>
  );
}

function InstallCmd({ cmd }: { cmd: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        await copyText(cmd);
        setDone(true);
        setTimeout(() => setDone(false), 1300);
      }}
      aria-label={`Copy: ${cmd}`}
      className="group flex items-center gap-2 rounded-md border border-line bg-canvas px-2.5 py-1.5 text-left font-mono text-caption hover:border-accent/50"
    >
      <span className="text-subtle">$</span>
      <span className="selectable min-w-0 flex-1 truncate">{cmd}</span>
      {done ? <Check className="size-3.5 shrink-0 text-ok" /> : <Copy className="size-3.5 shrink-0 opacity-50 group-hover:opacity-100" />}
    </button>
  );
}

/** Login session for the Downloader (Instagram, private posts). */
function DownloaderPrefs() {
  const prefs = useCookiePrefs();
  const toast = useToast();
  const options: { value: CookieSource; label: string }[] = [{ value: '', label: 'Off' }, ...COOKIE_BROWSERS.map((b) => ({ value: b, label: cookieLabel(b) })), { value: 'file', label: 'cookies.txt' }];
  return (
    <Section title="Downloader login" desc="Instagram and private posts only open for signed-in accounts. MK Toolbox can use the session from your browser.">
      <div className="flex flex-col gap-1.5">
        <span className="label">Use the session from</span>
        <Segmented<CookieSource> scroll value={prefs.source} onChange={(v) => setCookiePrefs({ source: v })} options={options} />
      </div>
      {prefs.source === 'file' && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="selectable min-w-0 flex-1 truncate rounded-lg border border-line bg-raised px-2.5 py-1.5 font-mono text-small text-muted">{prefs.file || 'No file chosen'}</span>
          <Button
            size="sm"
            icon={<FileUp className="size-3.5" />}
            onClick={async () => {
              if (!isTauri) return void toast.error('Importing cookies.txt needs the desktop app');
              const [f] = await pickFiles({ title: 'Choose a cookies.txt file', filters: [{ name: 'cookies.txt', extensions: ['txt'] }] });
              if (f) setCookiePrefs({ file: f, source: 'file' });
            }}
          >
            Import cookies.txt
          </Button>
        </div>
      )}
      <p className="text-small text-subtle">
        {prefs.source === 'file'
          ? 'Export it with a "Get cookies.txt" browser extension while signed in to Instagram.'
          : prefs.source
            ? `Stay signed in to Instagram in ${cookieLabel(prefs.source)}. Close ${cookieLabel(prefs.source)} first if a download says the cookie database is locked.`
            : 'Public videos download without this.'}
      </p>
    </Section>
  );
}

function Transcription() {
  return (
    <Section title="Transcription" desc="Speech to text for the Transcript maker and Reel visualizer. Models download once and are checked against a known SHA-256; audio never leaves this computer.">
      <TranscriptionSettings />
    </Section>
  );
}

// --------------------------------------------------------------- Security

function Security() {
  const { paused, persist, items } = useClipboardState();
  const toast = useToast();
  const [access, setAccess] = useState<[number, string[]] | null>(null);
  const load = () => void api.listAccess().then(setAccess, () => setAccess([0, []]));
  useEffect(() => {
    if (isTauri) load();
  }, []);
  const [files, folders] = access ?? [0, []];

  const revoke = async () => {
    const ok = await confirmAction({
      title: 'Forget chosen files and folders?',
      body: `MK Toolbox will ask again before it uses them. Nothing is deleted. ${files} file${files === 1 ? '' : 's'} and ${folders.length} folder${folders.length === 1 ? '' : 's'} are affected.`,
      items: folders,
      confirm: 'Forget access',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.clearAccess();
      load();
      toast.ok('Access cleared');
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  return (
    <>
      {isTauri && !isAndroid && (
        <Section
          title="File access"
          desc="MK Toolbox can only use files and folders you chose in a dialog, plus Downloads/MK-Toolbox."
          action={
            <Button size="sm" variant="danger" disabled={!access || (!files && !folders.length)} onClick={() => void revoke()}>
              Forget access
            </Button>
          }
        >
          <div className="text-small text-muted tabular-nums">
            {access ? `${files} file${files === 1 ? '' : 's'} and ${folders.length} folder${folders.length === 1 ? '' : 's'} remembered` : 'Loading'}
          </div>
          {folders.length > 0 && (
            <ul className="selectable flex max-h-40 flex-col gap-1 overflow-y-auto rounded-md border border-line bg-canvas px-3 py-2 font-mono text-caption text-muted">
              {folders.map((f) => (
                <li key={f} className="break-all">
                  {f}
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
      <Section
        title="Clipboard history"
        desc="Kept on this device only. It can contain passwords you copied, so pause it or turn off saving if that worries you."
        action={
          <Button size="sm" variant="danger" disabled={!items.some((i) => !i.pinned)} onClick={() => void clearClipboard()}>
            Clear
          </Button>
        }
      >
        <Switch checked={!paused} onChange={(v) => clipboardStore.setPaused(!v)} label="Record what I copy" hint={`${items.length} items stored`} />
        <Switch checked={persist} onChange={(v) => clipboardStore.setPersist(v)} label="Keep history after restart" hint="Off: history is forgotten when the app closes" />
      </Section>
      <Section title="What uses the internet">
        <ul className="flex list-disc flex-col gap-1.5 pl-4 text-body text-muted">
          <li>Video downloader, for the links you paste</li>
          <li>API tester, for the requests you send</li>
          <li>Update checks, to github.com</li>
          <li>Whisper models, once per model from huggingface.co</li>
        </ul>
        <p className="text-small text-subtle">Everything else works offline. There are no accounts, no tracking and no crash reports.</p>
      </Section>
    </>
  );
}

function Updates() {
  const { inApp, state, check, apply } = useUpdates();
  const checking = state.kind === 'checking';
  const openReleases = () => void openExternal(`${RELEASES_URL}/latest`);
  return (
    <Section title="Updates" desc={`This is MK Toolbox v${__APP_VERSION__}.`}>
      {state.kind === 'available' || state.kind === 'installing' ? (
        <div data-testid="update-available" className="flex flex-col gap-3 rounded-lg border border-accent/25 bg-accent/[0.07] p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-body font-medium">Version {state.update.version}</span>
            <span className="font-mono text-caption text-subtle">from v{__APP_VERSION__}</span>
          </div>
          {state.update.notes && (
            <div className="selectable max-h-36 overflow-y-auto rounded-lg border border-line bg-canvas px-3 py-2 text-small whitespace-pre-line text-muted">{state.update.notes}</div>
          )}
          {state.kind === 'installing' ? (
            <div className="flex flex-col gap-1.5">
              <Progress value={(state.progress ?? 0) * 100} indeterminate={state.progress === null} />
              <span className="text-small text-subtle">Downloading and verifying… the app restarts when it's done.</span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" icon={<ArrowUpCircle className="size-4" />} onClick={() => void apply()}>
                {state.update.source === 'native' && state.update.signed ? 'Download & Restart' : state.update.asset ? `Download ${state.update.asset.name.split('.').pop()?.toUpperCase()}` : 'Open release'}
              </Button>
              <Button variant="ghost" icon={<ExternalLink className="size-3.5" />} onClick={() => void openExternal(state.update.releaseUrl)}>
                Release notes
              </Button>
            </div>
          )}
          {state.update.source === 'github' && state.kind === 'available' && (
            <p className="text-small text-subtle">
              {isAndroid ? 'Open the downloaded .apk to install over the current app; your data is kept.' : 'This build installs updates manually: run the downloaded installer over the current version.'}
              {state.update.asset && <span className="font-mono"> ({state.update.asset.name}, {formatBytes(state.update.asset.size)})</span>}
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button data-testid="check-updates" icon={checking ? <Spinner className="size-3.5" /> : <RefreshCw className="size-3.5" />} disabled={checking} onClick={() => void check(true)}>
              {checking ? 'Checking' : 'Check for Updates'}
            </Button>
            {state.kind === 'latest' && (
              <span data-testid="update-latest" className="animate-fade-in flex items-center gap-1.5 text-body text-ok">
                <Check className="size-3.5" /> You're on the latest version (v{__APP_VERSION__})
              </span>
            )}
          </div>
          {state.kind === 'error' && (
            <Notice
              testId="update-error"
              tone="warn"
              title="Couldn't check for updates"
              actions={
                <Button size="sm" icon={<ExternalLink className="size-3.5" />} onClick={openReleases}>
                  Open GitHub Releases
                </Button>
              }
            >
              {state.message}
            </Notice>
          )}
        </div>
      )}
      <p className="text-small text-subtle">
        {inApp
          ? 'The app checks quietly 8 seconds after launch and every few hours. An update installs only if its signature is valid and its version is newer than this one.'
          : isAndroid
            ? 'The app checks GitHub Releases quietly after launch; Android updates install from the new .apk.'
            : 'In the desktop app, updates download and install in-app.'}
      </p>
    </Section>
  );
}

// ------------------------------------------------------------ Diagnostics

function Diagnostics() {
  const toast = useToast();
  const [lines, setLines] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => void api.readLog(200).then(setLines, () => setLines([]));
  useEffect(() => {
    if (isTauri) load();
  }, []);
  const backup = async () => {
    setBusy(true);
    try {
      const p = await backupNow();
      if (p) toast.ok('Backup saved', { label: 'Show', run: () => void revealPath(p).catch((e) => toast.error(errMsg(e))) });
      else toast.info('There is nothing to back up yet');
    } catch (e) {
      toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  if (!isTauri)
    return (
      <Notice tone="info" title="Logs are written by the installed app">
        Open MK Toolbox on your computer to see them.
      </Notice>
    );
  return (
    <>
      <Section
        title="Logs"
        desc="Errors and app events, kept in three files of at most 1 MB. Passwords, tokens and link parameters are removed before writing."
        action={
          <div className="flex gap-2">
            {!isAndroid && (
              <Button size="sm" icon={<FolderOpen className="size-3.5" />} onClick={() => void api.openLogs().catch((e) => toast.error(errMsg(e)))}>
                Open logs
              </Button>
            )}
            <Button size="sm" icon={<RefreshCw className="size-3.5" />} onClick={load}>
              Refresh
            </Button>
          </div>
        }
      >
        <pre data-testid="log-view" tabIndex={0} aria-label="Recent log lines" className="selectable h-72 overflow-auto rounded-md border border-line bg-canvas p-3 font-mono text-caption whitespace-pre-wrap text-muted">
          {lines === null ? 'Loading' : lines.length ? lines.map(readable).join('\n') : 'Nothing logged yet.'}
        </pre>
      </Section>
      <Section
        title="Backup"
        desc="Copies settings, whiteboard, notes and API history to a dated folder in .mk-toolbox/backups. The five newest are kept. A backup is also made before every data upgrade."
        action={
          <Button size="sm" loading={busy} onClick={() => void backup()}>
            Back up now
          </Button>
        }
      />
    </>
  );
}

/** One JSON log line as "time  LEVEL  scope  message". */
function readable(line: string): string {
  try {
    const j = JSON.parse(line) as Record<string, unknown>;
    return [String(j.ts ?? j.time ?? '').replace('T', ' ').slice(0, 19), String(j.level ?? '').toUpperCase().padEnd(5), j.scope, j.msg ?? j.message].join('  ');
  } catch {
    return line;
  }
}

function About() {
  return (
    <Section title={`MK Toolbox v${__APP_VERSION__}`} desc="File, media and developer tools that run on your own computer. MIT licensed.">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" icon={<ExternalLink className="size-3.5" />} onClick={() => void openExternal('https://github.com/MehulK-techie/Mk-toolbox')}>
          Source code
        </Button>
        <Button size="sm" icon={<ExternalLink className="size-3.5" />} onClick={() => void openExternal(RELEASES_URL)}>
          Releases
        </Button>
        <Button size="sm" icon={<ShieldCheck className="size-3.5" />} onClick={() => void openExternal('https://github.com/MehulK-techie/Mk-toolbox/blob/main/SECURITY.md')}>
          Security policy
        </Button>
      </div>
    </Section>
  );
}
