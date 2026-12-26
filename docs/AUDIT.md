# v3 audit

State of `main` at `190ae52` before the v3 rebuild, and what changed. Line numbers refer to that commit. Rust tests are in `src-tauri/src/commands/*.rs`, unit tests in `tests/unit`, browser flows in `tests/e2e/flows.mjs`.

## Stack

Tauri 2 (now 2.13.1) with dialog, fs, opener, clipboard, updater and single-instance plugins; React, TypeScript, Vite, Tailwind 4. Sidecars: yt-dlp and FFmpeg. Built in: whisper.cpp, tesseract.js, pdf-lib, PDF.js, Excalidraw. Data: `~/.mk-toolbox` (`canvas.excalidraw`, `api-history.json`), web view local storage for settings, app data folder for Whisper models.

## Tools

All tools were kept. No tool was found dead and none was removed.

| Section | Tools |
| --- | --- |
| Home | Drop, paste or choose; quick tasks; recent files; clipboard suggestions; LocalSend hand-off |
| PDF | Organize & merge, convert, split, compress, sign & stamp, protect & unlock, document to PDF |
| Images & QR | Compress to size, convert & resize, crop & passport, QR designer, QR scan |
| Text | Text scanner, quick notes and clipboard history |
| Video | Downloader, trim & convert, transcript maker, reel visualizer |
| Developer | Auto-detect, JSON, JWT, diff, regex, convert, generate, cron, colour, bits, code card, API tester, whiteboard |
| System | Activity (new), settings, updates, command palette, Android share and Back handling |

## Security findings

| Severity | Where | Finding | Now | Regression test |
| --- | --- | --- | --- | --- |
| Critical | `src-tauri/capabilities/default.json:27` | Web view could read and write all of `$HOME` | No file permission; Rust checks each path against what the person picked | `only_granted_paths_are_usable`, `csp_and_capabilities_stay_strict` |
| Critical | `src-tauri/tauri.conf.json:43`, `:52` | Asset protocol served all of `$HOME`, hidden files included | Only files opened by the person are served | `csp_and_capabilities_stay_strict` |
| High | `src-tauri/tauri.conf.json:31` | `blob:` in `script-src` (CVE-2026-95626) | Removed | `csp_and_capabilities_stay_strict`; flow "CSP blocks" |
| High | `src/lib/tauri.ts:125`, `capabilities/default.json:10` | Recursive folder grant from the web view (CVE-2026-95627) | Dialogs open from Rust; paths are canonicalized | `symlinks_cannot_escape_a_grant` |
| High | `system.rs:230`, `:235`, `:241`, `:252`; `ffmpeg.rs:45`, `:122`; `media.rs:630`; `transcribe.rs:559` | Commands accepted any path; any file, programs included, could be opened | Same path check everywhere; programs are never opened | `path_syntax_checks`, `programs_are_never_opened` |
| High | `api.rs:46`, `:55` | Redirects followed to local and metadata addresses (same class as CVE-2026-95623) | Address checked after DNS and on each redirect | `redirect_to_metadata_is_refused`, `redirect_to_loopback_is_refused_for_public_requests`, `names_that_resolve_to_local_addresses_are_blocked` |
| High | `capabilities/desktop-updater.json:7` | Updater exposed to the web view; manifest version not signed (CVE-2026-95624, CVE-2026-95625) | Rust only, signed version required, must be newer | `config_requires_signed_versions_and_forbids_downgrades`, `versions_only_go_up` |
| High | `ApiLab.tsx:186` | Tokens and passwords saved as plain text in `api-history.json` | Not saved; old ones removed from the file and its backup | `migration_removes_saved_credentials_everywhere`; flow "tokens not saved" |
| High | `src/lib/store.ts:9` | Damaged file read as empty, then overwritten | Set aside and kept | `damaged_files_are_kept`, `storage.test.ts`; flows |
| Medium | `reel.rs:21`, `transcribe.rs:34`, `ocr.rs:55` | Predictable shared temp paths, copies left behind | Private folders, removed after use and at start | `sweep_only_touches_our_leftovers` |
| Medium | `whisper_models.rs:92` | Models checked by size only | SHA-256 | none; not run against a real download |
| Medium | `media.rs:802` | Thumbnail fetch could reach local addresses | Same network checks | `url_tricks_are_blocked` |
| Medium | `tauri.conf.json:34` | `img-src https:` let content report back | Removed | `csp_and_capabilities_stay_strict` |
| Medium | `src/lib/tauri.ts:186` | Any URL scheme could be opened | `https:` only; `http:` after a confirmation | `external_links`, `security.test.tsx` |
| Medium | `ApiLab.tsx:393`, `MarkdownTool.tsx:95`, `QrDesigner.tsx:189` | `dangerouslySetInnerHTML` | Removed; text nodes or a sanitized fragment | flow "hostile markup" |
| Medium | `media.rs:553`, `:593`; `ffmpeg.rs:122` | Output could replace an existing file | Temp file, then rename under a free name | `keep_both_never_overwrites`, `results_are_delivered_without_overwriting` |
| Medium | `api.rs:46` | Response size not limited | 25 MB cap | `redirect_loops_and_huge_bodies_are_bounded` |
| Low | `.github/workflows/release.yml` | Actions pinned by tag, not commit | Open | |
| Low | `Cargo.lock` | Unmaintained transitive crates | Open for `zbus_names`, `zvariant`, `zvariant_derive`; no known vulnerability | `cargo audit` |

Nothing used a shell with user input. `arguments_are_never_interpreted` and `hostile_file_names_become_plain_names` cover `; rm -rf`, `$(whoami)`, `& calc`, `../../etc/passwd` and Windows reserved names. No secret was found in the git history.

## Broken or unfinished flows

| Problem | Now |
| --- | --- |
| Built-in text scanning stopped at "Loading language" for anyone without tesseract installed: the worker needed `Buffer`, and its error was swallowed | Fixed; a flow reads real text with the bundled engine |
| Cancel left yt-dlp `.part` files and could miss grandchild processes | Whole process tree stopped, partial files removed (`cancel_leaves_no_orphans`) |
| PDF, image and OCR work had no Cancel | All run as tasks with progress and Cancel |
| One failing tool blanked the app | Error boundary per tool with Retry |
| No log | Rotating, redacted log in Settings → Diagnostics (`secrets_never_reach_the_log`, `rotation_is_bounded`) |
| Two copies could write the same files | Single instance |
| `panic = "abort"` (`Cargo.toml:71`) skipped cleanup | Unwinds |
| A damaged whiteboard opened empty and autosave replaced it (`Whiteboard.tsx:47`) | Original kept |
| Reusing a transcript job id deleted the running job's folder | Refused |
| `toTimestamp` could print `.1000` (`format.ts:23`) | Fixed (`format.test.ts`) |
| Probes could hang | Timeouts (`helpers_time_out`) |
| Text scanner layout collapsed; regex highlight was offset; a grown image said "−0% saved" | Fixed |
| Whiteboard fonts tried a CDN first | Local only |

## Backup before migration

On first start of v3, before anything changes, all files in `~/.mk-toolbox` and the interface settings are copied to `~/.mk-toolbox/backups/<YYYYMMDD-HHMMSS>/`. If the copy fails, the migration does not run. `schema.json` records the layout version, so it runs once. The last five backups are kept. The one deliberate difference from the original is that saved API credentials are blanked in the copy too. Settings → Security can make a backup at any time.

## Known gaps

- pdf-lib runs on the interface thread between steps, so a very large PDF can still cause short pauses, and merge or protect can only be cancelled between steps.
- After upgrading, a custom download folder or `cookies.txt` has to be chosen once more, because earlier permission to use it was implicit.
