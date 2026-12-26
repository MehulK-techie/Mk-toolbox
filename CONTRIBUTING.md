# Contributing to MK Toolbox

Thanks for helping out. Bug reports, small fixes and focused features are all welcome.

## Ground rules

- **Local first.** Every tool must work offline. No telemetry, no cloud APIs, no uploading user files. A feature that needs the network (like the media downloader or API Lab) only talks to what the user points it at.
- **Fast start.** Heavy engines (PDF.js, Tesseract, Excalidraw, jsQR, highlight.js) are loaded lazily with `import()` when a tool is opened. Don't import them from the app shell or from `src/lib/nav.tsx`.
- **One shell, every platform.** Changes should work on Windows, macOS, Linux and Android. Use `src/lib/platform.ts` for shortcut labels (⌘ on macOS, Ctrl elsewhere).
- **Keep licenses clean.** New dependencies need a permissive license compatible with MIT, and an entry in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Getting set up

You need Node.js 20+, Rust (stable) and the [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS.

```bash
npm install
npm run fetch:sidecars   # optional: bundled yt-dlp + ffmpeg for your platform
npm run tauri dev        # desktop app with hot reload
npm run dev              # UI only, in the browser (no native commands)
```

## Before you open a pull request

```bash
npm run build         # type check + production bundle
npm run lint
npm test              # unit tests
npm run test:rust     # Rust tests, including the security regressions
npm run test:e2e      # flows in a real browser, with the Rust side mocked
npm run test:screens  # every screen at three sizes; look at the pictures
cd src-tauri && cargo clippy --all-targets
```

The two browser suites need a built `dist/` and Chromium (`npx playwright install chromium`).

A new Rust command must be listed in `src-tauri/src/lib.rs`, `src-tauri/build.rs` and `src-tauri/capabilities/default.json`. If it takes a path, check it with `Grants` first. See [SECURITY.md](SECURITY.md).

Then:

1. Branch from `main` and keep the PR to one topic.
2. Describe what changed and how you tested it. Screenshots help for UI changes.
3. Say which platforms you tried it on. It's fine if you could only test one.

## Reporting bugs

Open an issue with your OS, the MK Toolbox version you installed (from the release name), what you did, what you expected and what happened. Please don't attach private documents: a small sample file that shows the problem is best.

## License

By contributing you agree that your work is released under the project's [MIT License](LICENSE).
