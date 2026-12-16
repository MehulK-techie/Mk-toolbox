//! Android/iOS stand-ins for the yt-dlp commands: mobile builds can't run the
//! desktop sidecars, so these fail with a clear message instead of a missing
//! binary error.
use tauri::State;

use crate::commands::jobs::Jobs;

const MSG: &str = "Media downloads use the desktop yt-dlp/ffmpeg sidecars and are not available on Android";

#[tauri::command]
pub async fn inspect_url(url: String) -> Result<(), String> {
    let _ = url;
    Err(MSG.into())
}

#[tauri::command]
pub async fn start_download(req: serde_json::Value) -> Result<(), String> {
    let _ = req;
    Err(MSG.into())
}

#[tauri::command]
pub fn cancel_job(jobs: State<'_, Jobs>, id: String) -> bool {
    jobs.cancel(&id)
}

#[tauri::command]
pub async fn fetch_thumbnail(url: String) -> Result<String, String> {
    let _ = url;
    Err(MSG.into())
}
