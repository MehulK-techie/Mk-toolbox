//! Android/iOS stand-ins for the Whisper model manager (desktop only).
const MSG: &str = "Whisper models are managed in the desktop app only";

#[tauri::command]
pub async fn whisper_download_model() -> Result<String, String> {
    Err(MSG.into())
}

#[tauri::command]
pub async fn whisper_delete_model() -> Result<(), String> {
    Err(MSG.into())
}

#[tauri::command]
pub async fn whisper_select_model() -> Result<(), String> {
    Err(MSG.into())
}
