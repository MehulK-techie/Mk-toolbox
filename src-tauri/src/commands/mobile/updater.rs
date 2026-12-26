//! Android updates come from a new APK on GitHub Releases.
const MSG: &str = "Updates install from the new APK on Android";

#[tauri::command]
pub async fn update_check() -> Result<(), String> {
    Err(MSG.into())
}

#[tauri::command]
pub async fn update_install() -> Result<(), String> {
    Err(MSG.into())
}
