//! Android/iOS stand-ins for the Reel Visualizer's desktop helpers. On mobile
//! the Visualizer plays local videos from the gallery and samples storyboard
//! frames in the WebView, so no child process (yt-dlp, ffmpeg, whisper) is
//! ever spawned; these return a clear "desktop only" message instead.
const MSG: &str = "This step uses yt-dlp/ffmpeg/Whisper and runs in the desktop app only";

#[tauri::command]
pub async fn reel_cache_dir() -> Result<String, String> {
    Err(MSG.into())
}

#[tauri::command]
pub async fn reel_collect() -> Result<(), String> {
    Err(MSG.into())
}

#[tauri::command]
pub async fn reel_frames() -> Result<Vec<String>, String> {
    Err(MSG.into())
}

#[tauri::command]
pub async fn extract_embedded_subs() -> Result<String, String> {
    Err(MSG.into())
}

#[tauri::command]
pub async fn whisper_status() -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({
        "engine": null, "binary": null, "needsModel": false, "models": [],
        "availableModels": [], "modelsDir": "", "ffmpeg": false
    }))
}

#[tauri::command]
pub async fn whisper_download_model() -> Result<String, String> {
    Err(MSG.into())
}

#[tauri::command]
pub async fn transcribe_media() -> Result<(), String> {
    Err(MSG.into())
}
