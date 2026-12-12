//! Process helpers shared by the media, ffmpeg, OCR and system commands.
//!
//! Only a fixed set of programs is ever spawned (yt-dlp, ffmpeg, tesseract,
//! LocalSend), always with argument vectors (never through a shell), so the
//! webview cannot run arbitrary commands.

use std::ffi::OsStr;
use std::path::PathBuf;
use std::process::Stdio;

use tokio::process::Command;

/// Extra places a binary may live that are often missing from the PATH a GUI
/// app inherits (e.g. `pip install --user yt-dlp`, winget links, Homebrew).
fn extra_search_dirs() -> Vec<PathBuf> {
    let mut dirs_out = Vec::new();
    if let Some(home) = dirs::home_dir() {
        dirs_out.push(home.join(".local").join("bin"));
        dirs_out.push(home.join("bin"));
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(local) = dirs::data_local_dir() {
            dirs_out.push(local.join("Microsoft").join("WinGet").join("Links"));
            dirs_out.push(local.join("Programs").join("Tesseract-OCR"));
        }
        dirs_out.push(PathBuf::from(r"C:\Program Files\Tesseract-OCR"));
        dirs_out.push(PathBuf::from(r"C:\ffmpeg\bin"));
        if let Some(home) = dirs::home_dir() {
            dirs_out.push(home.join("scoop").join("shims"));
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        dirs_out.push(PathBuf::from("/usr/local/bin"));
        dirs_out.push(PathBuf::from("/usr/bin"));
        dirs_out.push(PathBuf::from("/opt/homebrew/bin"));
        dirs_out.push(PathBuf::from("/var/lib/flatpak/exports/bin"));
        dirs_out.push(PathBuf::from("/snap/bin"));
    }
    dirs_out
}

/// A sidecar bundled with the app. Tauri installs `externalBin` entries next to
/// the main executable (with the target-triple suffix stripped), both in
/// installers and in `tauri dev` / `tauri build` target folders.
pub fn sidecar(name: &str) -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    let p = exe.parent()?.join(format!("{name}{}", std::env::consts::EXE_SUFFIX));
    // Builds without network get 0-byte placeholders (see fetch-sidecars.mjs).
    let real = std::fs::metadata(&p).map(|m| m.is_file() && m.len() > 1024).unwrap_or(false);
    real.then_some(p)
}

/// Where a resolved binary came from (shown in the status popover).
pub fn binary_source(path: &std::path::Path) -> &'static str {
    let bundled = std::env::current_exe()
        .ok()
        .and_then(|e| e.parent().map(|d| path.parent() == Some(d)))
        .unwrap_or(false);
    if bundled { "bundled" } else { "system" }
}

/// Locate an executable: bundled sidecar first, then PATH, then well-known
/// extra folders.
pub fn resolve_binary(name: &str) -> Option<PathBuf> {
    if let Some(p) = sidecar(name) {
        return Some(p);
    }
    if let Ok(path) = which::which(name) {
        return Some(path);
    }
    let extra = std::env::join_paths(extra_search_dirs()).ok()?;
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    which::which_in(name, Some(extra), cwd).ok()
}

/// Build a command that never flashes a console window on Windows, gets
/// killed if its handle is dropped, and speaks UTF-8.
pub fn command<S: AsRef<OsStr>>(program: S) -> Command {
    let mut cmd = Command::new(program);
    cmd.kill_on_drop(true)
        .stdin(Stdio::null())
        .env("PYTHONIOENCODING", "utf-8")
        .env("PYTHONUTF8", "1");
    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(unix)]
    {
        // Own process group, so cancelling also stops grandchildren
        // (yt-dlp spawns ffmpeg for merging / audio extraction).
        cmd.process_group(0);
    }
    cmd
}

/// Kill a process together with all of its children.
pub async fn kill_tree(child: &mut tokio::process::Child) {
    if let Some(pid) = child.id() {
        #[cfg(target_os = "windows")]
        {
            let _ = command("taskkill")
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .await;
        }
        #[cfg(unix)]
        {
            let _ = Command::new("kill")
                .args(["-TERM", "--", &format!("-{pid}")])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .await;
        }
    }
    let _ = child.kill().await;
}

/// Strip ANSI escape sequences that some tools emit even when piped.
pub fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for n in chars.by_ref() {
                    if n.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Last few non-empty lines of a captured stderr buffer, for error messages.
pub fn tail_lines(lines: &[String], n: usize) -> String {
    let useful: Vec<&String> = lines.iter().filter(|l| !l.trim().is_empty()).collect();
    let start = useful.len().saturating_sub(n);
    useful[start..]
        .iter()
        .map(|s| s.as_str())
        .collect::<Vec<_>>()
        .join("\n")
}
