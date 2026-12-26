//! App data: `~/.mk-toolbox/<name>` on desktop, the app's private data folder
//! on Android. Writes are atomic, damaged files are set aside instead of
//! overwritten, and a timestamped backup is taken before any migration.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
#[cfg(mobile)]
use tauri::Manager;
use tauri::{AppHandle, Runtime};

use super::atomic::{self, Mode};
use super::diag;

/// Version of the on-disk layout. 3 = first version with this file.
pub const SCHEMA: u32 = 3;
const SCHEMA_FILE: &str = "schema.json";
const BACKUPS: &str = "backups";
const KEEP_BACKUPS: usize = 5;
const MAX_FILE: usize = 64 * 1024 * 1024;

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

/// Only plain file names (no paths), and not the files Rust manages itself.
fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 64 && !name.starts_with('.') && name != SCHEMA_FILE && name != BACKUPS && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_')) && super::guard::safe_file_name(name) == name
}

fn file_in(dir: &Path, name: &str) -> Result<PathBuf, String> {
    if valid_name(name) { Ok(dir.join(name)) } else { Err(format!("Invalid store name: {name}")) }
}

fn read_in(dir: &Path, name: &str) -> Result<Option<String>, String> {
    match std::fs::read(file_in(dir, name)?) {
        // Lossy: a damaged byte must not make the whole file unreadable.
        Ok(b) => Ok(Some(String::from_utf8_lossy(&b).into_owned())),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("Could not read {name}: {e}")),
    }
}

/// Copy the file to `name.damaged-<time>` so the next save can't destroy it.
fn set_aside_in(dir: &Path, name: &str) -> Result<String, String> {
    let from = file_in(dir, name)?;
    let to = super::guard::unique_path(&dir.join(format!("{name}.damaged-{}", diag::stamp(diag::now_ms()))));
    std::fs::rename(&from, &to).map_err(|e| format!("Could not set aside {name}: {e}"))?;
    Ok(to.to_string_lossy().into_owned())
}

// ------------------------------------------------------------ schema + backup

#[derive(Serialize, Deserialize)]
struct Schema {
    version: u32,
}

fn schema_of(dir: &Path) -> u32 {
    std::fs::read(dir.join(SCHEMA_FILE)).ok().and_then(|b| serde_json::from_slice::<Schema>(&b).ok()).map(|s| s.version).unwrap_or(0)
}

fn backup_in(dir: &Path, settings: Option<&str>) -> Result<Option<PathBuf>, String> {
    let files: Vec<PathBuf> = match std::fs::read_dir(dir) {
        Ok(rd) => rd.flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_file()) && !e.file_name().to_string_lossy().starts_with('.')).map(|e| e.path()).collect(),
        Err(_) => vec![],
    };
    let settings = settings.filter(|s| !s.is_empty() && *s != "{}");
    if files.is_empty() && settings.is_none() {
        return Ok(None);
    }
    let dest = super::guard::unique_path(&dir.join(BACKUPS).join(diag::stamp(diag::now_ms())));
    std::fs::create_dir_all(&dest).map_err(|e| format!("Could not create the backup folder: {e}"))?;
    for f in &files {
        let to = dest.join(f.file_name().unwrap_or_default());
        if f.file_name().is_some_and(|n| n == API_HISTORY) {
            // A backup must not keep credentials alive either.
            if let Some(clean) = std::fs::read(f).ok().and_then(|raw| scrub_api_history(&raw)) {
                atomic::write(&to, &clean, Mode::Replace).map_err(|e| format!("Could not back up {}: {e}", f.display()))?;
                continue;
            }
        }
        std::fs::copy(f, &to).map_err(|e| format!("Could not back up {}: {e}", f.display()))?;
        // Trust nothing: the copy must have the same size before we go on.
        if std::fs::metadata(f).map(|m| m.len()).ok() != std::fs::metadata(&to).map(|m| m.len()).ok() {
            return Err(format!("The backup of {} is incomplete", f.display()));
        }
    }
    if let Some(s) = settings {
        atomic::write(&dest.join("ui-settings.json"), s.as_bytes(), Mode::Replace).map_err(|e| format!("Could not back up the settings: {e}"))?;
    }
    prune(&dir.join(BACKUPS));
    Ok(Some(dest))
}

const API_HISTORY: &str = "api-history.json";

/// Older versions saved API Tester tokens and passwords in plain text. Returns
/// the history without them, or `None` if there is nothing to remove.
fn scrub_api_history(raw: &[u8]) -> Option<Vec<u8>> {
    use serde_json::Value;
    fn sensitive(name: &str) -> bool {
        let n = name.trim().to_ascii_lowercase();
        ["key", "sig", "code"].contains(&n.as_str()) || ["auth", "cookie", "token", "secret", "passw", "passphrase", "pwd", "api-key", "api_key", "apikey", "access-key", "access_key", "accesskey", "private-key", "private_key", "privatekey", "session", "credential", "signature"].iter().any(|k| n.contains(k))
    }
    fn blank(v: &mut Value) {
        match v {
            Value::Object(m) => m.iter_mut().for_each(|(k, x)| if sensitive(k) { *x = Value::String(String::new()) } else { blank(x) }),
            Value::Array(a) => a.iter_mut().for_each(blank),
            _ => {}
        }
    }
    fn query(q: &str) -> String {
        q.split('&').map(|kv| match kv.split_once('=') {
            Some((k, _)) if sensitive(k) => format!("{k}="),
            _ => kv.to_string(),
        }).collect::<Vec<_>>().join("&")
    }
    let before: Value = serde_json::from_slice(raw).ok()?;
    let mut doc = before.clone();
    for req in doc.as_array_mut()?.iter_mut().filter_map(|item| item.get_mut("req")?.as_object_mut()) {
        for k in ["token", "pass"] {
            if req.contains_key(k) {
                req.insert(k.into(), Value::String(String::new()));
            }
        }
        for list in ["headers", "params"] {
            for row in req.get_mut(list).and_then(Value::as_array_mut).into_iter().flatten() {
                if row["key"].as_str().is_some_and(sensitive) {
                    row["value"] = Value::String(String::new());
                }
            }
        }
        if let Some(url) = req.get("url").and_then(Value::as_str) {
            let (base, q) = url.split('#').next().unwrap_or("").split_once('?').map_or((url, None), |(b, q)| (b, Some(q)));
            let mut clean = base.to_string();
            if let Ok(mut u) = reqwest::Url::parse(base) {
                if !u.username().is_empty() || u.password().is_some() {
                    let _ = u.set_username("");
                    let _ = u.set_password(None);
                    clean = u.to_string();
                }
            }
            if let Some(q) = q {
                clean = format!("{clean}?{}", query(q));
            }
            req.insert("url".into(), Value::String(clean));
        }
        if let Some(body) = req.get("body").and_then(Value::as_str) {
            let clean = match serde_json::from_str::<Value>(body) {
                Ok(mut v) => {
                    let was = v.clone();
                    blank(&mut v);
                    if v == was { body.to_string() } else { serde_json::to_string_pretty(&v).unwrap_or_default() }
                }
                Err(_) if req.get("bodyKind").and_then(Value::as_str) == Some("form") => query(body),
                Err(_) => diag::redact(body),
            };
            req.insert("body".into(), Value::String(clean));
        }
    }
    if doc == before { None } else { serde_json::to_vec_pretty(&doc).ok() }
}

/// Keep the newest few backups (names sort by time).
fn prune(dir: &Path) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut all: Vec<PathBuf> = rd.flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())).map(|e| e.path()).collect();
    all.sort();
    let extra = all.len().saturating_sub(KEEP_BACKUPS);
    for old in &all[..extra] {
        let _ = std::fs::remove_dir_all(old);
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Migration {
    from: u32,
    to: u32,
    backup: Option<String>,
}

fn migrate_in(dir: &Path, settings: Option<&str>) -> Result<Migration, String> {
    let from = schema_of(dir);
    if from >= SCHEMA {
        // Written by this version, or a newer one we must not rewrite.
        return Ok(Migration { from, to: from, backup: None });
    }
    // No backup, no migration: an error here leaves everything as it was.
    let backup = backup_in(dir, settings)?;
    let history = dir.join(API_HISTORY);
    if let Some(clean) = std::fs::read(&history).ok().and_then(|raw| scrub_api_history(&raw)) {
        atomic::write(&history, &clean, Mode::Replace).map_err(|e| format!("Could not remove saved credentials: {e}"))?;
        diag::info("store", "removed credentials saved by an older version from the API history");
    }
    let json = serde_json::to_vec(&Schema { version: SCHEMA }).map_err(|e| e.to_string())?;
    atomic::write(&dir.join(SCHEMA_FILE), &json, Mode::Replace).map_err(|e| e.to_string())?;
    diag::info("store", &format!("data layout {from} -> {SCHEMA}, backup: {}", backup.is_some()));
    Ok(Migration { from, to: SCHEMA, backup: backup.map(|p| p.to_string_lossy().into_owned()) })
}

/// Called by the UI before it touches old data. `settings` is a snapshot of
/// the webview's own preferences, stored next to the file backup.
#[tauri::command]
pub async fn store_migrate<R: Runtime>(app: AppHandle<R>, settings: Option<String>) -> Result<Migration, String> {
    let dir = store_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || migrate_in(&dir, settings.as_deref())).await.map_err(|e| e.to_string())?
}

/// "Back up now" in Settings.
#[tauri::command]
pub async fn store_backup<R: Runtime>(app: AppHandle<R>, settings: Option<String>) -> Result<Option<String>, String> {
    let dir = store_dir(&app)?;
    let made = tauri::async_runtime::spawn_blocking(move || backup_in(&dir, settings.as_deref())).await.map_err(|e| e.to_string())??;
    Ok(made.map(|p| p.to_string_lossy().into_owned()))
}

// ------------------------------------------------------------ commands

#[tauri::command]
pub fn store_path<R: Runtime>(app: AppHandle<R>, name: String) -> Result<String, String> {
    Ok(file_in(&store_dir(&app)?, &name)?.to_string_lossy().into_owned())
}

/// Returns the file content, or `null` if it doesn't exist yet.
#[tauri::command]
pub async fn store_read<R: Runtime>(app: AppHandle<R>, name: String) -> Result<Option<String>, String> {
    let dir = store_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || read_in(&dir, &name)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn store_write<R: Runtime>(app: AppHandle<R>, name: String, content: String) -> Result<(), String> {
    let file = file_in(&store_dir(&app)?, &name)?;
    if content.len() > MAX_FILE {
        return Err("Too large to save".into());
    }
    tauri::async_runtime::spawn_blocking(move || atomic::write(&file, content.as_bytes(), Mode::Replace)).await.map_err(|e| e.to_string())?.map(|_| ()).map_err(|e| format!("Could not save {name}: {e}"))
}

#[tauri::command]
pub async fn store_set_aside<R: Runtime>(app: AppHandle<R>, name: String) -> Result<String, String> {
    let dir = store_dir(&app)?;
    let kept = set_aside_in(&dir, &name)?;
    diag::warn("store", &format!("{name} was damaged and has been set aside"));
    Ok(kept)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_paths() {
        for name in ["../x", "a/b", "a\\b", "", ".hidden", "x y", "schema.json", "backups", "con", "NUL.json", "a\0"] {
            assert!(!valid_name(name), "{name:?} should be rejected");
        }
        assert!(valid_name("canvas.excalidraw") && valid_name("api-history.json"));
    }

    #[test]
    fn migration_backs_up_first_and_runs_once() {
        let t = tempfile::tempdir().unwrap();
        let d = t.path();
        std::fs::write(d.join("canvas.excalidraw"), "my drawing").unwrap();
        std::fs::write(d.join("pins.json"), "[1,2]").unwrap();
        let m = migrate_in(d, Some("{\"mk.theme\":\"dark\"}")).unwrap();
        assert_eq!((m.from, m.to), (0, SCHEMA));
        let b = PathBuf::from(m.backup.unwrap());
        assert_eq!(std::fs::read_to_string(b.join("canvas.excalidraw")).unwrap(), "my drawing");
        assert_eq!(std::fs::read_to_string(b.join("pins.json")).unwrap(), "[1,2]");
        assert!(b.join("ui-settings.json").exists());
        assert_eq!(std::fs::read_to_string(d.join("canvas.excalidraw")).unwrap(), "my drawing", "originals untouched");
        assert!(migrate_in(d, None).unwrap().backup.is_none(), "second start does nothing");
    }

    #[test]
    fn migration_removes_saved_credentials_everywhere() {
        let t = tempfile::tempdir().unwrap();
        let file = t.path().join(API_HISTORY);
        std::fs::write(&file, r#"[{"id":"1","req":{"method":"POST","url":"https://me:S3CRET@api.test/v1?page=2&api_key=S3CRET","token":"S3CRET","user":"me","pass":"S3CRET",
            "headers":[{"key":"X-Auth-Token","value":"S3CRET"},{"key":"Accept","value":"text/html"}],"params":[{"key":"api_key","value":"S3CRET"}],
            "bodyKind":"json","body":"{\"name\":\"kept\",\"nested\":{\"password\":\"S3CRET\"}}"}},{"id":"2","req":{"url":"https://api.test/","bodyKind":"form","body":"a=1&client_secret=S3CRET"}}]"#).unwrap();
        let backup = migrate_in(t.path(), None).unwrap().backup.unwrap();
        for f in [file, Path::new(&backup).join(API_HISTORY)] {
            let s = std::fs::read_to_string(&f).unwrap();
            assert!(!s.contains("S3CRET"), "{s}");
            assert!(s.contains("kept") && s.contains("text/html") && s.contains("page=2") && s.contains("a=1"), "{s}");
        }
    }

    #[test]
    fn newer_layouts_are_left_alone_and_damaged_schema_is_survivable() {
        let t = tempfile::tempdir().unwrap();
        std::fs::write(t.path().join(SCHEMA_FILE), "{\"version\":99}").unwrap();
        assert_eq!(migrate_in(t.path(), None).unwrap().to, 99);
        std::fs::write(t.path().join(SCHEMA_FILE), "garbage").unwrap();
        assert_eq!(migrate_in(t.path(), None).unwrap().to, SCHEMA);
    }

    #[test]
    fn damaged_files_are_kept() {
        let t = tempfile::tempdir().unwrap();
        std::fs::write(t.path().join("api-history.json"), b"{ half \xff").unwrap();
        assert!(read_in(t.path(), "api-history.json").unwrap().unwrap().starts_with("{ half"));
        let kept = set_aside_in(t.path(), "api-history.json").unwrap();
        assert_eq!(std::fs::read(kept).unwrap(), b"{ half \xff");
        assert_eq!(read_in(t.path(), "api-history.json").unwrap(), None);
    }

    #[test]
    fn old_backups_are_pruned() {
        let t = tempfile::tempdir().unwrap();
        for i in 0..8 {
            std::fs::create_dir_all(t.path().join(format!("2026010{i}-000000"))).unwrap();
        }
        prune(t.path());
        assert_eq!(std::fs::read_dir(t.path()).unwrap().count(), KEEP_BACKUPS);
        assert!(t.path().join("20260107-000000").exists());
    }
}
