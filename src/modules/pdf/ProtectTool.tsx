import { useEffect, useState } from 'react';
import { PDFDocument } from '@cantoo/pdf-lib';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck, Unlock } from 'lucide-react';
import { Badge, Button, Field, Segmented, Switch, useToast } from '../../components/ui';
import { isCancelled, runTask, saved } from '../../lib/activity';
import { useIntent } from '../../lib/nav';
import { errMsg, formatBytes } from '../../lib/format';
import { PDF_FILTER, readFile, stripEncryption } from '../../lib/pdf';
import { revealPath, safeFileName, saveBytes, stripExt } from '../../lib/tauri';
import { FileCard, PdfDrop } from './common';
import { useInbox } from '../../lib/inbox';

type Mode = 'protect' | 'unlock';

interface Loaded {
  name: string;
  bytes: Uint8Array;
  encrypted: boolean;
  /** Opens with an empty user password (owner-password-only restrictions). */
  ownerOnly: boolean;
}

async function inspect(name: string, bytes: Uint8Array): Promise<Loaded> {
  try {
    await PDFDocument.load(bytes, { updateMetadata: false });
    return { name, bytes, encrypted: false, ownerOnly: false };
  } catch (e) {
    if (!/encrypted/i.test(errMsg(e))) throw e;
    const ownerOnly = await PDFDocument.load(bytes, { password: '', updateMetadata: false }).then(
      () => true,
      () => false,
    );
    return { name, bytes, encrypted: true, ownerOnly };
  }
}

function randomPassword(len = 20) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_';
  const r = crypto.getRandomValues(new Uint32Array(len));
  return Array.from(r, (x) => chars[x % chars.length]).join('');
}

export default function ProtectTool() {
  const toast = useToast();
  const intent = useIntent('pdf');
  const [mode, setMode] = useState<Mode>('protect');
  const [file, setFile] = useState<Loaded | null>(null);
  const [userPw, setUserPw] = useState('');
  const [ownerPw, setOwnerPw] = useState('');
  const [show, setShow] = useState(false);
  const [perm, setPerm] = useState({ printing: true, copying: false, modifying: false, annotating: true });
  const [unlockPw, setUnlockPw] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (intent?.data.mode === 'protect' || intent?.data.mode === 'unlock') setMode(intent.data.mode);
  }, [intent?.seq, intent?.data.mode]);

  useInbox('pdf:protect', (f) => void load(f[0]));
  const load = async (f: File) => {
    try {
      const l = await inspect(f.name, await readFile(f));
      setFile(l);
      if (l.encrypted) setMode('unlock');
    } catch (e) {
      toast.error(errMsg(e));
    }
  };

  const protect = async () => {
    if (!file) return;
    if (!userPw && !ownerPw) return toast.error('Enter at least one password');
    setBusy(true);
    try {
      await runTask(
        { title: `Protect ${file.name}`, module: 'pdf', tool: 'protect' },
        async ({ tick }) => {
          const doc = await PDFDocument.load(file.bytes, { updateMetadata: false });
          doc.encrypt({
            userPassword: userPw,
            ownerPassword: ownerPw || userPw || randomPassword(),
            permissions: {
              printing: perm.printing ? 'highResolution' : false,
              copying: perm.copying,
              modifying: perm.modifying,
              annotating: perm.annotating,
              fillingForms: perm.annotating,
              contentAccessibility: true,
              documentAssembly: perm.modifying,
            },
          });
          const bytes = await doc.save({ useObjectStreams: true });
          tick(null, 'Choose where to save');
          const path = await saveBytes(`${safeFileName(stripExt(file.name))}-protected.pdf`, bytes, PDF_FILTER);
          if (path) toast.ok(`Encrypted with AES-256 · ${formatBytes(bytes.length)}`, { label: 'Show', run: () => void revealPath(path) });
          return saved(path, bytes.length);
        },
        (r) => r,
      );
    } catch (e) {
      if (!isCancelled(e)) toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const unlock = async () => {
    if (!file) return;
    setBusy(true);
    try {
      await runTask(
        { title: `Unlock ${file.name}`, module: 'pdf', tool: 'protect' },
        async ({ tick }) => {
          const doc = await PDFDocument.load(file.bytes, { password: file.ownerOnly && !unlockPw ? '' : unlockPw, updateMetadata: false }).catch((e) => {
            throw new Error(/password incorrect/i.test(errMsg(e)) ? 'Incorrect password' : errMsg(e));
          });
          stripEncryption(doc);
          const bytes = await doc.save({ useObjectStreams: true });
          tick(null, 'Choose where to save');
          const path = await saveBytes(`${safeFileName(stripExt(file.name))}-unlocked.pdf`, bytes, PDF_FILTER);
          if (path) toast.ok('Password and restrictions removed', { label: 'Show', run: () => void revealPath(path) });
          return saved(path, bytes.length);
        },
        (r) => r,
      );
    } catch (e) {
      if (!isCancelled(e)) toast.error(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  const pwInput = (value: string, set: (v: string) => void, placeholder: string, autoFocus = false) => (
    <div className="relative">
      <input
        type={show ? 'text' : 'password'}
        className="input pr-9 font-mono"
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        onChange={(e) => set(e.target.value)}
      />
      <button type="button" className="absolute top-1/2 right-2 -translate-y-1/2 text-subtle hover:text-fg" onClick={() => setShow((s) => !s)} title={show ? 'Hide' : 'Show'}>
        {show ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
      </button>
    </div>
  );

  return (
    <div className="flex-1 overflow-y-auto p-6">
      <div className="mx-auto flex max-w-xl flex-col gap-5">
        <Segmented
          full
          value={mode}
          onChange={setMode}
          options={[
            { value: 'protect', label: 'Protect', icon: <Lock className="size-3.5" /> },
            { value: 'unlock', label: 'Unlock', icon: <Unlock className="size-3.5" /> },
          ]}
        />
        {!file ? (
          <PdfDrop onFile={(f) => void load(f)} title={mode === 'protect' ? 'Drop a PDF to protect' : 'Drop a protected PDF'} />
        ) : (
          <FileCard
            name={file.name}
            size={file.bytes.length}
            onClear={() => setFile(null)}
            extra={file.encrypted ? <Badge tone="warn">{file.ownerOnly ? 'Restricted' : 'Encrypted'}</Badge> : <Badge>Not encrypted</Badge>}
          />
        )}

        {mode === 'protect' ? (
          <div className="flex flex-col gap-4 rounded-xl border border-line bg-card p-5">
            <Field label="Open password" hint="Required to view the file">
              {pwInput(userPw, setUserPw, 'Leave empty for restrictions only')}
            </Field>
            <Field label="Owner password" hint="Unlocks full permissions">
              <div className="flex gap-2">
                <div className="flex-1">{pwInput(ownerPw, setOwnerPw, 'Defaults to the open password')}</div>
                <Button
                  icon={<KeyRound className="size-3.5" />}
                  onClick={() => {
                    setOwnerPw(randomPassword());
                    setShow(true);
                  }}
                >
                  Generate
                </Button>
              </div>
            </Field>
            <div className="grid grid-cols-2 gap-3 pt-1">
              <Switch checked={perm.printing} onChange={(v) => setPerm((p) => ({ ...p, printing: v }))} label="Allow printing" />
              <Switch checked={perm.copying} onChange={(v) => setPerm((p) => ({ ...p, copying: v }))} label="Allow copying text" />
              <Switch checked={perm.modifying} onChange={(v) => setPerm((p) => ({ ...p, modifying: v }))} label="Allow editing" />
              <Switch checked={perm.annotating} onChange={(v) => setPerm((p) => ({ ...p, annotating: v }))} label="Allow comments & forms" />
            </div>
            {file?.encrypted && <div className="text-small text-warn">This file is already encrypted. Unlock it first.</div>}
            <Button variant="primary" size="lg" icon={<ShieldCheck className="size-4" />} disabled={!file || file.encrypted} loading={busy} onClick={() => void protect()}>
              Encrypt &amp; save
            </Button>
            <p className="text-small text-subtle">AES-256 (PDF 2.0 security handler). Supported by all current PDF readers.</p>
          </div>
        ) : (
          <div className="flex flex-col gap-4 rounded-xl border border-line bg-card p-5">
            {file && !file.encrypted ? (
              <div className="text-body text-muted">This PDF isn’t password-protected, so there is nothing to unlock.</div>
            ) : (
              <>
                <Field label="Password" hint={file?.ownerOnly ? 'Not needed: only owner restrictions are set' : undefined}>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void unlock();
                    }}
                  >
                    {pwInput(unlockPw, setUnlockPw, file?.ownerOnly ? 'Optional' : 'Open or owner password', true)}
                  </form>
                </Field>
                <Button variant="primary" size="lg" icon={<Unlock className="size-4" />} disabled={!file || (!file.ownerOnly && !unlockPw)} loading={busy} onClick={() => void unlock()}>
                  Unlock &amp; save
                </Button>
                <p className="text-small text-subtle">You need the password: this removes protection from files you can already open. It does not crack them.</p>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
