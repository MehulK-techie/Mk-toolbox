# Third-party notices

MK Toolbox is MIT-licensed (see [LICENSE](LICENSE)). It ships with, or
downloads at build time, the third-party software listed below. Each component
keeps its own license, and nothing here changes those terms.

## Bundled programs (sidecars)

These are separate programs placed next to the MK Toolbox executable in the
desktop installers. MK Toolbox runs them as child processes. It does not link
against them.

### yt-dlp: The Unlicense (public domain)

- Project: <https://github.com/yt-dlp/yt-dlp>
- Version bundled: pinned in `scripts/fetch-sidecars.mjs` (`YTDLP_VERSION`), downloaded from the official GitHub release and checked against its `SHA2-256SUMS`. Windows uses `yt-dlp.exe`, Linux `yt-dlp_linux` / `yt-dlp_linux_aarch64`, macOS the universal `yt-dlp_macos`.
- The standalone yt-dlp executables are built with PyInstaller and contain a Python runtime and libraries under their own (permissive) licenses. See `THIRD_PARTY_LICENSES.txt` in the yt-dlp release for those.

### FFmpeg: GNU GPL v3 (this build)

- Project: <https://ffmpeg.org>
- Build used: the `n9.1` GPL builds from <https://github.com/BtbN/FFmpeg-Builds> (`ffmpeg-n9.1-latest-<platform>-gpl-9.1`), checked against the release's `checksums.sha256`.
- FFmpeg itself is LGPL v2.1+. These builds enable GPL components (for example libx264), so **the bundled binary as a whole is GPL v3**.
- **Source code:** the matching FFmpeg source is at <https://github.com/FFmpeg/FFmpeg/tree/release/9.1> (or <https://ffmpeg.org/releases/>). The build scripts and the exact library versions are at <https://github.com/BtbN/FFmpeg-Builds>. On request, we will provide the complete corresponding source for any FFmpeg binary we distributed, for three years from that distribution.
- The GPL applies to the `ffmpeg` executable only. MK Toolbox talks to it over the command line, and its own code stays MIT.
- To use a different FFmpeg (for example an LGPL-only build), delete the bundled `ffmpeg` next to the app. MK Toolbox then falls back to the `ffmpeg` on your `PATH`.
- **macOS builds do not bundle FFmpeg.** The widely available static macOS builds are compiled with `--enable-nonfree` and may not be redistributed, so the macOS app uses the FFmpeg you install yourself (`brew install ffmpeg`).

## Speech-to-text engine and models

### whisper.cpp / ggml: MIT

- Project: <https://github.com/ggml-org/whisper.cpp>, compiled into the desktop app through [`whisper-rs`](https://codeberg.org/tazz4843/whisper-rs) (Unlicense) and `whisper-rs-sys`.

### Whisper model weights: MIT

- OpenAI Whisper (<https://github.com/openai/whisper>), converted to GGML by the whisper.cpp project and downloaded on first use from <https://huggingface.co/ggerganov/whisper.cpp>. They are not shipped in the installers.

### Silero VAD: MIT

- <https://github.com/snakers4/silero-vad>, GGML conversion downloaded on first use from <https://huggingface.co/ggml-org/whisper-vad>.

## Libraries in the app

| Component | License | Used for |
| --- | --- | --- |
| [PDF.js](https://github.com/mozilla/pdf.js) (`pdfjs-dist`) | Apache-2.0 | Rendering PDFs, text extraction |
| [Tesseract.js](https://github.com/naptha/tesseract.js) + tesseract.js-core | Apache-2.0 | Offline OCR engine (WASM) |
| Tesseract trained data (`eng`, `hin`, via `@tesseract.js-data`) | Apache-2.0 (data) / MIT (packaging) | OCR language models |
| [Excalidraw](https://github.com/excalidraw/excalidraw) | MIT | Whiteboard |
| [pdf-lib](https://github.com/Hopding/pdf-lib) (`@cantoo/pdf-lib` fork) | MIT | Creating and editing PDFs |
| [fontkit](https://github.com/foliojs/fontkit) (`@cantoo/fontkit` fork) | MIT | Embedding fonts in generated PDFs |
| [Mermaid](https://github.com/mermaid-js/mermaid) and [KaTeX](https://github.com/KaTeX/KaTeX) (via Excalidraw's Mermaid import) | MIT | Mermaid diagrams on the Whiteboard |
| [jSquash](https://github.com/jamsinclair/jSquash) (`@jsquash/webp`, `@jsquash/avif`) | Apache-2.0 (codecs: libwebp BSD-3-Clause, libavif BSD-2-Clause, libaom BSD-2-Clause) | WebP / AVIF encoding |
| [node-qrcode](https://github.com/soldair/node-qrcode) | MIT | QR code generation |
| [jsQR](https://github.com/cozmo/jsQR) | Apache-2.0 | QR code scanning |
| [highlight.js](https://github.com/highlightjs/highlight.js) | BSD-3-Clause | Syntax highlighting |
| [marked](https://github.com/markedjs/marked) | MIT | Markdown parsing |
| [DOMPurify](https://github.com/cure53/DOMPurify) | Apache-2.0 or MPL-2.0 | HTML sanitising |
| [yaml](https://github.com/eemeli/yaml) | ISC | YAML conversion |
| [Papa Parse](https://github.com/mholt/PapaParse) | MIT | CSV conversion |
| [Lucide](https://github.com/lucide-icons/lucide) (`lucide-react`) | ISC | Icons |
| [Fontsource](https://github.com/fontsource/fontsource) packages | MIT (packaging) | Bundling the UI fonts offline |
| [React](https://github.com/facebook/react) | MIT | UI |
| [Radix UI](https://github.com/radix-ui/primitives) (`radix-ui`) | MIT | Accessible dialogs, menus, tabs, switches |
| [Zod](https://github.com/colinhacks/zod) | MIT | Checking saved settings and history |
| [buffer](https://github.com/feross/buffer) | MIT | Needed by the OCR worker |
| [Tauri](https://github.com/tauri-apps/tauri) and its plugins | MIT or Apache-2.0 | Desktop / Android shell |
| [reqwest](https://github.com/seanmonstar/reqwest), [tokio](https://github.com/tokio-rs/tokio), [serde](https://github.com/serde-rs/serde), [rustls](https://github.com/rustls/rustls) and other Rust crates | MIT and/or Apache-2.0 (ring: ISC-style + OpenSSL) | Rust backend |

## Fonts

| Font | License | Where |
| --- | --- | --- |
| Liberation Sans (shipped with PDF.js) | SIL OFL 1.1 | Text in Markdown → PDF output |
| Excalifont, Virgil, Nunito, Lilita One, Assistant, Cascadia Code, Liberation Sans | SIL OFL 1.1 | Whiteboard |
| Comic Shanns | MIT | Whiteboard |
| Inter (variable) | SIL OFL 1.1 | App interface |
| JetBrains Mono (variable) | SIL OFL 1.1 | Code, numbers and shortcuts |

The full license texts are in each package under `node_modules/` (and in the
crate sources for Rust dependencies). PDF.js's font licenses are in
`public/pdfjs/standard_fonts/LICENSE_*` after `npm install`.

## Intended use

MK Toolbox is a personal productivity tool, for educational and personal use.

- **Downloads:** only download media you own, that is in the public domain, or that you have permission to save. Respect the terms of service of the sites you use and the copyright laws where you live. The authors do not endorse or support using MK Toolbox to infringe copyright or bypass access controls.
- **Documents:** the PDF protect/unlock tools are for files you are entitled to open. They do not crack unknown passwords.
- **No warranty:** the software is provided "as is" (see LICENSE). Keep backups of important files before processing them.

MK Toolbox has no affiliation with, and no endorsement from, YouTube, Google, the FFmpeg project or the yt-dlp project.
