//! Built-in Whisper model manager (desktop): GGML weights for the embedded
//! whisper.cpp engine live in `app_data_dir()/models/`. Models are listed,
//! downloaded (atomically, via a `.part` file that is renamed only once the
//! whole file arrived), selected per quality preset and deleted from here.
//!
//! Download progress is streamed as `whisper-model-progress` events.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;
use tokio_util::sync::CancellationToken;

use super::jobs::Jobs;

const HF: &str = "https://huggingface.co";

pub struct ModelSpec {
    pub id: &'static str,
    pub file: &'static str,
    pub label: &'static str,
    /// Exact size published by Hugging Face (used to verify downloads).
    pub bytes: u64,
    /// SHA-256 published by Hugging Face for this exact file.
    pub sha256: &'static str,
    pub note: &'static str,
    repo: &'static str,
}

impl ModelSpec {
    pub fn url(&self) -> String {
        format!("{HF}/{}/resolve/main/{}", self.repo, self.file)
    }
}

/// Every model is multilingual (English, Hindi, auto-detect …).
pub const MODELS: &[ModelSpec] = &[
    ModelSpec {
        id: "base",
        file: "ggml-base.bin",
        label: "Base",
        bytes: 147_951_465,
        sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
        note: "Fast. Good for clear English and Hindi.",
        repo: "ggerganov/whisper.cpp",
    },
    ModelSpec {
        id: "small",
        file: "ggml-small.bin",
        label: "Small",
        bytes: 487_601_967,
        sha256: "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b",
        note: "Accurate. About 3x slower than Base.",
        repo: "ggerganov/whisper.cpp",
    },
    ModelSpec {
        id: "large-v3-turbo-q5_0",
        file: "ggml-large-v3-turbo-q5_0.bin",
        label: "Large v3 Turbo",
        bytes: 574_041_195,
        sha256: "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2",
        note: "Best for Hindi and Hinglish. Slowest on CPU.",
        repo: "ggerganov/whisper.cpp",
    },
];

/// Silero voice-activity model: lets whisper.cpp skip silence and music.
pub const VAD: ModelSpec = ModelSpec {
    id: "vad",
    file: "ggml-silero-v5.1.2.bin",
    label: "Silence filter (VAD)",
    bytes: 885_098,
    sha256: "29940d98d42b91fbd05ce489f3ecf7c72f0a42f027e4875919a28fb4c04ea2cf",
    note: "Skips silence so transcripts don't fill with hallucinated text.",
    repo: "ggml-org/whisper-vad",
};

pub fn spec(id: &str) -> Option<&'static ModelSpec> {
    if id == VAD.id {
        return Some(&VAD);
    }
    MODELS.iter().find(|m| m.id == id)
}

pub fn models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map(|d| d.join("models")).map_err(|e| e.to_string())
}

pub fn model_path(app: &AppHandle, spec: &ModelSpec) -> Result<PathBuf, String> {
    Ok(models_dir(app)?.join(spec.file))
}

/// A model counts as installed only when the whole file is there.
pub fn is_installed(path: &Path, spec: &ModelSpec) -> bool {
    std::fs::metadata(path).map(|m| m.is_file() && m.len() == spec.bytes).unwrap_or(false)
}

/// v2.0 kept whisper.cpp weights in `app_local_data_dir()/whisper-models`;
/// move them over once so nobody downloads the same model twice.
fn migrate_legacy(app: &AppHandle, dir: &Path) {
    let Ok(old) = app.path().app_local_data_dir().map(|d| d.join("whisper-models")) else { return };
    if !old.is_dir() {
        return;
    }
    for m in MODELS {
        let (from, to) = (old.join(m.file), dir.join(m.file));
        if !to.exists() && is_installed(&from, m) {
            let _ = std::fs::create_dir_all(dir);
            if std::fs::rename(&from, &to).is_err() {
                let _ = std::fs::copy(&from, &to).map(|_| std::fs::remove_file(&from));
            }
        }
    }
}

// ------------------------------------------------------------ selection

#[derive(Serialize, Deserialize, Clone)]
pub struct Selection {
    pub fast: String,
    pub accurate: String,
}

impl Default for Selection {
    fn default() -> Self {
        Selection { fast: "base".into(), accurate: "small".into() }
    }
}

pub fn read_selection(app: &AppHandle) -> Selection {
    let Ok(dir) = models_dir(app) else { return Selection::default() };
    std::fs::read(dir.join("selection.json"))
        .ok()
        .and_then(|b| serde_json::from_slice::<Selection>(&b).ok())
        .filter(|s| spec(&s.fast).is_some() && spec(&s.accurate).is_some())
        .unwrap_or_default()
}

/// The model a quality preset ("fast" / "accurate") uses.
pub fn model_for(app: &AppHandle, quality: Option<&str>) -> &'static ModelSpec {
    let sel = read_selection(app);
    let id = if quality == Some("accurate") { sel.accurate } else { sel.fast };
    spec(&id).filter(|s| s.id != VAD.id).unwrap_or(&MODELS[0])
}

#[tauri::command]
pub async fn whisper_select_model(app: AppHandle, preset: String, model: String) -> Result<Selection, String> {
    if spec(&model).filter(|s| s.id != VAD.id).is_none() {
        return Err(format!("Unknown model: {model}"));
    }
    let mut sel = read_selection(&app);
    match preset.as_str() {
        "fast" => sel.fast = model,
        "accurate" => sel.accurate = model,
        _ => return Err(format!("Unknown preset: {preset}")),
    }
    let dir = models_dir(&app)?;
    tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
    let json = serde_json::to_vec_pretty(&sel).map_err(|e| e.to_string())?;
    super::atomic::write(&dir.join("selection.json"), &json, super::atomic::Mode::Replace).map_err(|e| e.to_string())?;
    Ok(sel)
}

// ------------------------------------------------------------ listing

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInfo {
    id: &'static str,
    file: &'static str,
    label: &'static str,
    note: &'static str,
    size_bytes: u64,
    installed: bool,
    url: String,
}

pub fn list(app: &AppHandle) -> Result<(PathBuf, Vec<ModelInfo>, bool), String> {
    let dir = models_dir(app)?;
    migrate_legacy(app, &dir);
    let info = |m: &ModelSpec| ModelInfo {
        id: m.id,
        file: m.file,
        label: m.label,
        note: m.note,
        size_bytes: m.bytes,
        installed: is_installed(&dir.join(m.file), m),
        url: m.url(),
    };
    let models = MODELS.iter().map(info).collect();
    let vad = is_installed(&dir.join(VAD.file), &VAD);
    Ok((dir, models, vad))
}

#[tauri::command]
pub async fn whisper_delete_model(app: AppHandle, model: String) -> Result<(), String> {
    let spec = spec(&model).ok_or_else(|| format!("Unknown model: {model}"))?;
    let path = model_path(&app, spec)?;
    super::transcribe::forget_model(&path);
    match tokio::fs::remove_file(&path).await {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Could not delete {}: {e}", spec.file)),
    }
}

// ------------------------------------------------------------ download

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct ModelProgress {
    pub id: String,
    pub model: String,
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: Option<f64>,
    pub done: bool,
    pub error: Option<String>,
}

/// One download at a time: the manager and an auto-download from a queued
/// transcription must never write the same `.part` file.
fn download_lock() -> &'static tokio::sync::Mutex<()> {
    static LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

/// Make sure `spec` is on disk, downloading it from Hugging Face when missing.
/// `on_progress` gets (downloaded, total) about every 150 ms.
pub async fn ensure_model(app: &AppHandle, spec: &ModelSpec, token: &CancellationToken, mut on_progress: impl FnMut(u64, Option<u64>)) -> Result<PathBuf, String> {
    let dir = models_dir(app)?;
    let dest = dir.join(spec.file);
    if is_installed(&dest, spec) {
        return Ok(dest);
    }
    let _guard = tokio::select! {
        g = download_lock().lock() => g,
        _ = token.cancelled() => return Err("Cancelled".into()),
    };
    // Another job may have finished it while we waited.
    if is_installed(&dest, spec) {
        return Ok(dest);
    }
    tokio::fs::create_dir_all(&dir).await.map_err(|e| format!("Cannot create the models folder: {e}"))?;
    let part = dir.join(format!("{}.part", spec.file));
    let mut result = download(spec, &part, token, &mut on_progress).await;
    // Dropped connections are common on 500 MB files: try again twice, waiting
    // a little longer (with jitter) each time. A wrong checksum is final.
    for attempt in 1..=2u64 {
        match &result {
            Err(e) if e != "Cancelled" && !e.contains("checksum") => {
                super::diag::warn("models", &format!("download of {} failed (try {attempt}): {e}", spec.file));
                let wait = Duration::from_millis(1500 * (1 << attempt) + super::diag::now_ms() % 700);
                tokio::select! {
                    _ = tokio::time::sleep(wait) => {}
                    _ = token.cancelled() => { result = Err("Cancelled".into()); break; }
                }
                result = download(spec, &part, token, &mut on_progress).await;
            }
            _ => break,
        }
    }
    match result {
        Ok(()) => {
            // Atomic: the final name only ever points at a complete file.
            tokio::fs::rename(&part, &dest).await.map_err(|e| format!("Could not save {}: {e}", spec.file))?;
            Ok(dest)
        }
        Err(e) => {
            let _ = tokio::fs::remove_file(&part).await;
            Err(e)
        }
    }
}

async fn download(spec: &ModelSpec, part: &Path, token: &CancellationToken, on_progress: &mut impl FnMut(u64, Option<u64>)) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(60))
        .user_agent(concat!("MK-Toolbox/", env!("CARGO_PKG_VERSION")))
        .https_only(true)
        .build()
        .map_err(|e| e.to_string())?;
    let mut resp = tokio::select! {
        r = client.get(spec.url()).send() => r.map_err(|e| format!("Could not reach Hugging Face to download {}. Check your internet connection. ({e})", spec.file))?,
        _ = token.cancelled() => return Err("Cancelled".into()),
    };
    if !resp.status().is_success() {
        return Err(format!("Downloading {} failed: HTTP {}", spec.file, resp.status()));
    }
    let total = resp.content_length().or(Some(spec.bytes));
    let mut file = tokio::fs::File::create(part).await.map_err(|e| e.to_string())?;
    let mut downloaded = 0u64;
    let mut hash = Sha256::new();
    let mut last = Instant::now();
    on_progress(0, total);
    loop {
        let chunk = tokio::select! {
            _ = token.cancelled() => return Err("Cancelled".to_string()),
            c = resp.chunk() => c.map_err(|e| format!("Download of {} was interrupted: {e}", spec.file))?,
        };
        let Some(chunk) = chunk else { break };
        file.write_all(&chunk).await.map_err(|e| format!("Could not write {}: {e}", spec.file))?;
        hash.update(&chunk);
        downloaded += chunk.len() as u64;
        if downloaded > spec.bytes {
            return Err(format!("{} is larger than expected (checksum would not match)", spec.file));
        }
        if last.elapsed() >= Duration::from_millis(150) {
            last = Instant::now();
            on_progress(downloaded, total);
        }
    }
    file.flush().await.map_err(|e| e.to_string())?;
    file.sync_all().await.map_err(|e| e.to_string())?;
    drop(file);
    on_progress(downloaded, total);
    if downloaded != spec.bytes {
        return Err(format!("{} arrived incomplete ({downloaded} of {} bytes). Try again.", spec.file, spec.bytes));
    }
    let got: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if got != spec.sha256 {
        return Err(format!("{} failed its checksum, so it was deleted. Try again later or on another network.", spec.file));
    }
    Ok(())
}

pub fn progress_event(id: &str, model: &str, downloaded: u64, total: Option<u64>) -> ModelProgress {
    ModelProgress {
        id: id.to_string(),
        model: model.to_string(),
        downloaded,
        total,
        percent: total.filter(|t| *t > 0).map(|t| (downloaded as f64 / t as f64 * 100.0).min(100.0)),
        ..Default::default()
    }
}

/// Download a model from the manager. Cancel with `cancel_job(id)`.
#[tauri::command]
pub async fn whisper_download_model(app: AppHandle, jobs: State<'_, Jobs>, id: String, model: String) -> Result<String, String> {
    let spec = spec(&model).ok_or_else(|| format!("Unknown model: {model}"))?;
    let job = jobs.register(&id)?;
    let emitter = app.clone();
    let (eid, mid) = (id.clone(), model.clone());
    let result = ensure_model(&app, spec, &job.token, move |d, t| {
        let _ = emitter.emit("whisper-model-progress", progress_event(&eid, &mid, d, t));
    })
    .await;
    drop(job);
    // Small and quietly useful: fetch the silence filter alongside the first model.
    if result.is_ok() && spec.id != VAD.id {
        let _ = ensure_model(&app, &VAD, &CancellationToken::new(), |_, _| {}).await;
    }
    let mut end = progress_event(&id, &model, spec.bytes, Some(spec.bytes));
    end.done = true;
    if let Err(e) = &result {
        end.error = Some(e.clone());
        end.percent = None;
    }
    let _ = app.emit("whisper-model-progress", end);
    result.map(|p| p.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog() {
        assert_eq!(MODELS[0].url(), "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin");
        assert_eq!(VAD.url(), "https://huggingface.co/ggml-org/whisper-vad/resolve/main/ggml-silero-v5.1.2.bin");
        assert!(spec("large-v3-turbo-q5_0").is_some() && spec("../etc/passwd").is_none());
    }

    /// Real download of the 0.9 MB VAD model: `MK_WHISPER_NET=1 cargo test --lib vad_download -- --nocapture`.
    #[tokio::test]
    async fn vad_download() {
        if std::env::var("MK_WHISPER_NET").is_err() {
            return;
        }
        let dir = std::env::temp_dir().join("mk-toolbox-test-models");
        let _ = std::fs::create_dir_all(&dir);
        let part = dir.join("vad.part");
        let mut seen = Vec::new();
        let res = download(&VAD, &part, &CancellationToken::new(), &mut |d, t| seen.push((d, t))).await;
        eprintln!("result: {res:?}; progress callbacks: {}", seen.len());
        if res.is_ok() {
            assert_eq!(std::fs::metadata(&part).unwrap().len(), VAD.bytes);
        }
    }
}
