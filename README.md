<p align="center">
  <img src="public/logo.svg" width="104" alt="MK Toolbox logo">
</p>

<h1 align="center">MK Toolbox</h1>

<p align="center">
  <b>The offline toolbox for students and developers.</b><br>
  PDFs, OCR, images, QR codes, media, clipboard history and dev tools in one fast desktop and Android app.<br>
  Opens instantly. Works without internet. <b>Your files never leave your device.</b>
</p>

<p align="center">
  <a href="https://github.com/MehulK-techie/Mk-toolbox/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/MehulK-techie/Mk-toolbox?label=latest%20release&color=22d3ee"></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platforms-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux%20%C2%B7%20Android-6366f1">
  <a href="https://v2.tauri.app"><img alt="Built with Tauri v2" src="https://img.shields.io/badge/Tauri-v2-24c8db?logo=tauri&logoColor=white"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-fb7185"></a>
</p>

<p align="center">
  <a href="https://github.com/MehulK-techie/Mk-toolbox/releases/latest"><b>⬇ Download the latest release</b></a>
</p>

---

## Download

Grab the file for your system from **[Releases → Latest](https://github.com/MehulK-techie/Mk-toolbox/releases/latest)**.

| System | File | How to install |
| --- | --- | --- |
| **Windows 10/11** | `MK.Toolbox_x.y.z_x64-setup.exe` (or `_x64_en-US.msi`) | Double-click it. If SmartScreen says *"Windows protected your PC"*, click **More info → Run anyway** (the app isn't code-signed yet). The `.msi` suits managed PCs. |
| **macOS 10.15+ · Apple Silicon (M1–M4)** | `MK.Toolbox_x.y.z_aarch64.dmg` | Open the `.dmg` and drag **MK Toolbox** into **Applications**. |
| **macOS 10.15+ · Intel** | `MK.Toolbox_x.y.z_x64.dmg` | Same as above. |
| **Linux (any distro)** | `MK.Toolbox_x.y.z_amd64.AppImage` | `chmod +x MK.Toolbox_*.AppImage`, then double-click it or run it from a terminal. |
| **Fedora / RHEL** | `MK.Toolbox-x.y.z-1.x86_64.rpm` | `sudo dnf install ./MK.Toolbox-*.rpm` |
| **Ubuntu / Debian** | `MK.Toolbox_x.y.z_amd64.deb` | `sudo apt install ./MK.Toolbox_*.deb` |
| **Android 7+** | `MK-Toolbox_x.y.z_arm64.apk` | Open it on your phone and allow your browser or file manager to *install unknown apps*. |

<details>
<summary><b>macOS: first launch of an unsigned build</b></summary>

Release builds are ad-hoc signed but not notarized by Apple, so the first time you open the app macOS may say it *"cannot be opened"* or *"is damaged"*. Either:

- right-click **MK Toolbox** in Applications → **Open** → **Open**, or
- run `xattr -dr com.apple.quarantine "/Applications/MK Toolbox.app"` once in Terminal.

**yt-dlp** is bundled. For video trimming/compression and for downloads that merge audio + video, install FFmpeg with [Homebrew](https://brew.sh): `brew install ffmpeg`. MK Toolbox finds it automatically.
</details>

On **Windows and Linux** the installers already include **yt-dlp** and **FFmpeg**: nothing else to install.

## What's inside

Drop any file on **Home** (or paste with `Ctrl+V` / `⌘V`) and MK Toolbox suggests the right tool. Copy a link, JSON, a JWT, Base64, a colour or a screenshot and a **smart clipboard banner** offers one-click handoffs: *link → Download Media / Visualize Reel / Generate QR*, *image → OCR / Compress to KB / Use as QR logo*, *JSON / JWT / Base64 / colour → Dev Knife*.

| Module | Shortcut | What you get |
| --- | --- | --- |
| **PDF Studio** | `Ctrl+1` | **Organize & Merge**: real page thumbnails, drag to reorder across files (arrows on touch), multi-select, rotate, duplicate, delete, find blank pages, **extract selected pages**, floating action bar with selection count. **Convert**: *Images → PDF* (A4 / Letter / Fit, margins, page numbers), *PDF → Images* up to 600 DPI, *PDF → Text / Markdown* with automatic OCR, metadata stripper. **Split** by ranges or every N pages. **Compress** with Low / Medium / High presets and a before → after size. **Protect & Unlock** (AES-256). **Watermark, Sign & Redact**: text or image watermarks, *Page 1 of N* numbers, drawn or uploaded signatures, true blackout redaction. **MD/HTML → PDF** with working links. |
| **QR Studio** | `Ctrl+2` | URL, Wi-Fi, vCard, UPI and text payloads · dot styles (Square, Rounded, Dots, Classy, Extra Rounded) and eye styles (Square, Rounded, Dot) · solid, linear or radial gradients · presets (Minimal Obsidian, Midnight Neon, Paper Ink, Sunset Gradient, Ocean Glass) · **centre logo** from a file or the clipboard with a safe-zone cutout, size and corner radius (error correction forced to H) · frames and labels · live **contrast check** and an on-device **scan verification** · Copy PNG, PNG 1024 / 2048, SVG. A **Scan** tab reads QR codes from images, the clipboard or the camera. |
| **Image Studio** | `Ctrl+3` | **Compress to size**: hit an exact KB limit (20 / 50 / 100 / 200 / 500 presets or any value) for exam and job portals, with a live before / after and % saved. **Convert & Resize**: batch PNG / JPG / WebP / AVIF / **ICO**, resize, EXIF / GPS removal. **Crop**: free, 1:1, 4:3, 16:9, passport photo, 2×2 in and signature presets. |
| **OCR & Scan** | `Ctrl+4` | Offline English + Hindi (Devanagari) text from screenshots, photos (camera capture on phones) and multi-page scanned PDFs. **Drag to crop** a region, **contrast / black & white** enhancement, Smart Cleanup, **Copy Text**, **Copy Markdown**, `.txt` / `.md` export, **Searchable PDF** and **Clean PDF**. |
| **Media Studio** | `Ctrl+5` | Universal downloader on local `yt-dlp` (YouTube, Instagram Reels and posts, X, Reddit, LinkedIn, Vimeo, Twitch, Facebook, course portals, 1,000+ sites, direct `.mp4` / `.m3u8`): preview card with platform badge, thumbnail, author, duration and available resolutions · Best MP4, 1080p, 720p, MP3 320k, M4A, WAV, Opus, **GIF**, subtitles, playlists · optional **Start–End trim** · **Use browser cookies** (Chrome / Edge / Firefox / Brave) for login-gated Reels · persistent queue with live %, speed and ETA, **Open File**, **Reveal in Folder** and **Send to Reel Visualizer** · `ffmpeg` trimmer, compressor, **GIF** and **MP3** export. *(Desktop only.)* |
| **Reel Visualizer** | `Ctrl+6` | Paste one link or a batch (desktop) or pick local videos (everywhere, including the phone gallery). Speed-controlled player (1x–2x, loop), **storyboard frame strip**, **synced clickable transcript** with live search, **Copy Transcript**, `.md` / `.srt` export and **Copy AI Summary Digest** (a structured prompt for Gemini or Claude covering one or many reels). Transcripts come from the site's captions, captions inside the file, an imported `.srt`/`.vtt`, or **offline Whisper** (whisper.cpp, faster-whisper or openai-whisper) with one-click model download. |
| **Dev Knife** | `Ctrl+7` | **Auto** workbench that recognises what you paste (JSON, JWT, Base64, URLs, timestamps, cron, colours) · JSON format / diff, JSON ⇄ YAML ⇄ CSV, JWT decoder, text diff, regex tester + Base64 / URL / hash encoders, UUID / password generators, **cron** explainer with next runs, **colour** converter with contrast, Bits & Bases, Code Cards. |
| **Clipboard** | `Ctrl+8` | Local-only clipboard history: search, filters, pins, re-copy, clear and **Pause tracking**. Quick drawer with `Ctrl+Shift+V`. Nothing leaves your device, and you can stop keeping history between sessions in Settings. |
| **Whiteboard** | `Ctrl+9` | Offline Excalidraw sketchpad that follows the app theme, autosaved, export PNG / SVG. |
| **API Lab** | `Ctrl+K` → API | CORS-free HTTP client: params, headers, Bearer / Basic auth, JSON body, highlighted responses, timing and history. |
| **Settings** | `Ctrl+,` | Light / Dark / System theme, **Check for updates**, clipboard privacy, bundled tools and LocalSend launcher, shortcuts. |

More shortcuts: `Ctrl+K` command palette (every tool, sub-action and recent clipboard item) · `Ctrl+B` collapse the sidebar · `Ctrl+0` Home. **On macOS every shortcut uses `⌘` instead of `Ctrl`**, and the app's hints show `⌘` automatically.

**Built for urgent moments** (exams, labs, viva): the app shell starts in well under a second, and heavy engines (pdf.js, Tesseract OCR, Excalidraw, syntax highlighting) only load when you open the tool that needs them. Every output has a **Copy** button.

### Android

The phone layout uses a top bar and a bottom navigation bar (Home, PDF, QR, Images, More sheet with OCR, Reel Player, Dev Knife, Clipboard and Settings), single-column cards, 48px touch targets and safe-area padding for status bars, camera cutouts and gesture navigation. The Android **Back** gesture closes sheets, drawers and tools before it leaves the app. Everything runs on the phone except the yt-dlp / FFmpeg / Whisper steps, which are marked **Desktop Only**: the Reel Visualizer still plays gallery videos with speed control, a storyboard and imported captions, OCR has a **Take Photo** button, and outputs can go straight to WhatsApp, Gmail or Classroom with **Share** where the system share sheet is available. PDF thumbnails render one at a time at no more than 2x pixel density so big PDFs don't run the WebView out of memory. The Rust side reports what each build can do through `get_platform_capabilities`.

### Where your stuff is saved

- Downloads and exports: `Downloads/MK-Toolbox` (you can choose another folder).
- Whiteboard and API history: the `.mk-toolbox` folder in your home directory. On Android they live in the app's private storage.

## Privacy & offline guarantee

- **No account, no telemetry, no analytics, no cloud.**
- PDFs, images, OCR, clipboard history and every conversion run **on your device**. Files are never uploaded anywhere.
- The OCR engine and language data, PDF engine and fonts ship inside the app, so everything works with Wi-Fi off.
- The app only touches the network for things you ask for (downloading media from a link, a one-time Whisper model download, a request from API Lab) and for the update check, which reads GitHub Releases and sends nothing about you.
- Reel transcripts are generated **on your device** (captions or local Whisper). The **AI digest** is only copied to your clipboard; nothing is sent to an AI service unless you paste it there yourself.

---

## Build from source

You need **Node.js 20+**, the **Rust** toolchain ([rustup.rs](https://rustup.rs)) and the [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS:

- **Windows:** Visual Studio C++ Build Tools and the WebView2 runtime (preinstalled on Windows 11).
- **macOS:** Xcode Command Line Tools (`xcode-select --install`).
- **Fedora:** `sudo dnf install webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel && sudo dnf group install c-development`
- **Ubuntu/Debian:** `sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev patchelf`

```sh
git clone https://github.com/MehulK-techie/Mk-toolbox.git
cd Mk-toolbox
npm install              # also copies OCR data, PDF.js assets and whiteboard fonts into public/
npm run fetch:sidecars   # pinned, SHA-256-verified yt-dlp (+ FFmpeg on Windows/Linux)
npm run tauri dev        # run the app with hot reload
npm run tauri build      # installers for this OS → src-tauri/target/release/bundle/
```

| Command | Result |
| --- | --- |
| `npm run build` | Type-check + production web bundle |
| `npm run build:desktop` | Fetch sidecars, then build the installers for the current OS |
| `npm run tauri build -- --target aarch64-apple-darwin` | macOS Apple Silicon `.app` + `.dmg` (use `x86_64-apple-darwin` for Intel) |
| `npm run build:android` | Android `.apk` (needs the Android SDK + NDK and `npx tauri android init` once) |
| `npm run fetch:sidecars -- --target <triple>` | Download sidecars for another target triple |
| `npm run icons` | Regenerate all icons from `src-tauri/icons/app-icon.svg` |

### Bundled yt-dlp and FFmpeg

`scripts/fetch-sidecars.mjs` downloads **pinned** official builds (yt-dlp from its GitHub releases, FFmpeg 9.1 GPL from BtbN/FFmpeg-Builds), verifies their SHA-256 checksums and stores them as Tauri sidecars in `src-tauri/binaries/` (git-ignored). macOS bundles yt-dlp only: there is no official redistributable static FFmpeg for macOS, so the app uses Homebrew's. At runtime the bundled copy is used first, then the one on your `PATH`. The **Binaries** pill in the sidebar shows which one is active.

### Releases

Pushing a tag such as `v1.2.0` runs [`.github/workflows/release.yml`](.github/workflows/release.yml), which builds Windows (`.exe`, `.msi`), macOS Apple Silicon + Intel (`.dmg`, `.app`), Linux (`.AppImage`, `.rpm`, `.deb`) and Android (`.apk`) and attaches them to a GitHub Release.

Optional repository secrets:

- **Android signing:** `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (otherwise a throwaway key is used, and updates won't install over older APKs).
- **macOS signing + notarization:** `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` (otherwise the app is ad-hoc signed).
- **In-app updates:** `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (see below).

### In-app updates

The desktop app checks `https://github.com/MehulK-techie/Mk-toolbox/releases/latest/download/latest.json` 8 seconds after launch (and every 6 hours) and shows a small update pill only when something newer exists. **Check for Updates** (Settings → Updates and the sidebar footer) always ends in a visible state: *Checking for updates…*, *Update Available: vX.Y.Z* with release notes and **Download & Restart**, *You're on the latest version*, or *Update check failed: reason* with **Open GitHub Releases ↗**. On Android, in a browser, or when a build can't use the updater (unsigned dev builds), the app asks the public GitHub Releases API instead, compares versions and links the matching `.apk` / installer directly. When a newer release exists it turns into **Update Available (vX.Y.Z) — Restart to Apply**: one click downloads the installer, verifies its signature, installs it and relaunches. The check runs in Rust through Tauri's updater plugin, which is loaded on demand, so cold start is unaffected. Android updates still come from a new `.apk`.

Every release publishes `latest.json`. To make updates install in-app, sign them once:

1. Generate a key pair (keep the private key and password safe; losing it means users must reinstall manually):
   ```bash
   npx tauri signer generate -w ~/.tauri/mk-toolbox.key
   ```
2. In **Settings → Secrets and variables → Actions**:
   - **Secrets:** `TAURI_SIGNING_PRIVATE_KEY` = the contents of `~/.tauri/mk-toolbox.key`, and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` = its password (leave it out if you set none).
   - **Variables:** `TAURI_UPDATER_PUBKEY` = the contents of `~/.tauri/mk-toolbox.key.pub`. (Or paste it into `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`; the public key isn't secret.)
3. Bump `version` in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, then push a tag like `v1.2.0`. The run's **Updater signing** notice should say "Updater signing enabled". To make a broken key fail the release instead of falling back, add the variable `TAURI_UPDATER_REQUIRE_SIGNED` = `true`.

**Unsigned fallback:** without the secret, or if the key, its password or the public key don't work together (the release job checks them before building and says why in an **Updater signing** warning on the run), the build still succeeds unsigned and `latest.json` is published with `"signed": false`. The app still notices the new version, but the banner says **Download from GitHub** and opens the release page instead of installing. If a signed download ever fails to verify or install, the app also falls back to the release page. Builds made before you added the key carry no public key, so users on those builds update manually once.

### Project layout

```
src/                     React + TypeScript UI
  modules/<tool>/        one folder per module (pdf, qr, image, ocr, media, dev, clipboard, …)
  lib/                   PDF, OCR, QR rendering, clipboard, theme, routing, helpers
src-tauri/               Rust backend (Tauri v2)
  src/commands/          yt-dlp, ffmpeg, Reel Visualizer + Whisper, OCR, HTTP client, file store…
  src/commands/mobile/   Android stand-ins for desktop-only commands
scripts/                 asset copy + sidecar download
```

<details>
<summary>Building on Windows without Visual Studio (GNU toolchain)</summary>

With Rust's `x86_64-pc-windows-gnu` toolchain, MinGW tools trip over spaces in `C:\Users\<First Last>`. Run `source scripts/rust-env.sh` in Git Bash before `cargo` / `npm run tauri …`; it points the linker, `windres` and the Cargo target folder at space-free paths. The standard MSVC toolchain needs none of this.
</details>

## Contributing

Bug reports, ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MK Toolbox is released under the [MIT License](LICENSE). It bundles yt-dlp (Unlicense), FFmpeg (GPL v3 build, Windows/Linux), PDF.js, Tesseract.js, pdf-lib, Excalidraw and other open-source projects; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), which also covers acceptable use. Only download content you have the right to save.
