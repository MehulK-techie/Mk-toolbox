//! Reel & Video Visualizer (desktop): a per-reel cache folder for yt-dlp
//! downloads (video + caption tracks + info.json), storyboard frames sampled
//! with ffmpeg, embedded-subtitle extraction, and offline transcription with a
//! locally installed Whisper CLI (whisper.cpp, faster-whisper or openai-whisper),
//! including a one-click download of whisper.cpp model weights.
//!
//! Android builds use `mobile/reel.rs` instead: there the Visualizer works on
//! local videos picked from the gallery, with no child processes at all.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};

use super::jobs::Jobs;
use super::proc::{command, kill_tree, resolve_binary, strip_ansi, tail_lines};

/// Every file this module reads or writes lives under `$TEMP/mk-toolbox`
/// (also the asset-protocol scope the player streams from).
fn cache_root() -> PathBuf {
    std::env::temp_dir().join("mk-toolbox")
}

fn safe_id(id: &str) -> Result<String, String> {
    let ok = !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    ok.then(|| id.to_string()).ok_or_else(|| "Invalid id".to_string())
}

fn inside_cache(path: &Path) -> bool {
    let root = cache_root();
    let root = root.canonicalize().unwrap_or(root);
    path.canonicalize().map(|p| p.starts_with(&root)).unwrap_or(false)
}

fn ffmpeg() -> Result<PathBuf, String> {
    resolve_binary("ffmpeg").ok_or_else(|| "ffmpeg was not found. Install it (macOS: brew install ffmpeg, Windows: winget install Gyan.FFmpeg) and retry.".to_string())
}

// ------------------------------------------------------------ reel cache

/// Folder that one reel's yt-dlp download goes into.
#[tauri::command]
pub async fn reel_cache_dir(id: String) -> Result<String, String> {
    let dir = cache_root().join("reels").join(safe_id(&id)?);
    tokio::fs::create_dir_all(&dir).await.map_err(|e| format!("Cannot create cache folder: {e}"))?;
    Ok(dir.to_string_lossy().into_owned())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubtitleTrack {
    lang: String,
    path: String,
    text: String,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ReelInfo {
    title: Option<String>,
    uploader: Option<String>,
    duration: Option<f64>,
    webpage_url: Option<String>,
    extractor: Option<String>,
    description: Option<String>,
    thumbnail: Option<String>,
    upload_date: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReelAssets {
    video: Option<String>,
    subtitles: Vec<SubtitleTrack>,
    info: Option<ReelInfo>,
}

const VIDEO_EXT: &[&str] = &["mp4", "webm", "mkv", "mov", "m4v"];

fn json_str(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string)
}

/// Collect what yt-dlp wrote into a reel folder: the playable video, every
/// caption track (.vtt/.srt, read as text) and the metadata from info.json.
#[tauri::command]
pub async fn reel_collect(dir: String) -> Result<ReelAssets, String> {
    let dir = PathBuf::from(dir);
    if !inside_cache(&dir) {
        return Err("Not a reel cache folder".into());
    }
    let mut video = None;
    let mut subtitles = Vec::new();
    let mut info = None;
    let mut rd = tokio::fs::read_dir(&dir).await.map_err(|e| e.to_string())?;
    while let Ok(Some(entry)) = rd.next_entry().await {
        let path = entry.path();
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_string();
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_ascii_lowercase();
        if name.ends_with(".part") || name.contains(".temp.") {
            continue;
        }
        if VIDEO_EXT.contains(&ext.as_str()) {
            video = Some(path.to_string_lossy().into_owned());
        } else if ext == "vtt" || ext == "srt" {
            // "<title> [id].en.vtt" → "en"
            let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default();
            let lang = stem.rsplit('.').next().unwrap_or("und").to_string();
            if let Ok(text) = tokio::fs::read_to_string(&path).await {
                subtitles.push(SubtitleTrack { lang, path: path.to_string_lossy().into_owned(), text });
            }
        } else if name.ends_with(".info.json") {
            if let Ok(raw) = tokio::fs::read(&path).await {
                if let Ok(v) = serde_json::from_slice::<Value>(&raw) {
                    info = Some(ReelInfo {
                        title: json_str(&v, "title"),
                        uploader: json_str(&v, "uploader").or_else(|| json_str(&v, "channel")),
                        duration: v.get("duration").and_then(Value::as_f64),
                        webpage_url: json_str(&v, "webpage_url"),
                        extractor: json_str(&v, "extractor_key").or_else(|| json_str(&v, "extractor")),
                        description: json_str(&v, "description").map(|d| d.chars().take(2000).collect()),
                        thumbnail: json_str(&v, "thumbnail"),
                        upload_date: json_str(&v, "upload_date"),
                    });
                }
            }
        }
    }
    // Uploaded captions before auto-generated ones; English first.
    subtitles.sort_by_key(|s| (!s.lang.starts_with("en"), s.lang.contains("orig"), s.lang.clone()));
    Ok(ReelAssets { video, subtitles, info })
}

// ------------------------------------------------------------ storyboard

/// Grab one small JPEG per timestamp (fast input seeking) for the storyboard strip.
#[tauri::command]
pub async fn reel_frames(id: String, path: String, times: Vec<f64>) -> Result<Vec<String>, String> {
    let bin = ffmpeg()?;
    if !Path::new(&path).is_file() {
        return Err("Video file not found".into());
    }
    let dir = cache_root().join("frames").join(safe_id(&id)?);
    let _ = tokio::fs::remove_dir_all(&dir).await;
    tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for (i, t) in times.iter().take(48).enumerate() {
        let t = t.max(0.0);
        let file = dir.join(format!("f{i:02}.jpg"));
        let res = tokio::time::timeout(
            Duration::from_secs(20),
            command(&bin)
                .args(["-hide_banner", "-loglevel", "error", "-ss", &format!("{t:.2}"), "-i", &path, "-frames:v", "1", "-vf", "scale=360:-2", "-q:v", "5", "-y"])
                .arg(&file)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status(),
        )
        .await;
        if matches!(res, Ok(Ok(st)) if st.success()) && file.is_file() {
            out.push(file.to_string_lossy().into_owned());
        }
    }
    if out.is_empty() {
        return Err("ffmpeg could not extract frames from this video".into());
    }
    Ok(out)
}

/// First subtitle stream of a local file (e.g. an .mkv with captions) as WebVTT.
#[tauri::command]
pub async fn extract_embedded_subs(path: String) -> Result<String, String> {
    let bin = ffmpeg()?;
    let out = tokio::time::timeout(
        Duration::from_secs(60),
        command(&bin)
            .args(["-hide_banner", "-loglevel", "error", "-i", &path, "-map", "0:s:0", "-f", "webvtt", "-"])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .output(),
    )
    .await
    .map_err(|_| "ffmpeg timed out".to_string())?
    .map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    if !out.status.success() || !text.contains("-->") {
        return Err("This file has no embedded subtitle track".into());
    }
    Ok(text)
}

// --------------------------------------------------------------- whisper

#[derive(Clone, Copy, PartialEq)]
pub enum Engine {
    WhisperCpp,
    FasterWhisper,
    OpenAi,
}

impl Engine {
    fn label(self) -> &'static str {
        match self {
            Engine::WhisperCpp => "whisper.cpp",
            Engine::FasterWhisper => "faster-whisper",
            Engine::OpenAi => "openai-whisper",
        }
    }
}

/// The first local Whisper CLI found, best engine first.
pub fn whisper_binary() -> Option<(Engine, PathBuf)> {
    const CANDIDATES: &[(&str, Engine)] = &[
        ("whisper-cli", Engine::WhisperCpp),
        ("whisper-cpp", Engine::WhisperCpp),
        ("whisper.cpp", Engine::WhisperCpp),
        ("whisper-ctranslate2", Engine::FasterWhisper),
        ("whisper", Engine::OpenAi),
    ];
    CANDIDATES.iter().find_map(|(name, engine)| resolve_binary(name).map(|p| (*engine, p)))
}

/// whisper.cpp model weights offered by the setup helper (name → approx. MB).
const MODELS: &[(&str, u32)] = &[("tiny.en", 75), ("tiny", 75), ("base.en", 142), ("base", 142), ("small.en", 466), ("small", 466)];

fn models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_local_data_dir().map(|d| d.join("whisper-models")).map_err(|e| e.to_string())
}

fn installed_models(dir: &Path) -> Vec<String> {
    MODELS
        .iter()
        .filter(|(m, _)| dir.join(format!("ggml-{m}.bin")).is_file())
        .map(|(m, _)| m.to_string())
        .collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperStatus {
    engine: Option<&'static str>,
    binary: Option<String>,
    /// whisper.cpp needs downloaded weights; the Python CLIs fetch their own.
    needs_model: bool,
    models: Vec<String>,
    available_models: Vec<(String, u32)>,
    models_dir: String,
    ffmpeg: bool,
}

#[tauri::command]
pub async fn whisper_status(app: AppHandle) -> Result<WhisperStatus, String> {
    let dir = models_dir(&app)?;
    let found = whisper_binary();
    let models = installed_models(&dir);
    Ok(WhisperStatus {
        engine: found.as_ref().map(|(e, _)| e.label()),
        needs_model: matches!(found, Some((Engine::WhisperCpp, _))) && models.is_empty(),
        binary: found.map(|(_, p)| p.to_string_lossy().into_owned()),
        models,
        available_models: MODELS.iter().map(|(m, s)| (m.to_string(), *s)).collect(),
        models_dir: dir.to_string_lossy().into_owned(),
        ffmpeg: resolve_binary("ffmpeg").is_some(),
    })
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
struct ModelProgress {
    id: String,
    downloaded: u64,
    total: Option<u64>,
    done: bool,
    error: Option<String>,
}

/// One-click setup: download whisper.cpp weights from the official
/// ggerganov/whisper.cpp Hugging Face repo. Progress: `whisper-model-progress`.
#[tauri::command]
pub async fn whisper_download_model(app: AppHandle, jobs: State<'_, Jobs>, id: String, model: String) -> Result<String, String> {
    if !MODELS.iter().any(|(m, _)| *m == model) {
        return Err(format!("Unknown model: {model}"));
    }
    let dir = models_dir(&app)?;
    tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
    let dest = dir.join(format!("ggml-{model}.bin"));
    let part = dir.join(format!("ggml-{model}.bin.part"));
    let token = jobs.register(&id)?;
    let result = async {
        let url = format!("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-{model}.bin");
        let client = reqwest::Client::builder().connect_timeout(Duration::from_secs(20)).build().map_err(|e| e.to_string())?;
        let mut resp = client.get(&url).send().await.map_err(|e| format!("Download failed: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("Download failed: HTTP {}", resp.status()));
        }
        let total = resp.content_length();
        let mut file = tokio::fs::File::create(&part).await.map_err(|e| e.to_string())?;
        let mut state = ModelProgress { id: id.clone(), total, ..Default::default() };
        let mut last = std::time::Instant::now();
        loop {
            let chunk = tokio::select! {
                _ = token.cancelled() => return Err("Cancelled".to_string()),
                c = resp.chunk() => c.map_err(|e| format!("Download interrupted: {e}"))?,
            };
            let Some(chunk) = chunk else { break };
            tokio::io::AsyncWriteExt::write_all(&mut file, &chunk).await.map_err(|e| e.to_string())?;
            state.downloaded += chunk.len() as u64;
            if last.elapsed() >= Duration::from_millis(150) {
                last = std::time::Instant::now();
                let _ = app.emit("whisper-model-progress", state.clone());
            }
        }
        tokio::io::AsyncWriteExt::flush(&mut file).await.map_err(|e| e.to_string())?;
        drop(file);
        tokio::fs::rename(&part, &dest).await.map_err(|e| e.to_string())?;
        Ok(state)
    }
    .await;
    jobs.finish(&id);
    match result {
        Ok(mut state) => {
            state.done = true;
            let _ = app.emit("whisper-model-progress", state);
            Ok(dest.to_string_lossy().into_owned())
        }
        Err(e) => {
            let _ = tokio::fs::remove_file(&part).await;
            let _ = app.emit("whisper-model-progress", ModelProgress { id, error: Some(e.clone()), done: true, ..Default::default() });
            Err(e)
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeRequest {
    id: String,
    path: String,
    /// whisper.cpp weights ("base.en"…); default: the best installed one.
    model: Option<String>,
    /// ISO code ("en", "hi") or None for auto-detect.
    language: Option<String>,
    /// "fast" (base) or "accurate" (small). Overrides `model` when set.
    quality: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Transcript {
    engine: &'static str,
    srt: String,
}

async fn run_cancellable(mut cmd: tokio::process::Command, token: &tokio_util::sync::CancellationToken) -> Result<(), String> {
    let mut child = cmd.stdout(Stdio::null()).stderr(Stdio::piped()).spawn().map_err(|e| format!("Failed to start: {e}"))?;
    let mut stderr = child.stderr.take();
    let collect = async move {
        let mut buf = Vec::new();
        if let Some(s) = stderr.as_mut() {
            let _ = tokio::io::AsyncReadExt::read_to_end(s, &mut buf).await;
        }
        buf
    };
    tokio::pin!(collect);
    let mut err_bytes = None;
    let status = loop {
        tokio::select! {
            _ = token.cancelled() => {
                kill_tree(&mut child).await;
                return Err("Cancelled".into());
            }
            b = &mut collect, if err_bytes.is_none() => err_bytes = Some(b),
            st = child.wait(), if err_bytes.is_some() => break st.map_err(|e| e.to_string())?,
        }
    };
    if status.success() {
        return Ok(());
    }
    let text = strip_ansi(&String::from_utf8_lossy(&err_bytes.unwrap_or_default()));
    let lines: Vec<String> = text.lines().filter(|l| !l.trim().is_empty()).map(str::to_string).collect();
    Err(if lines.is_empty() { "Transcription failed".into() } else { tail_lines(&lines, 3) })
}

fn first_srt(dir: &Path) -> Option<PathBuf> {
    std::fs::read_dir(dir).ok()?.flatten().map(|e| e.path()).find(|p| p.extension().and_then(|e| e.to_str()) == Some("srt"))
}

/// Offline speech-to-text with the local Whisper CLI. Returns SRT text.
#[tauri::command]
pub async fn transcribe_media(app: AppHandle, jobs: State<'_, Jobs>, req: TranscribeRequest) -> Result<Transcript, String> {
    let (engine, bin) = whisper_binary().ok_or("No local Whisper found. Install whisper.cpp or faster-whisper, then press Refresh.")?;
    if !Path::new(&req.path).is_file() {
        return Err("Media file not found".into());
    }
    let lang = req.language.as_deref().filter(|l| l.len() <= 5 && l.chars().all(|c| c.is_ascii_alphabetic()));
    let work = cache_root().join("whisper").join(safe_id(&req.id)?);
    let _ = tokio::fs::remove_dir_all(&work).await;
    tokio::fs::create_dir_all(&work).await.map_err(|e| e.to_string())?;
    let token = jobs.register(&req.id)?;

    let result = async {
        match engine {
            Engine::WhisperCpp => {
                let dir = models_dir(&app)?;
                let installed = installed_models(&dir);
                let english = matches!(lang, Some("en"));
                let preference: &[&str] = match req.quality.as_deref() {
                    Some("accurate") if english => &["small.en", "small", "base.en", "base", "tiny.en", "tiny"],
                    Some("accurate") => &["small", "base", "tiny", "small.en", "base.en", "tiny.en"],
                    Some("fast") if english => &["base.en", "base", "tiny.en", "tiny", "small.en", "small"],
                    Some("fast") => &["base", "tiny", "base.en", "tiny.en", "small", "small.en"],
                    _ => &["base.en", "base", "small.en", "small", "tiny.en", "tiny"],
                };
                let model = req
                    .model
                    .clone()
                    .filter(|m| installed.contains(m))
                    .or_else(|| preference.iter().map(|m| m.to_string()).find(|m| installed.contains(m)))
                    .ok_or("Download a Whisper model first (Setup → Download model)")?;
                // whisper.cpp wants 16 kHz mono WAV.
                let wav = work.join("audio.wav");
                let mut conv = command(ffmpeg()?);
                conv.args(["-hide_banner", "-loglevel", "error", "-i", &req.path, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", "-y"]).arg(&wav);
                run_cancellable(conv, &token).await?;
                let threads = std::thread::available_parallelism().map(|n| n.get().min(8)).unwrap_or(4).to_string();
                let mut cmd = command(&bin);
                cmd.arg("-m")
                    .arg(dir.join(format!("ggml-{model}.bin")))
                    .arg("-f")
                    .arg(&wav)
                    .args(["-osrt", "-t", &threads, "-l", lang.unwrap_or("auto"), "-of"])
                    .arg(work.join("transcript"));
                run_cancellable(cmd, &token).await?;
            }
            Engine::FasterWhisper | Engine::OpenAi => {
                let mut cmd = command(&bin);
                let size = if req.quality.as_deref() == Some("accurate") { "small" } else { "base" };
                cmd.arg(&req.path).args(["--model", size, "--output_format", "srt", "--output_dir"]).arg(&work);
                if engine == Engine::OpenAi {
                    cmd.args(["--fp16", "False"]);
                } else {
                    // faster-whisper: skip silence; int8 on CPU, float16 when an NVIDIA GPU is present.
                    let gpu = resolve_binary("nvidia-smi").is_some();
                    cmd.args(["--vad_filter", "True", "--compute_type", if gpu { "float16" } else { "int8" }, "--device", if gpu { "cuda" } else { "cpu" }]);
                }
                if let Some(l) = lang {
                    cmd.args(["--language", l]);
                }
                run_cancellable(cmd, &token).await?;
            }
        }
        let srt_path = first_srt(&work).ok_or("Whisper finished without writing a transcript")?;
        tokio::fs::read_to_string(&srt_path).await.map_err(|e| e.to_string())
    }
    .await;
    jobs.finish(&req.id);
    let _ = tokio::fs::remove_file(work.join("audio.wav")).await;
    Ok(Transcript { engine: engine.label(), srt: result? })
}
