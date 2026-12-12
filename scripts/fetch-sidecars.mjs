#!/usr/bin/env node
// Downloads pinned, checksum-verified yt-dlp + ffmpeg builds into
// src-tauri/binaries/ using Tauri's sidecar naming (<name>-<target-triple>[.exe]).
//
//   node scripts/fetch-sidecars.mjs            # current Rust host triple
//   node scripts/fetch-sidecars.mjs --target x86_64-unknown-linux-gnu
//   node scripts/fetch-sidecars.mjs --target aarch64-apple-darwin   # or x86_64-apple-darwin
//   node scripts/fetch-sidecars.mjs --optional # warn instead of failing (dev builds)
//   node scripts/fetch-sidecars.mjs --force    # re-download even if present
//
// The binaries are gitignored; installers built by `tauri build` embed them.
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

// ------------------------------------------------------------------ pins
export const YTDLP_VERSION = '2026.12.06';
export const FFMPEG_BRANCH = '9.1'; // BtbN static GPL build of the FFmpeg 9.1 release branch

const YTDLP_BASE = `https://github.com/yt-dlp/yt-dlp/releases/download/${YTDLP_VERSION}`;
const FFMPEG_BASE = 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest';

const ffmpegAsset = (plat, ext) => `ffmpeg-n${FFMPEG_BRANCH}-latest-${plat}-gpl-${FFMPEG_BRANCH}.${ext}`;

/** Per-triple download plan. */
const PLANS = {
  'x86_64-pc-windows-msvc': { ytdlp: 'yt-dlp.exe', ffmpeg: { asset: ffmpegAsset('win64', 'zip'), member: 'bin/ffmpeg.exe' }, exe: '.exe' },
  'x86_64-pc-windows-gnu': { ytdlp: 'yt-dlp.exe', ffmpeg: { asset: ffmpegAsset('win64', 'zip'), member: 'bin/ffmpeg.exe' }, exe: '.exe' },
  'x86_64-unknown-linux-gnu': { ytdlp: 'yt-dlp_linux', ffmpeg: { asset: ffmpegAsset('linux64', 'tar.xz'), member: 'bin/ffmpeg' }, exe: '' },
  'aarch64-unknown-linux-gnu': { ytdlp: 'yt-dlp_linux_aarch64', ffmpeg: { asset: ffmpegAsset('linuxarm64', 'tar.xz'), member: 'bin/ffmpeg' }, exe: '' },
  // macOS (Apple Silicon + Intel): yt-dlp_macos is the official universal
  // binary. FFmpeg publishes no official macOS build, and the static builds on
  // GitHub are configured with --enable-nonfree (not redistributable), so the
  // app is shipped without an ffmpeg sidecar and uses Homebrew's ffmpeg
  // (`brew install ffmpeg`), which it finds in /opt/homebrew/bin or
  // /usr/local/bin even though GUI apps do not inherit the shell PATH.
  'aarch64-apple-darwin': { ytdlp: 'yt-dlp_macos', ffmpeg: null, exe: '' },
  'x86_64-apple-darwin': { ytdlp: 'yt-dlp_macos', ffmpeg: null, exe: '' },
  'universal-apple-darwin': { ytdlp: 'yt-dlp_macos', ffmpeg: null, exe: '' },
};

// ------------------------------------------------------------------ setup
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const binDir = join(root, 'src-tauri', 'binaries');
const cacheDir = join(root, 'node_modules', '.cache', 'mk-sidecars');
const args = process.argv.slice(2);
const optional = args.includes('--optional');
const force = args.includes('--force');
const targetArg = args.includes('--target') ? args[args.indexOf('--target') + 1] : process.env.TAURI_ENV_TARGET_TRIPLE || process.env.SIDECAR_TARGET;

function log(msg) {
  console.log(`[sidecars] ${msg}`);
}

function hostTriple() {
  try {
    const out = execFileSync('rustc', ['-vV'], { encoding: 'utf8' });
    const m = out.match(/^host:\s*(\S+)/m);
    if (m) return m[1];
  } catch {
    /* rustc not installed */
  }
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  if (process.platform === 'win32') return `${arch}-pc-windows-msvc`;
  if (process.platform === 'darwin') return `${arch}-apple-darwin`;
  return `${arch}-unknown-linux-gnu`;
}

async function download(url, dest) {
  if (existsSync(dest) && !force) return dest;
  mkdirSync(dirname(dest), { recursive: true });
  log(`downloading ${url}`);
  const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'mk-toolbox-build' } });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${url}`);
  const total = Number(res.headers.get('content-length')) || 0;
  let done = 0;
  let lastPct = -10;
  const tmp = `${dest}.part`;
  const counter = new TransformStream({
    transform(chunk, ctl) {
      done += chunk.byteLength;
      const pct = total ? Math.floor((done / total) * 100) : 0;
      if (total && pct >= lastPct + 10) {
        lastPct = pct;
        process.stdout.write(`[sidecars]   ${pct}% of ${(total / 1048576).toFixed(0)} MB\n`);
      }
      ctl.enqueue(chunk);
    },
  });
  await pipeline(Readable.fromWeb(res.body.pipeThrough(counter)), createWriteStream(tmp));
  rmSync(dest, { force: true });
  copyFileSync(tmp, dest);
  rmSync(tmp, { force: true });
  return dest;
}

async function fetchText(url) {
  const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'mk-toolbox-build' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.text();
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function expectedSum(sumsText, name) {
  for (const line of sumsText.split('\n')) {
    const [hash, file] = line.trim().split(/\s+\*?/);
    if (file === name) return hash.toLowerCase();
  }
  throw new Error(`No checksum published for ${name}`);
}

function verify(file, expected, label) {
  const got = sha256(file);
  if (got !== expected) {
    rmSync(file, { force: true });
    throw new Error(`Checksum mismatch for ${label}: expected ${expected}, got ${got} (file deleted, retry)`);
  }
  log(`verified ${label} (sha256 ${got.slice(0, 16)}…)`);
}

function extractMember(archive, member, out) {
  const tmp = join(cacheDir, 'extract');
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true });
  // Windows' bundled bsdtar reads .zip; GNU tar (Git Bash) does not, so call it explicitly.
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  const top = archive.split(/[\\/]/).pop().replace(/\.(zip|tar\.xz)$/, '');
  // Extract only the one binary we need (the archives also hold ffprobe/ffplay/docs).
  const r = spawnSync(tar, ['-xf', archive, '-C', tmp, `${top}/${member}`], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`Extracting ${member} from ${archive} failed`);
  const src = join(tmp, top, member);
  if (!existsSync(src)) throw new Error(`${member} not found inside ${archive}`);
  copyFileSync(src, out);
  rmSync(tmp, { recursive: true, force: true });
}

// ------------------------------------------------------------------- main
async function main() {
  const triple = targetArg || hostTriple();
  if (/android|ios/.test(triple)) {
    log(`${triple}: mobile targets use no sidecars — skipping`);
    return;
  }
  const plan = PLANS[triple];
  if (!plan) throw new Error(`No sidecar plan for target ${triple}`);

  const ytOut = join(binDir, `yt-dlp-${triple}${plan.exe}`);
  const ffOut = join(binDir, `ffmpeg-${triple}${plan.exe}`);
  const marker = join(binDir, `.versions-${triple}.json`);
  const wanted = { ytdlp: YTDLP_VERSION, ffmpeg: plan.ffmpeg ? FFMPEG_BRANCH : null };

  const real = (f) => existsSync(f) && statSync(f).size > 1024;
  if (!force && existsSync(marker) && real(ytOut) && (!plan.ffmpeg || real(ffOut))) {
    const have = JSON.parse(readFileSync(marker, 'utf8'));
    if (have.ytdlp === wanted.ytdlp && have.ffmpeg === wanted.ffmpeg) {
      log(`up to date for ${triple} (yt-dlp ${YTDLP_VERSION}, ffmpeg ${FFMPEG_BRANCH})`);
      return;
    }
  }
  mkdirSync(binDir, { recursive: true });
  log(`target ${triple}`);

  // yt-dlp
  const ytSums = await fetchText(`${YTDLP_BASE}/SHA2-256SUMS`);
  const ytCache = await download(`${YTDLP_BASE}/${plan.ytdlp}`, join(cacheDir, YTDLP_VERSION, plan.ytdlp));
  verify(ytCache, expectedSum(ytSums, plan.ytdlp), `yt-dlp ${YTDLP_VERSION}`);
  copyFileSync(ytCache, ytOut);

  // ffmpeg
  if (plan.ffmpeg) {
    const ffSums = await fetchText(`${FFMPEG_BASE}/checksums.sha256`);
    const expected = expectedSum(ffSums, plan.ffmpeg.asset);
    const archive = join(cacheDir, `ffmpeg-${FFMPEG_BRANCH}`, plan.ffmpeg.asset);
    if (existsSync(archive) && sha256(archive) !== expected) rmSync(archive); // nightly rebuild replaced it
    await download(`${FFMPEG_BASE}/${plan.ffmpeg.asset}`, archive);
    verify(archive, expected, `ffmpeg ${FFMPEG_BRANCH}`);
    extractMember(archive, plan.ffmpeg.member, ffOut);
  } else {
    log(`no bundled ffmpeg for ${triple}: the app uses ffmpeg from Homebrew/PATH (to bundle your own, place it at ${ffOut})`);
  }

  if (!plan.exe) {
    chmodSync(ytOut, 0o755);
    if (existsSync(ffOut)) chmodSync(ffOut, 0o755);
  }
  writeFileSync(marker, JSON.stringify({ ...wanted, triple, fetched: new Date().toISOString() }, null, 2));
  const mb = (f) => (existsSync(f) ? `${(statSync(f).size / 1048576).toFixed(1)} MB` : 'missing');
  placeholders(triple);
  log(`ready: ${ytOut} (${mb(ytOut)}), ${ffOut} (${mb(ffOut)})`);
}

// tauri-build refuses to compile when an externalBin file is missing. When a
// binary could not be fetched (offline, or ffmpeg on macOS) write an empty
// stub: the app ignores sidecars this small and falls back to PATH.
function placeholders(triple) {
  if (/android|ios/.test(triple)) return;
  const exe = triple.includes('windows') ? '.exe' : '';
  mkdirSync(binDir, { recursive: true });
  for (const name of ['yt-dlp', 'ffmpeg']) {
    const f = join(binDir, `${name}-${triple}${exe}`);
    if (!existsSync(f)) {
      writeFileSync(f, '');
      log(`wrote empty placeholder ${f} (app will use ${name} from PATH)`);
    }
  }
}

main().catch((e) => {
  console.error(`[sidecars] ${optional ? 'WARNING' : 'ERROR'}: ${e.message}`);
  if (optional) {
    console.error('[sidecars] Continuing without bundled binaries; the app falls back to yt-dlp/ffmpeg on PATH.');
    try { placeholders(targetArg || hostTriple()); } catch { /* no rustc: nothing to build anyway */ }
    process.exit(0);
  }
  process.exit(1);
});
