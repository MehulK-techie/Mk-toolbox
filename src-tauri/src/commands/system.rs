#[cfg(desktop)]
use std::path::PathBuf;
#[cfg(desktop)]
use std::process::Stdio;
#[cfg(desktop)]
use std::time::Duration;

use serde::Serialize;
use tauri::AppHandle;

#[cfg(desktop)]
use super::proc::{binary_source, command, resolve_binary};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BinaryStatus {
    name: String,
    found: bool,
    path: Option<String>,
    version: Option<String>,
    /// "bundled" (sidecar shipped with the app) or "system".
    source: Option<&'static str>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemReport {
    os: &'static str,
    binaries: Vec<BinaryStatus>,
    localsend: bool,
}

#[cfg(desktop)]
async fn probe(name: &str, version_arg: &str) -> BinaryStatus {
    let Some(path) = resolve_binary(name) else {
        return BinaryStatus { name: name.into(), found: false, path: None, version: None, source: None };
    };
    let output = tokio::time::timeout(
        Duration::from_secs(8),
        command(&path).arg(version_arg).stdout(Stdio::piped()).stderr(Stdio::piped()).output(),
    )
    .await;
    let version = match output {
        Ok(Ok(out)) => {
            // tesseract prints its version on stderr in some builds.
            let text = if out.stdout.is_empty() { out.stderr } else { out.stdout };
            String::from_utf8_lossy(&text).lines().next().map(|l| l.trim().to_string())
        }
        _ => None,
    };
    BinaryStatus {
        name: name.into(),
        found: true,
        source: Some(binary_source(&path)),
        path: Some(path.to_string_lossy().into_owned()),
        version,
    }
}

/// Optional external Whisper CLI (the built-in engine doesn't need it).
#[cfg(desktop)]
async fn whisper() -> BinaryStatus {
    let path = tokio::task::spawn_blocking(super::transcribe::whisper_cli).await.ok().flatten().map(|(_, p)| p);
    BinaryStatus { name: "whisper".into(), found: path.is_some(), source: path.as_deref().map(binary_source), path: path.map(|p| p.to_string_lossy().into_owned()), version: None }
}

/// Detect yt-dlp, ffmpeg, tesseract and LocalSend on this machine.
#[cfg(desktop)]
#[tauri::command]
pub async fn check_binaries() -> SystemReport {
    let (yt, ff, ts, wh) = tokio::join!(probe("yt-dlp", "--version"), probe("ffmpeg", "-version"), probe("tesseract", "--version"), whisper());
    SystemReport {
        os: std::env::consts::OS,
        binaries: vec![yt, ff, ts, wh],
        localsend: localsend_candidate().is_some(),
    }
}

/// Mobile builds can't run external programs: report everything as absent.
#[cfg(mobile)]
#[tauri::command]
pub async fn check_binaries() -> SystemReport {
    let none = |n: &str| BinaryStatus { name: n.into(), found: false, path: None, version: None, source: None };
    SystemReport { os: std::env::consts::OS, binaries: vec![none("yt-dlp"), none("ffmpeg"), none("tesseract"), none("whisper")], localsend: false }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformCapabilities {
    platform: &'static str,
    arch: &'static str,
    supports_yt_dlp: bool,
    supports_ffmpeg: bool,
    supports_whisper: bool,
    supports_updater: bool,
    app_version: String,
}

/// What this build can do, so the UI adapts instead of failing: Android has
/// no child processes (yt-dlp, ffmpeg, whisper) and no in-app updater.
#[tauri::command]
pub fn get_platform_capabilities(app: AppHandle) -> PlatformCapabilities {
    #[cfg(desktop)]
    let (yt, ff, wh) = (
        resolve_binary("yt-dlp").is_some(),
        resolve_binary("ffmpeg").is_some(),
        // Built-in whisper.cpp engine, or an external CLI on CPUs it can't run on.
        super::transcribe::cpu_unsupported().is_none() || super::transcribe::whisper_cli().is_some(),
    );
    #[cfg(mobile)]
    let (yt, ff, wh) = (false, false, false);
    PlatformCapabilities {
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        supports_yt_dlp: yt,
        supports_ffmpeg: ff,
        supports_whisper: wh,
        supports_updater: cfg!(desktop),
        app_version: app.package_info().version.to_string(),
    }
}

/// How to start LocalSend: a program plus its arguments.
#[cfg(desktop)]
fn localsend_candidate() -> Option<(PathBuf, Vec<String>)> {
    for name in ["localsend_app", "localsend", "LocalSend"] {
        if let Some(p) = resolve_binary(name) {
            return Some((p, vec![]));
        }
    }

    #[cfg(target_os = "windows")]
    {
        let mut candidates: Vec<PathBuf> = vec![
            PathBuf::from(r"C:\Program Files\LocalSend\localsend_app.exe"),
            PathBuf::from(r"C:\Program Files (x86)\LocalSend\localsend_app.exe"),
        ];
        if let Some(local) = dirs::data_local_dir() {
            candidates.push(local.join("Programs").join("LocalSend").join("localsend_app.exe"));
            candidates.push(local.join("LocalSend").join("localsend_app.exe"));
        }
        if let Some(home) = dirs::home_dir() {
            candidates.push(home.join("scoop").join("apps").join("localsend").join("current").join("localsend_app.exe"));
        }
        if let Some(p) = candidates.into_iter().find(|p| p.is_file()) {
            return Some((p, vec![]));
        }
    }

    #[cfg(target_os = "linux")]
    {
        for p in ["/opt/localsend/localsend_app", "/usr/share/localsend_app/localsend_app", "/usr/lib/localsend/localsend_app"] {
            let path = PathBuf::from(p);
            if path.is_file() {
                return Some((path, vec![]));
            }
        }
        // Flatpak install (system or user).
        let flatpak_id = "org.localsend.localsend_app";
        let mut exports = vec![PathBuf::from("/var/lib/flatpak/exports/bin").join(flatpak_id)];
        if let Some(data) = dirs::data_dir() {
            exports.push(data.join("flatpak").join("exports").join("bin").join(flatpak_id));
        }
        if exports.iter().any(|p| p.exists()) {
            if let Some(flatpak) = resolve_binary("flatpak") {
                return Some((flatpak, vec!["run".into(), flatpak_id.into()]));
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        let app = PathBuf::from("/Applications/LocalSend.app/Contents/MacOS/LocalSend");
        if app.is_file() {
            return Some((app, vec![]));
        }
    }

    None
}

/// Launch the locally installed LocalSend desktop app, fully detached.
#[cfg(mobile)]
#[tauri::command]
pub fn launch_localsend() -> Result<String, String> {
    Err("Open the LocalSend app directly on Android".into())
}

/// Launch the locally installed LocalSend desktop app, fully detached.
#[cfg(desktop)]
#[tauri::command]
pub fn launch_localsend() -> Result<String, String> {
    let (program, args) = localsend_candidate().ok_or_else(|| {
        "LocalSend is not installed. Get it from https://localsend.org (Fedora: flatpak install flathub org.localsend.localsend_app, Windows: winget install LocalSend.LocalSend)".to_string()
    })?;
    let mut cmd = std::process::Command::new(&program);
    cmd.args(&args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        cmd.creation_flags(DETACHED_PROCESS);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    cmd.spawn().map_err(|e| format!("Failed to launch LocalSend: {e}"))?;
    Ok(program.to_string_lossy().into_owned())
}
