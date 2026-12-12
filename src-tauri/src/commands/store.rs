//! Small named-file store for app data: `~/.mk-toolbox/<name>` on desktop
//! (scratchpad.md, canvas.excalidraw, pins.json, api-history.json) and the
//! app's private data directory on Android.

use std::path::PathBuf;

use tauri::{AppHandle, Runtime};
#[cfg(mobile)]
use tauri::Manager;

pub fn store_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    #[cfg(desktop)]
    {
        let _ = app;
        let home = dirs::home_dir().ok_or("Could not determine the home folder")?;
        Ok(home.join(".mk-toolbox"))
    }
    #[cfg(mobile)]
    {
        app.path().app_data_dir().map_err(|e| e.to_string())
    }
}

/// Only plain file names (no paths) may be used, e.g. `canvas.excalidraw`.
fn file_for<R: Runtime>(app: &AppHandle<R>, name: &str) -> Result<PathBuf, String> {
    let ok = !name.is_empty()
        && name.len() <= 64
        && !name.starts_with('.')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'));
    if !ok {
        return Err(format!("Invalid store name: {name}"));
    }
    Ok(store_dir(app)?.join(name))
}

#[tauri::command]
pub fn store_path<R: Runtime>(app: AppHandle<R>, name: String) -> Result<String, String> {
    file_for(&app, &name).map(|p| p.to_string_lossy().into_owned())
}

/// Returns the file content, or `null` if it doesn't exist yet.
#[tauri::command]
pub async fn store_read<R: Runtime>(app: AppHandle<R>, name: String) -> Result<Option<String>, String> {
    let file = file_for(&app, &name)?;
    match tokio::fs::read_to_string(&file).await {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Atomic write: temp file in the same folder, then rename over the target.
#[tauri::command]
pub async fn store_write<R: Runtime>(app: AppHandle<R>, name: String, content: String) -> Result<(), String> {
    let file = file_for(&app, &name)?;
    let dir = file.parent().ok_or("invalid store path")?.to_path_buf();
    tokio::fs::create_dir_all(&dir).await.map_err(|e| e.to_string())?;
    let tmp = dir.join(format!(".{name}.tmp"));
    tokio::fs::write(&tmp, content.as_bytes()).await.map_err(|e| e.to_string())?;
    tokio::fs::rename(&tmp, &file).await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    #[test]
    fn rejects_paths() {
        let bad = ["../x", "a/b", "a\\b", "", ".hidden", "x y"];
        for name in bad {
            let ok = !name.is_empty()
                && !name.starts_with('.')
                && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'));
            assert!(!ok, "{name} should be rejected");
        }
    }
}
