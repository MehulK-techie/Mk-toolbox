// One-line installs for a local Whisper engine, per OS. whisper.cpp is the
// fastest on CPU (and needs model weights, downloaded in-app); faster-whisper
// (whisper-ctranslate2) fetches its own weights on first use.
export type WhisperOs = 'macos' | 'windows' | 'linux';

export const installOs = (platform: string | undefined): WhisperOs => (platform === 'macos' ? 'macos' : platform === 'windows' ? 'windows' : 'linux');

export const INSTALL_WHISPER: Record<WhisperOs, string> = {
  macos: 'brew install whisper-cpp',
  windows: 'pip install -U whisper-ctranslate2',
  linux: 'pipx install whisper-ctranslate2',
};
