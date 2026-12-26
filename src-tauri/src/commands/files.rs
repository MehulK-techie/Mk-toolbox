//! Everything the webview may do with files. Paths are chosen in native
//! dialogs opened from here, never by the page, and each command re-checks
//! them against `guard::Grants`.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use serde::Deserialize;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, FilePath};
use tauri_plugin_opener::OpenerExt;

use super::atomic::{self, Mode};
use super::guard::{self, Grants};
#[cfg(mobile)]
use super::store;

// ------------------------------------------------------------ work folder

static WORK: OnceLock<PathBuf> = OnceLock::new();

/// Private scratch folder (inside the app's own cache, not the shared temp
/// folder, where another account could plant or read files).
pub fn work_root() -> PathBuf {
    WORK.get().cloned().unwrap_or_else(|| std::env::temp_dir().join(format!("mk-toolbox-{}", std::process::id())))
}

/// Called once at startup, while this is the only instance: scratch files from
/// a previous run (or a crash) are removed.
pub fn init_work(app: &AppHandle) -> Result<(), String> {
    let root = app.path().app_cache_dir().map_err(|e| e.to_string())?.join("work");
    clear_work_at(&root);
    std::fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&root, std::fs::Permissions::from_mode(0o700));
    }
    let root = dunce::canonicalize(&root).unwrap_or(root);
    let _ = WORK.set(root.clone());
    app.state::<Grants>().own_dir(&root);
    // Media players stream from the scratch folder and from granted files only.
    let _ = app.asset_protocol_scope().allow_directory(&root, true);
    Ok(())
}

fn clear_work_at(root: &Path) {
    // A symlink planted here must not be followed.
    if std::fs::symlink_metadata(root).is_ok_and(|m| m.is_dir()) {
        let _ = std::fs::remove_dir_all(root);
    }
}

pub fn clear_work() {
    if let Some(r) = WORK.get() {
        clear_work_at(r);
    }
}

/// Unfinished downloads of a previous run that crashed.
pub const JOB_DIR_PREFIX: &str = ".mk-job-";
pub fn sweep_job_dirs(dirs: &[PathBuf]) {
    for d in dirs {
        let Ok(rd) = std::fs::read_dir(d) else { continue };
        for e in rd.flatten() {
            let name = e.file_name();
            let name = name.to_string_lossy();
            let Ok(t) = e.file_type() else { continue };
            if t.is_dir() && name.starts_with(JOB_DIR_PREFIX) {
                let _ = std::fs::remove_dir_all(e.path());
            } else if t.is_file() && name.starts_with(atomic::TMP_PREFIX) {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
}

// ------------------------------------------------------------ helpers

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Filter {
    name: String,
    extensions: Vec<String>,
}

fn filters(list: Vec<Filter>) -> Vec<(String, Vec<String>)> {
    list.into_iter()
        .take(8)
        .map(|f| (f.name.chars().take(60).collect(), f.extensions.into_iter().filter(|e| !e.is_empty() && e.len() <= 10 && e.chars().all(|c| c.is_ascii_alphanumeric())).collect()))
        .collect()
}

/// Request bytes: a raw body, or a JSON number array where the platform's IPC
/// can't carry one (Android).
fn body_bytes(req: &Request<'_>) -> Result<Vec<u8>, String> {
    match req.body() {
        InvokeBody::Raw(b) => Ok(b.clone()),
        InvokeBody::Json(serde_json::Value::Array(a)) => a.iter().map(|v| v.as_u64().and_then(|n| u8::try_from(n).ok()).ok_or_else(|| "Invalid data".to_string())).collect(),
        _ => Err("Expected raw bytes".into()),
    }
}

/// Header values are percent-encoded UTF-8 (file names can be in any script).
fn header(req: &Request<'_>, name: &str) -> Option<String> {
    let raw = req.headers().get(name)?.to_str().ok()?;
    let mut out = Vec::with_capacity(raw.len());
    let b = raw.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() + 1 {
            let hex = raw.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn save_error(e: std::io::Error) -> String {
    match e.kind() {
        std::io::ErrorKind::PermissionDenied => "Could not save: you don't have permission to write there. Choose another folder.".into(),
        std::io::ErrorKind::StorageFull => "Could not save: the disk is full. Free some space and try again.".into(),
        std::io::ErrorKind::ReadOnlyFilesystem => "Could not save: that location is read-only. Choose another folder.".into(),
        _ => format!("Could not save: {e}"),
    }
}

/// Run a native dialog without blocking the async runtime.
async fn dialog<T: Send + 'static>(open: impl FnOnce(Box<dyn FnOnce(T) + Send>)) -> Result<T, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    open(Box::new(move |r| {
        let _ = tx.send(r);
    }));
    rx.await.map_err(|_| "The file dialog closed unexpectedly".to_string())
}

fn picked(app: &AppHandle, grants: &Grants, fp: FilePath) -> Result<String, String> {
    match fp {
        FilePath::Path(p) => {
            let c = grants.allow_file(&p)?;
            let _ = app.asset_protocol_scope().allow_file(&c);
            Ok(c.to_string_lossy().into_owned())
        }
        FilePath::Url(u) => match u.to_file_path() {
            Ok(p) => {
                let c = grants.allow_file(&p)?;
                let _ = app.asset_protocol_scope().allow_file(&c);
                Ok(c.to_string_lossy().into_owned())
            }
            Err(()) => Ok(u.to_string()), // Android content:// (informational; no command accepts it back)
        },
    }
}

/// Make previously granted media playable again after a restart.
pub fn allow_playback(app: &AppHandle, path: &Path) {
    let _ = app.asset_protocol_scope().allow_file(path);
}

// ------------------------------------------------------------ picking

#[tauri::command]
pub async fn pick_files(app: AppHandle, grants: State<'_, Grants>, multiple: bool, title: Option<String>, accept: Vec<Filter>) -> Result<Vec<String>, String> {
    let mut b = app.dialog().file();
    if let Some(t) = title {
        b = b.set_title(t.chars().take(80).collect::<String>());
    }
    for (name, ext) in filters(accept) {
        b = b.add_filter(name, &ext.iter().map(String::as_str).collect::<Vec<_>>());
    }
    let list: Option<Vec<FilePath>> = if multiple { dialog(|cb| b.pick_files(cb)).await? } else { dialog::<Option<FilePath>>(|cb| b.pick_file(cb)).await?.map(|f| vec![f]) };
    list.unwrap_or_default().into_iter().map(|f| picked(&app, &grants, f)).collect()
}

/// Choose a folder. Access covers that folder; symlinks out of it are refused.
#[cfg(desktop)]
#[tauri::command]
pub async fn pick_folder(app: AppHandle, grants: State<'_, Grants>, title: Option<String>) -> Result<Option<String>, String> {
    let mut b = app.dialog().file().set_can_create_directories(true);
    if let Some(t) = title {
        b = b.set_title(t.chars().take(80).collect::<String>());
    }
    if let Ok(d) = output_dir(&app) {
        b = b.set_directory(d);
    }
    let Some(f) = dialog::<Option<FilePath>>(|cb| b.pick_folder(cb)).await? else { return Ok(None) };
    let p = f.into_path().map_err(|e| e.to_string())?;
    if p.parent().is_none() {
        return Err("Choose a folder inside the drive, not the whole drive.".into());
    }
    Ok(Some(grants.allow_dir(&p)?.to_string_lossy().into_owned()))
}

/// Android has no folder picker: files go to the app's own output folder.
#[cfg(mobile)]
#[tauri::command]
pub async fn pick_folder(app: AppHandle, title: Option<String>) -> Result<Option<String>, String> {
    let _ = title;
    output_dir(&app).map(|d| Some(d.to_string_lossy().into_owned()))
}

/// Ask where a job (ffmpeg) should write. The dialog confirms overwriting.
#[cfg(desktop)]
#[tauri::command]
pub async fn pick_save_path(app: AppHandle, grants: State<'_, Grants>, name: String, beside: Option<String>, accept: Vec<Filter>) -> Result<Option<String>, String> {
    // Start next to the source file, except for scratch copies of dropped files.
    let dir = beside.and_then(|p| grants.file(&p).ok()).filter(|p| !p.starts_with(work_root())).and_then(|p| p.parent().map(Path::to_path_buf)).or_else(|| output_dir(&app).ok());
    let list = filters(accept);
    let mut b = app.dialog().file().set_file_name(guard::safe_file_name(&name));
    if let Some(d) = dir {
        b = b.set_directory(d);
    }
    for (n, ext) in &list {
        b = b.add_filter(n, &ext.iter().map(String::as_str).collect::<Vec<_>>());
    }
    let Some(f) = dialog::<Option<FilePath>>(|cb| b.save_file(cb)).await? else { return Ok(None) };
    let mut p = f.into_path().map_err(|e| e.to_string())?;
    // Keep the format the person asked for, whatever they typed (never "clip.sh").
    if let Some(ext) = list.first().and_then(|(_, e)| e.first()) {
        if !p.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case(ext)) {
            let mut n = p.file_name().unwrap_or_default().to_os_string();
            n.push(format!(".{ext}"));
            p = guard::unique_path(&p.with_file_name(n));
        }
    }
    app.state::<PendingSaves>().add(&p)?;
    Ok(Some(p.to_string_lossy().into_owned()))
}

#[cfg(mobile)]
#[tauri::command]
pub async fn pick_save_path() -> Result<Option<String>, String> {
    Err("Not available on Android".into())
}

/// Output paths chosen in a save dialog and not used yet (the file may not exist).
#[derive(Default)]
pub struct PendingSaves(std::sync::Mutex<Vec<PathBuf>>);

impl PendingSaves {
    pub fn add(&self, p: &Path) -> Result<(), String> {
        guard::clean_path(&p.to_string_lossy())?;
        let mut v = self.0.lock().unwrap_or_else(|e| e.into_inner());
        v.push(p.to_path_buf());
        let extra = v.len().saturating_sub(50);
        v.drain(..extra);
        Ok(())
    }

    /// One-time use: each dialog answer allows one write.
    pub fn take(&self, raw: &str) -> Result<PathBuf, String> {
        let p = guard::clean_path(raw)?;
        let mut v = self.0.lock().unwrap_or_else(|e| e.into_inner());
        match v.iter().position(|x| x == &p) {
            Some(i) => Ok(v.remove(i)),
            None => Err("Choose where to save the file first.".into()),
        }
    }
}

// ------------------------------------------------------------ saving

/// Save dialog + atomic write in one step, so the page never handles a
/// writable path. Body: the bytes. Headers: x-name, x-filter-name, x-ext.
#[tauri::command]
pub async fn save_file(app: AppHandle, request: Request<'_>) -> Result<Option<String>, String> {
    let data = body_bytes(&request)?;
    let name = guard::safe_file_name(&header(&request, "x-name").unwrap_or_default());
    let ext = header(&request, "x-ext").filter(|e| !e.is_empty() && e.len() <= 10 && e.chars().all(|c| c.is_ascii_alphanumeric()));
    let label = header(&request, "x-filter-name").unwrap_or_else(|| "File".into());

    let mut b = app.dialog().file().set_file_name(&name);
    #[cfg(desktop)]
    if let Ok(d) = output_dir(&app) {
        b = b.set_directory(d);
    }
    if let Some(e) = &ext {
        b = b.add_filter(label, &[e.as_str()]);
    }
    let Some(target) = dialog::<Option<FilePath>>(|cb| b.save_file(cb)).await? else { return Ok(None) };

    match target.clone().into_path() {
        Ok(mut path) => {
            let mut mode = Mode::Replace; // the native dialog asked before replacing
            if path.extension().is_none() {
                if let Some(e) = &ext {
                    path.set_extension(e);
                    mode = Mode::KeepBoth; // …but not about the name we just completed
                }
            }
            let saved = tauri::async_runtime::spawn_blocking(move || atomic::write(&path, &data, mode)).await.map_err(|e| e.to_string())?.map_err(save_error)?;
            let c = app.state::<Grants>().allow_file(&saved)?;
            Ok(Some(c.to_string_lossy().into_owned()))
        }
        // Android content:// document: written through the system's provider.
        Err(_) => {
            use tauri_plugin_fs::{FsExt, OpenOptions};
            let mut opts = OpenOptions::new();
            opts.write(true).truncate(true);
            let mut f = app.fs().open(target.clone(), opts).map_err(save_error)?;
            f.write_all(&data).and_then(|()| f.flush()).map_err(save_error)?;
            Ok(Some(target.to_string()))
        }
    }
}

/// Write one file into a folder chosen with `pick_folder`; existing files are
/// kept ("name (2).ext"). Headers: x-folder, x-name. Returns the path used.
#[tauri::command]
pub async fn write_in_folder(grants: State<'_, Grants>, request: Request<'_>) -> Result<String, String> {
    let data = body_bytes(&request)?;
    let folder = grants.dir_or_create(&header(&request, "x-folder").ok_or("No folder given")?)?;
    let name = guard::safe_file_name(&header(&request, "x-name").ok_or("No file name given")?);
    let target = folder.join(name);
    let saved = tauri::async_runtime::spawn_blocking(move || atomic::write(&target, &data, Mode::KeepBoth)).await.map_err(|e| e.to_string())?.map_err(save_error)?;
    Ok(saved.to_string_lossy().into_owned())
}

/// Give a dropped file (which has no path in a webview) a real one in the
/// scratch folder, chunk by chunk. First call: x-name; later calls: x-path.
#[tauri::command]
pub async fn stage_chunk(request: Request<'_>) -> Result<String, String> {
    let data = body_bytes(&request)?;
    let staged = work_root().join("staged");
    let path = match header(&request, "x-path") {
        Some(p) => {
            let p = guard::clean_path(&p)?;
            let real = dunce::canonicalize(&p).map_err(|_| "The scratch copy is gone; drop the file again.".to_string())?;
            let root = dunce::canonicalize(&staged).map_err(|e| e.to_string())?;
            if !real.starts_with(&root) || !real.is_file() {
                return Err("Not a scratch file".into());
            }
            real
        }
        None => {
            let name = guard::safe_file_name(&header(&request, "x-name").unwrap_or_default());
            // One folder per file keeps the original name for the tools that show it.
            std::fs::create_dir_all(&staged).map_err(save_error)?;
            let dir = tempfile::Builder::new().prefix("f").tempdir_in(&staged).map_err(save_error)?.keep();
            dir.join(name)
        }
    };
    let out = path.clone();
    tauri::async_runtime::spawn_blocking(move || std::fs::OpenOptions::new().create(true).append(true).open(&out).and_then(|mut f| f.write_all(&data)))
        .await
        .map_err(|e| e.to_string())?
        .map_err(save_error)?;
    Ok(path.to_string_lossy().into_owned())
}

/// Remove a scratch copy once its tool is done with it.
#[tauri::command]
pub async fn unstage(path: String) -> Result<(), String> {
    let p = guard::clean_path(&path)?;
    let root = work_root().join("staged");
    if let (Ok(p), Ok(root)) = (dunce::canonicalize(&p), dunce::canonicalize(&root)) {
        if let Some(dir) = p.parent().filter(|d| d.starts_with(&root) && *d != root) {
            let _ = tokio::fs::remove_dir_all(dir).await;
        }
    }
    Ok(())
}

// ------------------------------------------------------------ folders and opening

pub fn output_dir(app: &AppHandle) -> Result<PathBuf, String> {
    #[cfg(mobile)]
    let base = Some(store::store_dir(app)?);
    #[cfg(desktop)]
    let base = dirs::download_dir().or_else(|| dirs::home_dir().map(|h| h.join("Downloads")));
    let dir = base.ok_or("Could not find the Downloads folder")?.join("MK-Toolbox");
    std::fs::create_dir_all(&dir).map_err(save_error)?;
    app.state::<Grants>().own_dir(&dir);
    Ok(dir)
}

/// `~/Downloads/MK-Toolbox`, created on demand.
#[tauri::command]
pub async fn default_output_dir(app: AppHandle) -> Result<String, String> {
    output_dir(&app).map(|d| d.to_string_lossy().into_owned())
}

/// Is this saved path (output folder, cookies file) still usable?
#[tauri::command]
pub async fn has_access(app: AppHandle, grants: State<'_, Grants>, path: String) -> Result<bool, String> {
    let _ = output_dir(&app);
    Ok(grants.existing(&path).is_ok())
}

#[tauri::command]
pub async fn list_access(grants: State<'_, Grants>) -> Result<(usize, Vec<String>), String> {
    Ok(grants.counts())
}

#[tauri::command]
pub async fn clear_access(grants: State<'_, Grants>) -> Result<(), String> {
    grants.clear();
    Ok(())
}

#[tauri::command]
pub async fn reveal_in_folder(app: AppHandle, grants: State<'_, Grants>, path: String) -> Result<(), String> {
    if cfg!(mobile) {
        return Err("Showing files in a folder is not available on Android".into());
    }
    let p = grants.existing(&path)?;
    if p.is_dir() { app.opener().open_path(p.to_string_lossy(), None::<&str>) } else { app.opener().reveal_item_in_dir(&p) }.map_err(|e| format!("Could not open the folder: {e}"))
}

/// Open a document or media file; anything else is shown in its folder.
#[tauri::command]
pub async fn open_in_default_app(app: AppHandle, grants: State<'_, Grants>, path: String) -> Result<(), String> {
    let p = grants.file(&path)?;
    if !guard::is_openable(&p) {
        return app.opener().reveal_item_in_dir(&p).map_err(|e| e.to_string());
    }
    app.opener().open_path(p.to_string_lossy(), None::<&str>).map_err(|e| format!("Could not open the file: {e}"))
}

/// Open a website in the browser (https; http only after the person agreed).
#[tauri::command]
pub async fn open_external(app: AppHandle, url: String, allow_http: bool) -> Result<(), String> {
    let url = guard::check_external_url(&url, allow_http)?;
    app.opener().open_url(url, None::<&str>).map_err(|e| format!("Could not open the browser: {e}"))
}

#[tauri::command]
pub async fn open_logs(app: AppHandle) -> Result<(), String> {
    let dir = super::diag::dir().ok_or("Logging is not available")?;
    app.opener().open_path(dir.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

/// A picked file can be played again after a restart (Trimmer, Reel Visualizer).
#[tauri::command]
pub async fn allow_media(app: AppHandle, grants: State<'_, Grants>, path: String) -> Result<String, String> {
    let p = grants.file(&path)?;
    allow_playback(&app, &p);
    Ok(p.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_paths_are_single_use() {
        let s = PendingSaves::default();
        assert!(s.take("/tmp/x.mp4").is_err());
        s.add(Path::new("/tmp/x.mp4")).unwrap();
        assert!(s.take("/tmp/../tmp/x.mp4").is_err());
        assert!(s.take("/tmp/x.mp4").is_ok());
        assert!(s.take("/tmp/x.mp4").is_err());
    }

    #[test]
    fn sweep_only_touches_our_leftovers() {
        let t = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(t.path().join(".mk-job-abc/x")).unwrap();
        std::fs::create_dir_all(t.path().join("photos")).unwrap();
        std::fs::write(t.path().join(".mk-tmp-zz"), "").unwrap();
        std::fs::write(t.path().join("keep.txt"), "").unwrap();
        sweep_job_dirs(&[t.path().to_path_buf()]);
        let mut left: Vec<String> = std::fs::read_dir(t.path()).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        left.sort();
        assert_eq!(left, ["keep.txt", "photos"]);
    }
}
