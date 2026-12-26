# Security

## Reporting an issue

Use [GitHub's private vulnerability report](https://github.com/MehulK-techie/Mk-toolbox/security/advisories/new). If that page is not available, open an issue that says you have a security report, without the details, and a private channel will be arranged. Please include the version (Settings → About), your OS and the steps to reproduce. Only the latest release gets fixes.

## Threat model

MK Toolbox opens files, links and API responses that came from somebody else, and it runs yt-dlp and FFmpeg on them. The design assumes that the web view could be compromised by such content and limits what it could then do.

| Assumed hostile | Trusted |
| --- | --- |
| File names and contents, media links, video metadata, captions, API responses, redirects, the update manifest, everything the web view sends to Rust | The operating system account, the installed app, files the person picks in a system dialog |

Not covered: malware already running as the same user, a malicious yt-dlp or FFmpeg placed on `PATH` by such malware, and flaws in the parsers themselves (WebKit/WebView2, FFmpeg, PDF.js), which are handled by keeping them up to date.

## How it is enforced

**Files.** The web view has no file system, dialog, shell, opener, process, HTTP or updater permission. Rust opens the dialogs and remembers what was picked (`guard.rs`). Every command that takes a path resolves symlinks and checks the result against that list. `..`, null bytes and paths outside a picked folder are refused. The list can be seen and cleared in Settings → Security.

**File names.** Names from links, metadata or the UI lose path parts, control and direction-changing characters, and Windows reserved names (`CON`, `NUL`, `COM1`…).

**Writes.** Output goes to a temporary file in the target folder, is flushed, then renamed. An existing file is kept and the new one gets a number. Programs and scripts are never opened from the app, only shown in their folder.

**Child processes.** yt-dlp, FFmpeg and tesseract are started with argument arrays, never through a shell. FFmpeg may read local files only. Cancelling or quitting stops the whole process tree and removes partial files.

**Network.** API tester requests and thumbnails check the address after DNS and again on each redirect. Loopback, private, link-local and cloud metadata addresses are blocked. The API tester has an "Allow local network" switch, off by default; metadata addresses stay blocked. Credentials are dropped when a redirect changes site. Response size and time are limited.

**Content Security Policy.** `script-src 'self' 'wasm-unsafe-eval'`: no `data:`, `blob:`, inline script or `eval`. `wasm-unsafe-eval` is needed for the OCR and image codecs and permits WebAssembly only. `style-src` keeps `'unsafe-inline'` because React and Excalidraw set inline styles. Remote images are not allowed, so content cannot report back by loading one.

**Markup.** Untrusted text is rendered as text. Markdown and SVG previews go through DOMPurify and are inserted as nodes. `dangerouslySetInnerHTML` is not used.

**Links.** Only `https:` opens, or `http:` after a confirmation. `file:`, `javascript:`, `data:` and app schemes are refused in Rust.

**Updates.** Rust checks and installs updates. The manifest version must be signed (`requireSignedVersion`) and higher than the installed one. Downgrades cannot be requested from the UI. Builds without a signing key only link to the release page.

**Secrets.** The app has no account and stores no credentials. The API tester removes tokens, passwords, sensitive headers, query values and body fields before saving history. Logs redact the same things and never hold file contents.

**App data.** Files in `~/.mk-toolbox` are checked when read. A damaged file is renamed and kept, not overwritten. A layout change first copies everything to `~/.mk-toolbox/backups/<time>/`.

## Known limits

- Installers are not code-signed or notarized.
- Release workflow actions are pinned by tag, not by commit.
- Three transitive Rust crates (`zbus_names`, `zvariant`, `zvariant_derive`) are flagged as unmaintained. They have no known vulnerability and come from Tauri's Linux dependencies.

The findings this design came from, with their tests, are in [docs/AUDIT.md](docs/AUDIT.md).
