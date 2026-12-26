//! Reel & Video Visualizer (desktop): a per-reel cache folder for yt-dlp
//! downloads (video + caption tracks + info.json), storyboard frames sampled
//! with ffmpeg and embedded-subtitle extraction. Offline transcription lives in
//! `transcribe.rs` (built-in whisper.cpp engine).
//!
//! Android builds use `mobile/reel.rs` instead: there the Visualizer works on
//! local videos picked from the gallery, with no child processes at all.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use tauri::State;

use super::ffmpeg::LOCAL_ONLY;
use super::guard::Grants;
use super::proc::{command, resolve_binary};

/// Every file this module writes lives in the app's private work folder.
fn cache_root() -> PathBuf {
    super::files::work_root()
}

fn safe_id(id: &str) -> Result<&str, String> {
    if super::jobs::valid_id(id) { Ok(id) } else { Err("Invalid id".into()) }
}

fn inside_cache(path: &Path) -> bool {
    match (dunce::canonicalize(cache_root()), dunce::canonicalize(path)) {
        (Ok(root), Ok(p)) => p.starts_with(root.join("reels")),
        _ => false,
    }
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
pub async fn reel_frames(grants: State<'_, Grants>, id: String, path: String, times: Vec<f64>) -> Result<Vec<String>, String> {
    let bin = ffmpeg()?;
    let path = grants.file(&path)?;
    let dir = cache_root().join("frames").join(safe_id(&id)?);
    let _ = tokio::fs::remove_dir_all(&dir).await;
    tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for (i, t) in times.iter().filter(|t| t.is_finite()).take(48).enumerate() {
        let t = t.max(0.0);
        let file = dir.join(format!("f{i:02}.jpg"));
        let res = tokio::time::timeout(
            Duration::from_secs(20),
            command(&bin)
                .args(["-hide_banner", "-loglevel", "error", "-ss", &format!("{t:.2}")])
                .args(LOCAL_ONLY)
                .arg("-i")
                .arg(&path)
                .args(["-frames:v", "1", "-vf", "scale=360:-2", "-q:v", "5", "-y"])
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
pub async fn extract_embedded_subs(grants: State<'_, Grants>, path: String) -> Result<String, String> {
    let bin = ffmpeg()?;
    let path = grants.file(&path)?;
    let out = tokio::time::timeout(
        Duration::from_secs(60),
        command(&bin)
            .args(["-hide_banner", "-loglevel", "error"])
            .args(LOCAL_ONLY)
            .arg("-i")
            .arg(&path)
            .args(["-map", "0:s:0", "-f", "webvtt", "-"])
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
