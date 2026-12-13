#!/usr/bin/env node
// Release CI helper: decides whether this build signs its updater artifacts.
//
// Reads TAURI_SIGNING_PRIVATE_KEY (+ _PASSWORD) and TAURI_UPDATER_PUBKEY from
// the environment. When they are present AND usable, it bakes the public key
// into src-tauri/tauri.conf.json, turns on bundle.createUpdaterArtifacts and
// exports the cleaned-up key to later steps through $GITHUB_ENV.
//
// When anything is missing or broken (no key, no public key, a key pasted with
// stray newlines, a wrong password, a public key from a different key pair) it
// prints a warning and leaves the build unsigned instead of failing it: the
// installers still ship, latest.json is marked "signed": false and the app
// links to the GitHub Release page. Set TAURI_UPDATER_REQUIRE_SIGNED=true to
// turn those warnings into a hard failure.
//
// Common secret mistakes are repaired automatically: surrounding whitespace or
// line breaks inside the base64 key, and the decoded two-line key
// ("untrusted comment: ...\nRW...") pasted instead of the .key file contents.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CONF = 'src-tauri/tauri.conf.json';
const strict = (process.env.TAURI_UPDATER_REQUIRE_SIGNED || '').trim().toLowerCase() === 'true';

const notice = (msg) => console.log(`::notice title=Updater signing::${msg}`);
function giveUp(msg) {
  if (strict) {
    console.log(`::error title=Updater signing::${msg}`);
    process.exit(1);
  }
  console.log(`::warning title=Updater signing::${msg} Building WITHOUT updater signatures: installers still ship and the app links to the GitHub Release page.`);
  process.exit(0);
}

/** Accepts the .key/.pub file contents (base64) or their decoded two-line form. */
function normalizeMinisign(raw) {
  const text = (raw || '').replace(/\r/g, '').trim();
  if (!text) return '';
  if (/^untrusted comment:/i.test(text)) {
    const [comment, key] = text.split('\n').map((l) => l.trim()).filter(Boolean);
    return Buffer.from(`${comment}\n${key}\n`, 'utf8').toString('base64');
  }
  return text.replace(/\s+/g, '');
}

/** The key id (as minisign prints it) inside a base64 minisign public key or signature file. */
function keyId(b64) {
  const lines = Buffer.from(b64, 'base64').toString('utf8').split('\n').map((l) => l.trim());
  if (!/^untrusted comment:/i.test(lines[0] || '') || !lines[1]) return null;
  const blob = Buffer.from(lines[1], 'base64');
  return blob.length >= 10 ? Buffer.from(blob.subarray(2, 10)).reverse().toString('hex').toUpperCase() : null;
}

function exportEnv(name, value) {
  const file = process.env.GITHUB_ENV;
  if (!file) return;
  const delim = `EOF_${Math.random().toString(36).slice(2)}`;
  fs.appendFileSync(file, `${name}<<${delim}\n${value}\n${delim}\n`);
}

const privateKey = normalizeMinisign(process.env.TAURI_SIGNING_PRIVATE_KEY);
const password = process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? '';
const conf = JSON.parse(fs.readFileSync(CONF, 'utf8'));
const pubkey = normalizeMinisign(conf.plugins?.updater?.pubkey || process.env.TAURI_UPDATER_PUBKEY);

if (!privateKey) {
  if (strict) giveUp('TAURI_UPDATER_REQUIRE_SIGNED is true but the TAURI_SIGNING_PRIVATE_KEY secret is not set.');
  notice('No TAURI_SIGNING_PRIVATE_KEY secret: updates are unsigned and the app links to the GitHub Release page.');
  process.exit(0);
}
console.log(`::add-mask::${privateKey}`);

if (!pubkey) giveUp('TAURI_SIGNING_PRIVATE_KEY is set but there is no public key. Add the TAURI_UPDATER_PUBKEY repository variable (contents of the .key.pub file).');
const pubId = keyId(pubkey);
if (!pubId) giveUp('TAURI_UPDATER_PUBKEY is not a valid Tauri/minisign public key (paste the whole .key.pub file contents).');

// Prove the key and password work by signing a scratch file, before the long build.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-sign-'));
const probe = path.join(dir, 'probe.txt');
fs.writeFileSync(probe, 'mk-toolbox updater signing probe\n');
const cli = path.resolve('node_modules/@tauri-apps/cli/tauri.js');
const run = spawnSync(process.execPath, [cli, 'signer', 'sign', probe], {
  env: { ...process.env, TAURI_SIGNING_PRIVATE_KEY: privateKey, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password },
  encoding: 'utf8',
});
if (run.status !== 0 || !fs.existsSync(`${probe}.sig`)) {
  const why = `${run.stderr || ''}\n${run.stdout || ''}`
    .split('\n')
    .map((l) => l.replace(/^\s*Error\s+/, '').trim())
    .find((l) => /fail|invalid|incorrect|wrong|error/i.test(l));
  giveUp(`TAURI_SIGNING_PRIVATE_KEY could not sign (${why || 'unknown error'}). Re-paste the .key file contents and check TAURI_SIGNING_PRIVATE_KEY_PASSWORD.`);
}
const sigId = keyId(fs.readFileSync(`${probe}.sig`, 'utf8').trim());
fs.rmSync(dir, { recursive: true, force: true });
if (sigId !== pubId) {
  giveUp(`TAURI_UPDATER_PUBKEY (key id ${pubId}) does not belong to TAURI_SIGNING_PRIVATE_KEY (key id ${sigId}); the app would reject every update.`);
}

conf.plugins.updater.pubkey = pubkey;
conf.bundle.createUpdaterArtifacts = true;
fs.writeFileSync(CONF, `${JSON.stringify(conf, null, 2)}\n`);
exportEnv('TAURI_SIGNING_PRIVATE_KEY', privateKey);
exportEnv('TAURI_SIGNING_PRIVATE_KEY_PASSWORD', password);
notice(`Updater signing enabled (key id ${pubId}): signed update artifacts will be built.`);
