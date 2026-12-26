// Stand-in for the Rust side, injected before the page loads. `window.mock`
// lets a test change answers and send backend events.
(() => {
  const callbacks = new Map();
  const listeners = new Map();
  let next = 1;
  const store = {};
  const calls = [];
  const folder = '/home/mehul/Downloads/MK-Toolbox';
  const binaries = [
    { name: 'yt-dlp', found: true, path: '/usr/bin/yt-dlp', version: '2026.12.08', source: 'bundled' },
    { name: 'ffmpeg', found: true, path: '/usr/bin/ffmpeg', version: '8.0.1', source: 'bundled' },
    { name: 'tesseract', found: false, path: null, version: null, source: null },
    { name: 'whisper', found: true, path: null, version: 'whisper.cpp 1.8', source: 'bundled' },
  ];
  const answers = {
    check_binaries: () => ({ os: 'linux', binaries, localsend: false }),
    get_platform_capabilities: () => ({ platform: 'linux', arch: 'x86_64', supportsYtDlp: true, supportsFfmpeg: true, supportsWhisper: true }),
    default_output_dir: () => folder,
    store_migrate: () => ({ from: 3, to: 3, backup: null }),
    store_backup: () => '/home/mehul/.mk-toolbox/backups/20261226-101500',
    store_read: ({ name }) => store[name] ?? null,
    store_write: ({ name, content }) => void (store[name] = content),
    store_path: ({ name }) => `/home/mehul/.mk-toolbox/${name}`,
    store_set_aside: ({ name }) => {
      delete store[name];
      return `/home/mehul/.mk-toolbox/${name}.damaged-20261226-101500`;
    },
    list_access: () => [3, [folder, '/home/mehul/Documents/Applications']],
    has_access: () => true,
    clear_access: () => null,
    log_event: () => null,
    read_log: () => ['2026-12-26T10:15:02Z INFO  app: started v3.0.0 on linux x86_64', '2026-12-26T10:15:03Z INFO  store: data layout 0 -> 3, backup: true', '2026-12-26T10:22:41Z ERROR task.media: HTTP Error 403: Forbidden'],
    open_logs: () => null,
    pick_folder: () => folder,
    pick_files: () => ['/home/mehul/Videos/lecture-recording.mp4'],
    pick_save_path: ({ name }) => `${folder}/${name}`,
    save_file: (_, headers) => `${folder}/${decodeURIComponent(headers['x-name'])}`,
    write_in_folder: (_, headers) => `${folder}/${decodeURIComponent(headers['x-name'])}`,
    stage_chunk: () => '/tmp/mk/staged/file',
    unstage: () => null,
    allow_media: ({ path }) => path,
    probe_media: () => ({ duration: 754.2, hasVideo: true, hasAudio: true, size: 182_400_000, summary: ['h264 1920x1080 30 fps', 'aac 48000 Hz stereo'] }),
    start_ffmpeg_job: () => null,
    start_download: () => null,
    cancel_job: () => true,
    reveal_in_folder: () => null,
    open_external: () => null,
    fetch_thumbnail: () => Promise.reject('offline'),
    inspect_url: () => ({
      id: 'x', title: 'Building a bookshelf from two planks', channel: 'Workshop Notes', handle: '@workshopnotes', duration: 612, thumbnail: null, webpageUrl: 'https://www.youtube.com/watch?v=x', extractor: 'youtube', isPlaylist: false, entryCount: null, viewCount: 1, uploadDate: null,
      formats: [
        { id: '137', ext: 'mp4', kind: 'video', height: 1080, fps: 30, vcodec: 'avc1.640028', acodec: null, abr: null, tbr: 2500, filesize: null, note: null },
        { id: '136', ext: 'mp4', kind: 'video', height: 720, fps: 30, vcodec: 'avc1.4d401f', acodec: null, abr: null, tbr: 1400, filesize: null, note: null },
        { id: '140', ext: 'm4a', kind: 'audio', height: null, fps: null, vcodec: null, acodec: 'mp4a.40.2', abr: 128, tbr: 128, filesize: null, note: null },
      ],
    }),
    http_request: () => Promise.reject('Blocked: 127.0.0.1 is on your local network. Turn on "Allow local network" to send requests there.'),
    whisper_status: () => ({
      builtin: true, builtinError: null, whisperCpp: '1.8', gpuBackend: null, gpuDevice: null, cli: null, vadInstalled: false, ffmpeg: true, modelsDir: '/home/mehul/.local/share/mk-toolbox/models', selection: { fast: 'base', accurate: 'small' },
      models: [
        { id: 'base', file: 'ggml-base.bin', label: 'Base', note: 'Fast, good for clear speech', sizeBytes: 147_951_465, installed: true, url: '' },
        { id: 'small', file: 'ggml-small.bin', label: 'Small', note: 'Better with accents and noise', sizeBytes: 487_601_967, installed: false, url: '' },
      ],
    }),
    update_check: () => null,
    'plugin:clipboard-manager|read_text': () => '',
    'plugin:clipboard-manager|write_text': () => null,
    'plugin:clipboard-manager|read_image': () => Promise.reject('no image'),
  };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main', windowLabel: 'main' } },
    transformCallback(cb) {
      callbacks.set(next, cb);
      return next++;
    },
    unregisterCallback: (id) => callbacks.delete(id),
    convertFileSrc: (p) => `asset://localhost/${encodeURIComponent(p)}`,
    async invoke(cmd, args = {}, options = {}) {
      calls.push({ cmd, args: args instanceof Uint8Array ? { bytes: args.length } : args });
      if (cmd === 'plugin:event|listen') {
        const id = next++;
        listeners.set(id, { event: args.event, handler: args.handler });
        return id;
      }
      if (cmd === 'plugin:event|unlisten') return void listeners.delete(args.eventId);
      if (!(cmd in answers)) throw `mock: no answer for ${cmd}`;
      return answers[cmd](args, options.headers ?? {});
    },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: (_e, id) => listeners.delete(id) };
  window.mock = {
    calls,
    answers,
    store,
    emit(event, payload) {
      for (const [id, l] of listeners) if (l.event === event) callbacks.get(l.handler)?.({ event, id, payload });
    },
  };
})();
