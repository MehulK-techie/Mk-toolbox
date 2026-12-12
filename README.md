<p align="center">
  <img src="public/logo.svg" width="96" alt="MK Toolbox logo">
</p>

<h1 align="center">MK Toolbox</h1>

<p align="center">
  One small app for everyday file jobs: PDFs, videos, images, QR codes, OCR, notes and developer tools.<br>
  <b>Works offline. Nothing is uploaded. Nothing else to install.</b>
</p>

---

## Install

Download the file for your system from the [**Releases**](../../releases/latest) page.

| System | File to download | How to install |
| --- | --- | --- |
| **Windows 10/11** | `MK.Toolbox_x.y.z_x64-setup.exe` | Double-click it. If SmartScreen says *"Windows protected your PC"*, click **More info → Run anyway** (the app isn't code-signed yet). The `.msi` file works too and suits managed PCs. |
| **Fedora / RHEL** | `MK.Toolbox-x.y.z-1.x86_64.rpm` | `sudo dnf install ./MK.Toolbox-*.rpm` |
| **Any other Linux** | `MK.Toolbox_x.y.z_amd64.AppImage` | `chmod +x MK.Toolbox_*.AppImage` then double-click it (or run it from a terminal). Ubuntu/Debian users can also use the `.deb`. |
| **Android 7+** | `MK-Toolbox_x.y.z_arm64.apk` | Open it on your phone. When asked, allow your browser or file manager to *install unknown apps*. |

That's it. The desktop installers already include **yt-dlp** and **FFmpeg**, so video downloads, trimming and compression work right away.

## Using it

Open the app and you land on **Home**. **Drop any file** onto the big box (or press `Ctrl+V`) and MK Toolbox suggests what to do with it:

- a **PDF** → compress, merge, split, protect, sign, convert, OCR
- **images** → shrink to WebP/AVIF, read text (OCR), scan a QR code, combine into a PDF
- a **video / audio** file → trim or compress
- **JSON / YAML / CSV** → format or convert
- **Markdown / HTML** → a clean PDF
- a **YouTube link** (paste it) → the downloader

Settings stay out of the way: each tool only shows its options once you've given it something to work on.

### The tools

| Tool | Shortcut | What it does |
| --- | --- | --- |
| **Home** | `Ctrl+0` | Smart dropzone, quick-launch cards |
| **PDF Studio** | `Ctrl+1` | Merge & reorder pages, split, compress / grayscale, password-protect / unlock, watermark & e-sign, images ⇄ PDF, text & metadata, **Markdown / HTML → PDF** |
| **Media Downloader** | `Ctrl+2` | Paste a link → *Best MP4 (up to 4K)*, *720p*, *MP3 320*, *Opus*, or *Subtitles* (`.srt` + a clean `.txt` transcript). Playlists, live progress, **Open Folder** |
| **Image, Video & QR** | `Ctrl+3` | Batch WebP/AVIF optimizer (resize, strip GPS/EXIF), video/audio trimmer & compressor, **QR Studio** (links, Wi-Fi, UPI payments → SVG/PNG; scan QR codes from images or the clipboard) |
| **OCR & Smart Reader** | `Ctrl+4` | Text from screenshots, photos and **scanned PDFs**, in English + Hindi. PDFs that already have text are read instantly |
| **Scratchpad & Pins** | `Ctrl+5` | Markdown notes that save as you type, plus **Clipboard Pins** for snippets you paste often |
| **Whiteboard** | `Ctrl+6` | Excalidraw sketchpad (dark mode), autosaved; export PNG/SVG |
| **API Lab** | `Ctrl+7` | HTTP client without CORS limits: methods, params, headers, Bearer/Basic auth, JSON body, highlighted response, timing, history |
| **Dev Knife** | `Ctrl+8` | JSON format/diff, JSON ⇄ YAML ⇄ CSV, JWT decoder, regex tester, Base64/URL, text diff, password / UUID / hash generators, **Code Card** (pretty PNG of a code snippet) |

More shortcuts: `Ctrl+K` search every tool · `Ctrl+B` collapse the sidebar · click the logo to go Home.

### Where your stuff is saved

- Downloads and exports: `Downloads/MK-Toolbox` (you can pick another folder)
- Notes, pins, whiteboard and API history: the `.mk-toolbox` folder in your home directory (`scratchpad.md`, `pins.json`, `canvas.excalidraw`, `api-history.json`). On Android they live in the app's private storage.

### Android notes

Everything runs on the phone except the **Media Downloader** and the **video trimmer**, which need yt-dlp/FFmpeg and so are desktop-only. The app tells you when that's the case.

## Privacy

There is no account, no telemetry and no analytics. PDFs, images and OCR are all processed on your device. The app only goes online when you ask it to: downloading media, or sending a request from API Lab.

---

## Build it yourself

You need **Node.js 20+** and **Rust** ([rustup.rs](https://rustup.rs)), plus the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS:

- **Fedora:** `sudo dnf install webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel && sudo dnf group install c-development`
- **Windows:** the WebView2 runtime (preinstalled on Windows 11) and the Visual Studio C++ Build Tools

Then:

```sh
npm install              # also copies OCR data, PDF.js and whiteboard fonts into public/
npm run tauri dev        # run the app with hot reload
```

| Command | Result |
| --- | --- |
| `npm run build` | Type-check + production web bundle (also fetches sidecars, but keeps going if offline) |
| `npm run build:desktop` | Installers for the current OS → `src-tauri/target/release/bundle/` |
| `npm run build:android` | Android `.apk` (needs the Android SDK + NDK, then `npx tauri android init` once) |
| `npm run fetch:sidecars` | Download the pinned yt-dlp + FFmpeg into `src-tauri/binaries/` (SHA-256 verified, cached) |
| `npm run icons` | Regenerate every app icon from `src-tauri/icons/app-icon.svg` |

### About the bundled yt-dlp and FFmpeg

`scripts/fetch-sidecars.mjs` downloads **pinned** official builds (yt-dlp from its GitHub releases, FFmpeg 9.1 GPL from BtbN/FFmpeg-Builds), checks their SHA-256 checksums and saves them as Tauri sidecars (`src-tauri/binaries/<name>-<target-triple>`, git-ignored). To update, change `YTDLP_VERSION` / `FFMPEG_BRANCH` at the top of the script.

At runtime the app uses the bundled copy first and falls back to one on your `PATH`. The **Binaries** pill at the bottom of the sidebar shows which copy is in use.

### Making a release

Push a version tag and GitHub Actions builds everything ([`.github/workflows/release.yml`](.github/workflows/release.yml)):

```sh
git tag v1.0.0 && git push origin v1.0.0
```

You get Windows `.exe` + `.msi`, Linux `.rpm` + `.AppImage` + `.deb` and an Android `.apk` on a new GitHub Release. To sign the APK with your own key (so updates install over each other), add these repository secrets: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`. Without them a throwaway key is used.

### Project layout

```
src/                     React UI
  modules/home/          Home hub + smart dropzone
  modules/<tool>/        one folder per tool
  lib/                   PDF, OCR, Markdown→PDF engine, routing, helpers
src-tauri/               Rust backend (Tauri v2)
  src/commands/          yt-dlp, ffmpeg, OCR, HTTP client, file store…
  src/commands/mobile/   Android stand-ins for desktop-only commands
scripts/                 asset copy + sidecar download
```

<details>
<summary>Building on Windows without Visual Studio (GNU toolchain)</summary>

The original dev machine uses Rust's `x86_64-pc-windows-gnu` toolchain. MinGW tools trip over the space in `C:\Users\<First Last>`, so run `source scripts/rust-env.sh` in Git Bash before `cargo` / `npm run tauri …`. It points the linker, `windres` and the Cargo target folder at space-free paths. With the standard MSVC toolchain none of this is needed.
</details>

## License

MK Toolbox is released under the [MIT License](LICENSE). It bundles yt-dlp (Unlicense), FFmpeg (GPL v3 build), PDF.js, Tesseract.js, Excalidraw and other open-source projects. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), which also covers acceptable use. MK Toolbox is for personal and educational use: only download content you have the right to save.
