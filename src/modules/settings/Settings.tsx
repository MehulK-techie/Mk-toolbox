import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUpCircle, AudioLines, Check, Clapperboard, Code2, Info, CheckCircle2, ClipboardList, Copy, ExternalLink, FileUp, Keyboard, Monitor, Moon, Palette, RefreshCw, Send, Sun, Terminal } from 'lucide-react';
import { Badge, Button, cx, IconButton, Progress, Segmented, Spinner, Switch, ToolHeader, useToast } from '../../components/ui';
import { clipboardStore, useClipboardState } from '../../lib/clipboard';
import { useIntent } from '../../lib/nav';
import { INSTALL, installOs, useSystem } from '../../lib/system';
import { setThemePref, useThemePref, type ThemePref } from '../../lib/theme';
import { useUpdates } from '../../lib/updates';
import { RELEASES_URL } from '../../lib/updater';
import { api, copyText, isTauri, openExternal } from '../../lib/tauri';
import { errMsg, formatBytes } from '../../lib/format';
import { isAndroid, kbdLabel, shortcut } from '../../lib/platform';
import { setDevTools, useDevTools } from '../../lib/devmode';
import { COOKIE_BROWSERS, cookieLabel, setCookiePrefs, useCookiePrefs, type CookieSource } from '../../lib/mediaPrefs';
import { pickFiles } from '../../lib/tauri';
import { TranscriptionSettings } from '../../components/WhisperSetup';

function Section({ id, icon, title, children, desc }: { id: string; icon: ReactNode; title: string; desc?: string; children: ReactNode }) {
  return (
    <section id={`settings-${id}`} className="card scroll-mt-4 p-4 md:p-5">
      <div className="mb-4 flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">{icon}</span>
        <div className="min-w-0">
          <h2 className="text-[14px] font-semibold">{title}</h2>
          {desc && <p className="text-[12px] text-subtle">{desc}</p>}
        </div>
      </div>
      <div className="flex flex-col gap-4">{children}</div>
    </section>
  );
}

export default function Settings() {
  const intent = useIntent('settings');
  const dev = useDevTools();
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const s = intent?.data.section;
    if (s) requestAnimationFrame(() => document.getElementById(`settings-${s}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, [intent?.seq, intent?.data.section]);

  return (
    <>
      <ToolHeader title="Settings" description="Theme, Developer Tools, transcription, updates and clipboard privacy." />
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-4 px-4 py-5 md:px-6">
          <Appearance />
          <DeveloperMode />
          {!isAndroid && <DownloaderPrefs />}
          {!isAndroid && isTauri && <Transcription />}
          <Updates />
          <ClipboardPrefs />
          {dev && !isAndroid && <SystemTools />}
          {!isAndroid && <Shortcuts />}
          <About />
        </div>
      </div>
    </>
  );
}

function Appearance() {
  const pref = useThemePref();
  return (
    <Section id="theme" icon={<Palette className="size-4" />} title="Appearance" desc="Daylight, Dark, or match your device.">
      <Segmented<ThemePref>
        full
        value={pref}
        onChange={setThemePref}
        options={[
          { value: 'light', label: 'Light', icon: <Sun className="size-3.5" /> },
          { value: 'dark', label: 'Dark', icon: <Moon className="size-3.5" /> },
          { value: 'system', label: 'System', icon: <Monitor className="size-3.5" /> },
        ]}
      />
    </Section>
  );
}

function DeveloperMode() {
  const dev = useDevTools();
  return (
    <Section id="devtools" icon={<Code2 className="size-4" />} title="Developer Tools" desc="API Tester, Developer Utilities, Whiteboard and system binaries.">
      <Switch
        checked={dev}
        onChange={setDevTools}
        label="Show Developer Tools"
        hint={dev ? 'They appear in the sidebar, search and the More menu.' : 'Off keeps the app focused on everyday tasks.'}
      />
    </Section>
  );
}

/** Login session for the Downloader (Instagram, private posts). */
function DownloaderPrefs() {
  const prefs = useCookiePrefs();
  const toast = useToast();
  const options: { value: CookieSource; label: string }[] = [{ value: '', label: 'Off' }, ...COOKIE_BROWSERS.map((b) => ({ value: b, label: cookieLabel(b) })), { value: 'file', label: 'cookies.txt' }];
  return (
    <Section id="downloader" icon={<Clapperboard className="size-4" />} title="Downloader login" desc="Instagram and private posts need you to be signed in. MK Toolbox can borrow the session from your browser.">
      <div className="flex flex-col gap-1.5">
        <span className="label">Use the session from</span>
        <Segmented<CookieSource> scroll value={prefs.source} onChange={(v) => setCookiePrefs({ source: v })} options={options} />
      </div>
      {prefs.source === 'file' && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="selectable min-w-0 flex-1 truncate rounded-lg border border-line bg-panel-2 px-2.5 py-1.5 font-mono text-[11.5px] text-muted">{prefs.file || 'No file chosen'}</span>
          <Button
            size="sm"
            icon={<FileUp className="size-3.5" />}
            onClick={async () => {
              if (!isTauri) return toast.error('Importing cookies.txt needs the desktop app');
              const [f] = await pickFiles({ title: 'Choose a cookies.txt file', filters: [{ name: 'cookies.txt', extensions: ['txt'] }] });
              if (f) setCookiePrefs({ file: f, source: 'file' });
            }}
          >
            Import cookies.txt
          </Button>
        </div>
      )}
      <p className="text-[11.5px] text-subtle">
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
    <Section id="transcription" icon={<AudioLines className="size-4" />} title="Transcription" desc="Offline speech-to-text for the Transcript Maker and Reel Visualizer. Models download once, then everything stays on this computer.">
      <TranscriptionSettings />
    </Section>
  );
}

function Updates() {
  const { inApp, state, check, apply } = useUpdates();
  const checking = state.kind === 'checking';
  const openReleases = () => void openExternal(`${RELEASES_URL}/latest`);
  return (
    <Section id="updates" icon={<ArrowUpCircle className="size-4" />} title="Updates" desc={`You're on MK Toolbox v${__APP_VERSION__}.`}>
      {state.kind === 'available' || state.kind === 'installing' ? (
        <div data-testid="update-available" className="flex flex-col gap-3 rounded-xl border border-accent/25 bg-accent/[0.07] p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="accent">New</Badge>
            <span className="text-[13px] font-medium">Update Available: v{state.update.version}</span>
            <span className="font-mono text-[11px] text-subtle">from v{__APP_VERSION__}</span>
          </div>
          {state.update.notes && (
            <div className="selectable max-h-36 overflow-y-auto rounded-lg border border-line bg-bg/60 px-3 py-2 text-[12px] whitespace-pre-line text-muted">{state.update.notes}</div>
          )}
          {state.kind === 'installing' ? (
            <div className="flex flex-col gap-1.5">
              <Progress value={(state.progress ?? 0) * 100} indeterminate={state.progress === null} />
              <span className="text-[11.5px] text-subtle">Downloading and verifying… the app restarts when it's done.</span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" icon={<ArrowUpCircle className="size-4" />} onClick={() => void apply()}>
                {state.update.source === 'native' && state.update.signed ? 'Download & Restart' : state.update.asset ? `Download ${state.update.asset.name.split('.').pop()?.toUpperCase()}` : 'Open release'}
              </Button>
              <Button variant="ghost" icon={<ExternalLink className="size-3.5" />} onClick={() => void openExternal(state.update.releaseUrl)}>
                Release notes ↗
              </Button>
            </div>
          )}
          {state.update.source === 'github' && state.kind === 'available' && (
            <p className="text-[11.5px] text-subtle">
              {isAndroid ? 'Open the downloaded .apk to install over the current app; your data is kept.' : 'This build installs updates manually: run the downloaded installer over the current version.'}
              {state.update.asset && <span className="font-mono"> ({state.update.asset.name}, {formatBytes(state.update.asset.size)})</span>}
            </p>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Button data-testid="check-updates" icon={checking ? <Spinner className="size-3.5" /> : <RefreshCw className="size-3.5" />} disabled={checking} onClick={() => void check(true)}>
              {checking ? 'Checking for updates...' : 'Check for Updates'}
            </Button>
            {state.kind === 'latest' && (
              <span data-testid="update-latest" className="animate-fade-in flex items-center gap-1.5 rounded-full border border-ok/25 bg-ok/10 px-2.5 py-1 text-[12px] font-medium text-ok">
                <CheckCircle2 className="size-3.5" /> You're on the latest version (v{__APP_VERSION__})
              </span>
            )}
          </div>
          {state.kind === 'error' && (
            <div data-testid="update-error" role="alert" className="animate-fade-in flex flex-wrap items-center gap-3 rounded-xl border border-warn/25 bg-warn/[0.06] px-3.5 py-2.5">
              <span className="min-w-0 flex-1 text-[12.5px] text-warn">Update check failed: {state.message}</span>
              <Button size="sm" icon={<ExternalLink className="size-3.5" />} onClick={openReleases}>
                Open GitHub Releases ↗
              </Button>
            </div>
          )}
        </div>
      )}
      <p className="text-[11.5px] text-subtle">
        {inApp
          ? 'The app checks quietly 8 seconds after launch and every few hours. Updates are verified with a signature before installing.'
          : isAndroid
            ? 'The app checks GitHub Releases quietly after launch; Android updates install from the new .apk.'
            : 'In the desktop app, updates download and install in-app.'}
      </p>
    </Section>
  );
}

function ClipboardPrefs() {
  const { paused, persist, items } = useClipboardState();
  return (
    <Section id="clipboard" icon={<ClipboardList className="size-4" />} title="Clipboard" desc="What you copy is kept on this device only.">
      <Switch checked={!paused} onChange={(v) => clipboardStore.setPaused(!v)} label="Track clipboard" hint="Pause to stop recording what you copy (passwords, private notes…)" />
      <Switch checked={persist} onChange={(v) => clipboardStore.setPersist(v)} label="Keep history after restart" hint="Off: history is forgotten when you close the app" />
      <div className="flex items-center gap-3">
        <Button size="sm" variant="danger" disabled={!items.some((i) => !i.pinned)} onClick={() => clipboardStore.clear()}>
          Clear history
        </Button>
        <span className="text-[11.5px] text-subtle">{items.length} items · pinned items are kept</span>
      </div>
    </Section>
  );
}

function SystemTools() {
  const { report, loading, refresh } = useSystem();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const os = installOs(report?.os);
  return (
    <Section id="system" icon={<Terminal className="size-4" />} title="Binaries" desc="The Downloader uses yt-dlp and ffmpeg; the Text Scanner can use Tesseract when it is installed.">
      <div className="flex items-center justify-between">
        <span className="text-[12px] text-subtle">Bundled sidecars first, then your PATH</span>
        <IconButton label="Re-detect" onClick={() => void refresh()}>
          <RefreshCw className={cx('size-3.5', loading && 'animate-spin')} />
        </IconButton>
      </div>
      <div className="flex flex-col divide-y divide-line overflow-hidden rounded-xl border border-line">
        {!report && (
          <div className="flex items-center gap-2 px-3 py-3 text-[12px] text-subtle">
            <Spinner className="size-3.5" /> Detecting…
          </div>
        )}
        {report?.binaries.map((b) => (
          <div key={b.name} className="flex flex-col gap-2 px-3 py-3">
            <div className="flex items-center gap-2">
              <span className={cx('size-2 rounded-full', b.found ? 'bg-ok' : 'bg-err')} />
              <span className="font-mono text-[12.5px]">{b.name}</span>
              {b.source === 'bundled' && <Badge tone="accent">bundled</Badge>}
              <Badge tone={b.found ? 'ok' : 'err'} className="ml-auto max-w-[50%] truncate">
                {b.found ? b.version?.replace(/^(ffmpeg version|tesseract)\s*/i, '').split(' ')[0] || 'found' : 'missing'}
              </Badge>
            </div>
            {!b.found && isTauri && (
              <>
                <InstallCmd cmd={INSTALL[b.name][os]} />
                {INSTALL[b.name].note && <div className="text-[11px] text-subtle">{INSTALL[b.name].note}</div>}
              </>
            )}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          icon={<Send className="size-3.5" />}
          loading={busy}
          onClick={async () => {
            if (!isTauri) return toast.error('LocalSend can only be launched from the desktop app');
            setBusy(true);
            try {
              await api.launchLocalSend();
              toast.ok('LocalSend launched');
            } catch (e) {
              toast.error(`${errMsg(e).split('.')[0]}. Install with: ${INSTALL.localsend[os]}`);
            } finally {
              setBusy(false);
            }
          }}
        >
          Launch LocalSend
        </Button>
        <span className="text-[11.5px] text-subtle">Send files to your phone over Wi-Fi.</span>
      </div>
    </Section>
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
      title="Click to copy"
      className="group flex items-center gap-2 rounded-lg border border-line-strong bg-bg px-2.5 py-1.5 text-left font-mono text-[11px] hover:border-accent/50"
    >
      <span className="text-subtle">$</span>
      <span className="selectable min-w-0 flex-1 truncate">{cmd}</span>
      {done ? <Check className="size-3.5 shrink-0 text-ok" /> : <Copy className="size-3.5 shrink-0 opacity-50 group-hover:opacity-100" />}
    </button>
  );
}

const SHORTCUTS: [string, string][] = [
  ['Command palette', kbdLabel('K')],
  ['Quick paste', shortcut('V', 'shift')],
  ['Collapse sidebar', kbdLabel('B')],
  ['Home', kbdLabel('0')],
  ['PDFs · QR · Images · Scanner · Downloader', `${kbdLabel('1')} – ${kbdLabel('5')}`],
  ['Reels · Developer Utilities · Notes · Whiteboard', `${kbdLabel('6')} – ${kbdLabel('9')}`],
  ['Settings', kbdLabel(',')],
  ['Paste a file, picture or link on Home', kbdLabel('V')],
];

function Shortcuts() {
  return (
    <Section id="shortcuts" icon={<Keyboard className="size-4" />} title="Keyboard shortcuts">
      <div className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
        {SHORTCUTS.map(([label, keys]) => (
          <div key={label} className="flex items-center justify-between gap-3 text-[12.5px]">
            <span className="text-muted">{label}</span>
            <span className="kbd shrink-0">{keys}</span>
          </div>
        ))}
      </div>
    </Section>
  );
}

function About() {
  return (
    <Section id="about" icon={<Info className="size-4" />} title="About">
      <p className="text-[12.5px] text-muted">
        MK Toolbox is a set of everyday file tools for PDFs, photos, videos and notes. Everything except downloading runs without an internet connection.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" icon={<ExternalLink className="size-3.5" />} onClick={() => void openExternal('https://github.com/MehulK-techie/Mk-toolbox')}>
          Source on GitHub
        </Button>
        <Button size="sm" variant="ghost" icon={<ExternalLink className="size-3.5" />} onClick={() => void openExternal(RELEASES_URL)}>
          Release notes
        </Button>
      </div>
    </Section>
  );
}
