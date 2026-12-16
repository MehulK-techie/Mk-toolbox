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

**Home** opens on a compact drop / paste bar (drop a file anywhere on the page, press `Ctrl+V` / `⌘V`, or tap **Paste**), five one-tap **Quick tasks** and a **Recent** strip that reopens the PDFs, clips and images you saved:

- Shrink a PDF under 2 MB (for college and government portals)
- Save an Instagram Reel or video clip
- Scan a photo or notes to editable text
- Make a UPI or Wi-Fi QR code
- Send a file to your phone or laptop (LocalSend)

Copy a link, a colour or a screenshot and a clipboard card offers the next step (*link → Download / Visualize / QR*, *image → Text Scanner / Compress / QR logo*).

**Everyday mode is the default.** The sidebar (and the phone's bottom bar) shows Home, PDFs, Video & Reels, Images & QR and Text Scanner & Notes. **Developer Tools** (Developer Utilities, API Tester, Whiteboard and the binaries panel) appear once you switch them on in **Settings → Developer Tools**; installs upgraded from v1.x keep them on.

| Section | Shortcut | What you get |
| --- | --- | --- |
| **PDFs** | `Ctrl+1` | **Organize & Merge** and **Images → PDF** use a touch-first page grid: drag on desktop, press-and-hold (180 ms) or the `⠿` handle on phones with edge auto-scroll, always-visible ◀ / ▶ nudge, rotate and delete buttons, a `#n` badge that moves a page straight to any position, and **Tap in Order** to number pages by tapping them. Also *PDF → Images*, *PDF → Text / Markdown* with OCR fallback, metadata cleanup, **Split**, **Compress** with human presets (*Portal Ready (< 2 MB)*, *Balanced Quality*, *Smallest Size*), **Protect & Unlock** (AES-256), **Sign & Stamp** (signatures, page numbers, watermarks, true redaction) and **Document → PDF** (Markdown / HTML). On phones the main button sits in a sticky bar with an **Options** sheet. |
| **Video & Reels** | `Ctrl+5`, `Ctrl+6` | **Video Downloader** on local `yt-dlp`: paste a YouTube (videos, Shorts, playlists), Instagram (Reels, posts, carousels, stories), X, Reddit, TikTok, Facebook or Pinterest link and a preview card shows the thumbnail, title, creator and duration with format pills and estimated sizes (*Best Video (1080p MP4)*, *Data Saver (720p)*, *4K Ultra*, *Audio Only (MP3 320k)*, *Subtitles (.srt)*, more under *More formats*). **Trim Clip** puts a two-handle timeline with editable `MM:SS` times on the card and downloads only that part (`--download-sections … --force-keyframes-at-cuts`, with a full download + ffmpeg cut as fallback). Every video ends up as **MP4 with H.264 + AAC** so it plays on Android, iPhone, Windows and WhatsApp. Login walls (Instagram) show **Connect Browser Session**, which uses `--cookies-from-browser` (Chrome, Firefox, Edge, Brave) or an imported `cookies.txt`. The queue shows live speed and progress with **Open File**, **Send via LocalSend** and **Show in Folder**. *Trim & Convert* edits local files with ffmpeg. **Reel Visualizer** plays videos with speed control, a storyboard, a synced transcript (captions, `.srt`/`.vtt`, or the built-in offline Whisper) and a copyable AI digest. |
| **Transcript Maker** | (search) | Drop a batch of `.mp4`, `.mov`, `.mkv`, `.webm`, `.mp3`, `.m4a` or `.wav` files, tick **Auto-transcribe after download** in the Downloader, or press **Transcribe** on a finished download, and each one is transcribed on this computer by the **built-in Whisper engine** (whisper.cpp compiled into the app through `whisper-rs`: no Python, no CLI, nothing to install). ffmpeg first turns the audio into 16 kHz mono WAV; the first run downloads the model once into the app's data folder (`models/`), with a progress bar. Pick **Fast** (Base, 142 MB) or **Accurate** (Small, 466 MB, or Large v3 Turbo for Hindi/Hinglish) and Auto-detect, English or Hindi. Each card shows real progress, streams the transcript in while it is being written and has **Cancel**; finished cards have timestamps on/off, **Copy**, **Download .txt** and **Download .srt**, and **Copy All as Markdown** pastes numbered transcripts straight into an AI chat. Silence is filtered with Silero VAD. Metal GPU on macOS, CPU everywhere else (Vulkan is an opt-in build). **Settings → Transcription** downloads, deletes and picks models, or switches to an external whisper.cpp / faster-whisper CLI. Desktop only. |
| **Images & QR** | `Ctrl+3`, `Ctrl+2` | **Images**: compress to an exact KB limit for forms, *WhatsApp / Social Ready*, *High Quality* and *Strip Location Data* presets, batch convert (WebP, AVIF, JPG, PNG, ICO) and resize, crop and passport photos. **QR Codes**: link, Wi-Fi, vCard, UPI and text QR codes with styles, gradients, a centre logo and frames, checked to scan before export (alignment patterns always stay solid); a **Scan** tab reads QR codes from images, the clipboard or the camera. |
| **Text Scanner & Notes** | `Ctrl+4`, `Ctrl+8` | **Photo & PDF Text Scanner**: English + Hindi text from screenshots, photos and scanned PDFs, with crop, clean-up, copy, `.txt` / `.md` and searchable PDF export. **Quick Notes**: write a note (saved and pinned), and find anything you copied earlier; `Ctrl+Shift+V` opens it from anywhere. |
| **Developer Utilities** *(Developer Tools)* | `Ctrl+7` | Auto-detect, JSON format / diff, JSON ⇄ YAML ⇄ CSV, JWT, text diff, regex and encoders, hashes and generators, cron, colours, Bits & Bases, Code Cards. |
| **API Tester** *(Developer Tools)* | `Ctrl+K` → API | HTTP client without browser CORS limits: params, headers, auth, JSON body, highlighted responses, history. |
| **Whiteboard** *(Developer Tools)* | `Ctrl+9` | Excalidraw sketchpad that follows the theme, autosaved, PNG / SVG export. |
| **Settings** | `Ctrl+,` | Daylight / Dark / System theme (also one click in the sidebar), Developer Tools, Downloader login (browser session or `cookies.txt`), updates, clipboard privacy, binaries and LocalSend (Developer Tools), shortcuts. |

More shortcuts: `Ctrl+K` command palette (every tool, sub-action and recent clipboard item) · `Ctrl+B` collapse the sidebar · `Ctrl+0` Home. **On macOS every shortcut uses `⌘` instead of `Ctrl`**, and the app's hints show `⌘` automatically.

**Built for urgent moments** (exams, labs, viva): the app shell starts in well under a second, and heavy engines (pdf.js, Tesseract OCR, Excalidraw, syntax highlighting) only load when you open the tool that needs them. Every output has a **Copy** button.

### Android

The phone layout uses a top bar and a four-tab bottom bar (Home, PDFs, Downloader, More), single-column cards, 48px touch targets and safe-area padding for status bars, camera cutouts and gesture navigation. The Android **Back** gesture closes sheets, drawers and tools before it leaves the app. Everything runs on the phone except the yt-dlp / FFmpeg / Whisper steps. The **Downloader** tab explains that downloading runs in the computer app (Android doesn't let apps run yt-dlp or ffmpeg) and points to LocalSend for moving the MP4 over; the Reel Visualizer still plays gallery videos with speed control, a storyboard and imported captions, OCR has a **Take Photo** button, and outputs can go straight to WhatsApp, Gmail or Classroom with **Share** where the system share sheet is available. PDF thumbnails render one at a time at no more than 2x pixel density so big PDFs don't run the WebView out of memory. The Rust side reports what each build can do through `get_platform_capabilities`.

### Where your stuff is saved

- Downloads and exports: `Downloads/MK-Toolbox` (you can choose another folder).
- Whiteboard and API history: the `.mk-toolbox` folder in your home directory. On Android they live in the app's private storage.

## Privacy & offline guarantee

- **No account, no telemetry, no analytics, no cloud.**
- PDFs, images, OCR, clipboard history and every conversion run **on your device**. Files are never uploaded anywhere.
- The OCR engine and language data, PDF engine and fonts ship inside the app, so everything works with Wi-Fi off.
- The app only touches the network for things you ask for (downloading media from a link, a one-time Whisper model download from Hugging Face, a request from API Tester) and for the update check, which reads GitHub Releases and sends nothing about you.
- Reel transcripts are generated **on your device** (captions or local Whisper). The **AI digest** is only copied to your clipboard; nothing is sent to an AI service unless you paste it there yourself.

---

## Build from source

You need **Node.js 20+**, the **Rust** toolchain ([rustup.rs](https://rustup.rs)) and the [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS:

- **Windows:** Visual Studio C++ Build Tools and the WebView2 runtime (preinstalled on Windows 11).
- **macOS:** Xcode Command Line Tools (`xcode-select --install`).
- **Fedora:** `sudo dnf install webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel cmake clang-devel && sudo dnf group install c-development`
- **Ubuntu/Debian:** `sudo apt install libwebkit2gtk-4.1-dev libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev patchelf cmake clang libclang-dev`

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

### Built-in Whisper (whisper.cpp)

The desktop app compiles [whisper.cpp](https://github.com/ggml-org/whisper.cpp) in through [`whisper-rs`](https://codeberg.org/tazz4843/whisper-rs), so building needs **CMake** and **Clang/libclang** in addition to the Tauri prerequisites (Ubuntu: `sudo apt install cmake clang libclang-dev`; macOS: Xcode CLT + `brew install cmake`; Windows: Visual Studio's C++ CMake tools, plus LLVM for bindgen). Android builds don't include it.

- **CPU:** `src-tauri/.cargo/config.toml` sets `GGML_NATIVE=OFF`, so builds run on any x86-64 CPU with AVX2/FMA/F16C (2013+) instead of only on the build machine. The app checks those features at runtime and falls back to an external CLI on older CPUs.
- **GPU:** macOS builds use **Metal**. For Windows/Linux, `npm run tauri build -- --features gpu-vulkan` builds with **Vulkan** (needs the Vulkan SDK: headers + `glslc`; users need the Vulkan loader, which GPU drivers install). Release CI builds it when the repository variable `MK_GPU_VULKAN` is `true`. `--features gpu-cuda` is available for local NVIDIA builds. If the GPU can't start, the same run happens on the CPU.
- **Models** (GGML, multilingual) download from `huggingface.co/ggerganov/whisper.cpp` on first use, through a `.part` file that is renamed only when complete. Test a real run with `MK_WHISPER_MODEL=/path/to/ggml-base.bin MK_WHISPER_AUDIO=speech.mp4 MK_WHISPER_EXPECT_TEXT=1 cargo test --lib engine_e2e -- --nocapture` in `src-tauri/`.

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
  src/commands/          yt-dlp, ffmpeg, Reel Visualizer, built-in Whisper + model manager, OCR, HTTP client, file store…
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
