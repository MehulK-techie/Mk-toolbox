# MK Toolbox

A desktop and Android app for everyday file work: PDFs, text scanning, images, QR codes, video downloads, transcripts and developer utilities. Files are processed on your device. There is no account and no telemetry.

[Download the latest release](https://github.com/MehulK-techie/Mk-toolbox/releases/latest) for Windows, macOS, Linux or Android.

![Home](docs/screenshots/home.png)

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

## Tools

| Group | Tool | What it does |
| --- | --- | --- |
| PDF | Organize & merge | Reorder, rotate, delete and combine pages; images to PDF |
| | Convert PDF | PDF to images, text or Markdown, with OCR for scans; metadata cleanup |
| | Split | By range, every N pages, or selected pages |
| | Compress PDF | Presets such as "under 2 MB" |
| | Sign & stamp | Signatures, page numbers, watermarks, redaction |
| | Protect & unlock | AES-256 passwords |
| | Document to PDF | Markdown or HTML to PDF |
| Images & QR | Compress to size | Hit an exact KB limit |
| | Convert & resize | WebP, AVIF, JPG, PNG, ICO in batches; strips location data |
| | Crop & passport | Crop and passport photo sizes |
| | QR designer, Scan QR code | Link, Wi-Fi, contact, UPI and text codes, checked to scan before export |
| Text | Text scanner | English and Hindi from photos, screenshots and scanned PDFs |
| | Quick notes | Notes and clipboard history |
| Video (desktop) | Video downloader | YouTube, Instagram, X, Reddit and others through yt-dlp, with trimming |
| | Trim & convert | Cut, compress and convert local files with FFmpeg |
| | Transcript maker | Built-in whisper.cpp, output as text or SRT |
| | Reel visualizer | Playback with storyboard and synced transcript (Android plays local videos) |
| Developer | JSON, JWT, diff, regex, converters, generators, cron, colours, bits, code cards | Switch on in Settings → General |
| | API tester | HTTP client without browser CORS limits |
| | Whiteboard | Excalidraw, saved as you draw |

<p>
  <img src="docs/screenshots/pdf-loaded.png" width="49%" alt="Compress PDF with a file loaded">
  <img src="docs/screenshots/trim-running.png" width="49%" alt="A video being converted, with progress and Cancel">
</p>

### Working in the app

- `Ctrl+K` finds any tool, recent file or action. `Ctrl+B` collapses the sidebar. `Ctrl+0`–`Ctrl+9` jump to a section and `Ctrl+,` opens Settings. macOS uses `⌘`.
- Long work shows in the bar at the bottom with progress, elapsed time and **Cancel**. **Activity** keeps the results.
- Exports go to `Downloads/MK-Toolbox` or a folder you choose. An existing file is never replaced; the new one gets a number.
- **Settings → Environment** shows which helper programs were found and how to install a missing one. **Settings → Diagnostics** opens the log.

### Where data is kept

| What | Where |
| --- | --- |
| Whiteboard, API history | `~/.mk-toolbox` (private app storage on Android) |
| Copies made before a data change | `~/.mk-toolbox/backups`, last five |
| Whisper models | The app's data folder |
| Log | The app's log folder, 1 MB per file, no file contents or credentials |

The API tester does not save tokens or passwords. You enter them again after a restart.

## Privacy

- PDFs, images, OCR, clipboard history and every conversion run **on your device**. Files are never uploaded anywhere.
- The OCR engine and language data, PDF engine and fonts ship inside the app, so those tools work with Wi-Fi off.
- The app only touches the network for things you ask for (downloading media from a link, a one-time Whisper model download from Hugging Face, a request from API Tester) and for the update check, which reads GitHub Releases and sends nothing about you.
- Reel transcripts are generated **on your device** (captions or local Whisper). The **AI digest** is only copied to your clipboard; nothing is sent to an AI service unless you paste it there yourself.

How the app limits what a hostile file or link can do is described in [SECURITY.md](SECURITY.md).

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
| `npm test`, `npm run test:rust` | Unit and Rust tests |
| `npm run test:e2e`, `npm run test:screens` | Browser flows and screenshots (after `npm run build`) |
| `npm run icons` | Regenerate all icons from `src-tauri/icons/app-icon.svg` |

### Built-in Whisper (whisper.cpp)

The desktop app compiles [whisper.cpp](https://github.com/ggml-org/whisper.cpp) in through [`whisper-rs`](https://codeberg.org/tazz4843/whisper-rs), so building needs **CMake** and **Clang/libclang** in addition to the Tauri prerequisites (Ubuntu: `sudo apt install cmake clang libclang-dev`; macOS: Xcode CLT + `brew install cmake`; Windows: Visual Studio's C++ CMake tools, plus LLVM for bindgen). Android builds don't include it.

- **CPU:** `src-tauri/.cargo/config.toml` sets `GGML_NATIVE=OFF`, so builds run on any x86-64 CPU with AVX2/FMA/F16C (2013+) instead of only on the build machine. The app checks those features at runtime and falls back to an external CLI on older CPUs.
- **GPU:** macOS builds use **Metal**. For Windows/Linux, `npm run tauri build -- --features gpu-vulkan` builds with **Vulkan** (needs the Vulkan SDK: headers + `glslc`; users need the Vulkan loader, which GPU drivers install). Release CI builds it when the repository variable `MK_GPU_VULKAN` is `true`. `--features gpu-cuda` is available for local NVIDIA builds. If the GPU can't start, the same run happens on the CPU.
- **Models** (GGML, multilingual) download from `huggingface.co/ggerganov/whisper.cpp` on first use, through a `.part` file that is renamed only when complete. Test a real run with `MK_WHISPER_MODEL=/path/to/ggml-base.bin MK_WHISPER_AUDIO=speech.mp4 MK_WHISPER_EXPECT_TEXT=1 cargo test --lib engine_e2e -- --nocapture` in `src-tauri/`.

### Bundled yt-dlp and FFmpeg

`scripts/fetch-sidecars.mjs` downloads **pinned** official builds (yt-dlp from its GitHub releases, FFmpeg 9.1 GPL from BtbN/FFmpeg-Builds), verifies their SHA-256 checksums and stores them as Tauri sidecars in `src-tauri/binaries/` (git-ignored). macOS bundles yt-dlp only: there is no official redistributable static FFmpeg for macOS, so the app uses Homebrew's. At runtime the bundled copy is used first, then the one on your `PATH`. Settings → Environment shows which one is active.

### Releases

Pushing a tag such as `v1.2.0` runs [`.github/workflows/release.yml`](.github/workflows/release.yml), which builds Windows (`.exe`, `.msi`), macOS Apple Silicon + Intel (`.dmg`, `.app`), Linux (`.AppImage`, `.rpm`, `.deb`) and Android (`.apk`) and attaches them to a GitHub Release.

Optional repository secrets:

- **Android signing:** `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` (otherwise a throwaway key is used, and updates won't install over older APKs).
- **macOS signing + notarization:** `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` (otherwise the app is ad-hoc signed).
- **In-app updates:** `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (see below).

### In-app updates

The desktop app looks for a newer release shortly after launch and every six hours. **Settings → Updates** checks on demand. The check and the install run in Rust: the version in the manifest must be signed and higher than the installed one, and the installer's signature is verified before it runs. Android and unsigned builds link to the release page.

Every release publishes `latest.json`. To make updates install in-app, sign them once:

1. Generate a key pair (keep the private key and password safe; losing it means users must reinstall manually):
   ```bash
   npx tauri signer generate -w ~/.tauri/mk-toolbox.key
   ```
2. In **Settings → Secrets and variables → Actions**:
   - **Secrets:** `TAURI_SIGNING_PRIVATE_KEY` = the contents of `~/.tauri/mk-toolbox.key`, and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` = its password (leave it out if you set none).
   - **Variables:** `TAURI_UPDATER_PUBKEY` = the contents of `~/.tauri/mk-toolbox.key.pub`. (Or paste it into `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`; the public key isn't secret.)
3. Bump `version` in `package.json`, `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, then push a tag like `v1.2.0`. The run's **Updater signing** notice should say "Updater signing enabled". To make a broken key fail the release instead of falling back, add the variable `TAURI_UPDATER_REQUIRE_SIGNED` = `true`.

**Without a key**, or when the key, password and public key don't match, the release still builds and `latest.json` says `"signed": false`. The app then offers **Download from GitHub**. Builds made before you added the key carry no public key, so people on those builds update by hand once. In-app installs also need the release to be signed with a Tauri CLI recent enough to sign the version; the one in `package.json` is.

### Project layout

```
src/                     React + TypeScript UI
  modules/<tool>/        one folder per module (pdf, qr, image, ocr, media, dev, clipboard, …)
  components/            shell, command palette, status bar and the UI kit
  lib/                   PDF, OCR, tasks, checked storage, bridge to Rust, helpers
tests/                   unit tests, browser flows, screenshots
docs/AUDIT.md            v3 audit: inventory, findings, tests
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
