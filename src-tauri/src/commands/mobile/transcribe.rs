//! Android/iOS stand-ins for offline transcription. whisper.cpp is compiled
//! into desktop builds only (`whisper-rs` is a desktop-only dependency), so the
//! Transcript Maker shows its desktop-only notice on mobile.
const MSG: &str = "Offline transcription runs in the desktop app only";

#[tauri::command]
pub async fn whisper_status() -> Result<serde_json::Value, String> {
    Err(MSG.into())
}

#[tauri::command]
pub async fn transcribe_media() -> Result<(), String> {
    Err(MSG.into())
}
