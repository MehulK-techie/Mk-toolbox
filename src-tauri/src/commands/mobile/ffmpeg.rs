//! Android/iOS stand-ins for the ffmpeg commands (no sidecars on mobile).
const MSG: &str = "Video/audio processing uses the desktop ffmpeg sidecar and is not available on Android";

#[tauri::command]
pub async fn probe_media(path: String) -> Result<(), String> {
    let _ = path;
    Err(MSG.into())
}

#[tauri::command]
pub async fn start_ffmpeg_job(req: serde_json::Value) -> Result<(), String> {
    let _ = req;
    Err(MSG.into())
}
