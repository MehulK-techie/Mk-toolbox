pub mod api;
pub mod atomic;
pub mod diag;
pub mod files;
pub mod guard;
pub mod jobs;
pub mod net;
pub mod store;
pub mod system;

// Desktop: real implementations that drive the yt-dlp / ffmpeg / tesseract
// processes. Mobile: same command names, returning a clear "desktop only" error.
#[cfg_attr(mobile, path = "mobile/ffmpeg.rs")]
pub mod ffmpeg;
#[cfg_attr(mobile, path = "mobile/media.rs")]
pub mod media;
#[cfg_attr(mobile, path = "mobile/ocr.rs")]
pub mod ocr;
#[cfg_attr(mobile, path = "mobile/reel.rs")]
pub mod reel;
// Built-in whisper.cpp engine + GGML model manager (desktop only).
#[cfg_attr(mobile, path = "mobile/transcribe.rs")]
pub mod transcribe;
#[cfg_attr(mobile, path = "mobile/updater.rs")]
pub mod updater;
#[cfg_attr(mobile, path = "mobile/whisper_models.rs")]
pub mod whisper_models;
#[cfg(desktop)]
pub mod proc;
