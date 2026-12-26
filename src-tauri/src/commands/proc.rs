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
    // Absolute PATH entries only: "." or an empty entry would run whatever
    // happens to lie in the current folder.
    let path = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).filter(|d| d.is_absolute()).collect::<Vec<_>>()).unwrap_or_default();
    if let Some(p) = std::env::join_paths(path).ok().and_then(|p| which::which_in_global(name, Some(p)).ok()?.next()) {
        return Some(p);
    }
    let extra = std::env::join_paths(extra_search_dirs()).ok()?;
    which::which_in_global(name, Some(extra)).ok()?.next()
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

/// Stop a process together with all of its children: ask first, so tools can
/// remove their own temp files, then force it. Returns once it is gone.
pub async fn kill_tree(child: &mut tokio::process::Child) {
    let pid = child.id();
    if let Some(pid) = pid {
        #[cfg(target_os = "windows")]
        {
            let _ = command(system32("taskkill.exe"))
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .await;
        }
        #[cfg(unix)]
        {
            signal_group(pid, libc::SIGTERM);
            let _ = tokio::time::timeout(std::time::Duration::from_secs(2), child.wait()).await;
            // The leader may be gone while a grandchild (yt-dlp's ffmpeg) lingers.
            signal_group(pid, libc::SIGKILL);
        }
    }
    let _ = child.kill().await;
}

/// Every child gets its own process group (see `command`), named by its pid.
#[cfg(unix)]
fn signal_group(pid: u32, signal: i32) {
    if let Ok(pid) = i32::try_from(pid) {
        if pid > 1 {
            // SAFETY: plain syscall with no memory arguments; the group id was
            // created by our own spawn, and an already-empty group just returns ESRCH.
            unsafe { libc::killpg(pid, signal) };
        }
    }
}

/// Run a short helper process with a hard time limit.
pub async fn output_within(mut cmd: Command, secs: u64, what: &str) -> Result<std::process::Output, String> {
    tokio::time::timeout(std::time::Duration::from_secs(secs), cmd.output())
        .await
        .map_err(|_| format!("{what} did not answer within {secs} seconds"))?
        .map_err(|e| format!("Could not run {what}: {e}"))
}

/// Full path of a Windows system tool, so a file with the same name elsewhere can't stand in.
#[cfg(target_os = "windows")]
fn system32(exe: &str) -> PathBuf {
    PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into())).join("System32").join(exe)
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

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    /// A shell that starts a grandchild ignoring SIGTERM: both must be gone.
    #[tokio::test]
    async fn cancel_leaves_no_orphans() {
        let dir = tempfile::tempdir().unwrap();
        let pidfile = dir.path().join("pid");
        let script = format!("sh -c 'trap \"\" TERM; echo $$ > {}; while :; do sleep 0.1; done' & wait", pidfile.display());
        let mut child = command("sh").args(["-c", &script]).spawn().unwrap();
        for _ in 0..100 {
            if std::fs::read_to_string(&pidfile).is_ok_and(|s| !s.trim().is_empty()) {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
        let grandchild: i32 = std::fs::read_to_string(&pidfile).unwrap().trim().parse().unwrap();
        kill_tree(&mut child).await;
        tokio::time::sleep(std::time::Duration::from_millis(150)).await;
        // Gone, or a zombie waiting for init to reap it.
        let state = std::fs::read_to_string(format!("/proc/{grandchild}/stat")).unwrap_or_default();
        assert!(state.is_empty() || state.contains(") Z "), "still running: {state}");
    }

    #[tokio::test]
    async fn arguments_are_never_interpreted() {
        let dir = tempfile::tempdir().unwrap();
        for evil in ["; touch pwned", "$(touch pwned)", "`touch pwned`", "& touch pwned", "| touch pwned", "\n touch pwned"] {
            let out = command("printf").args(["%s", evil]).current_dir(dir.path()).stdout(Stdio::piped()).output().await.unwrap();
            assert_eq!(String::from_utf8_lossy(&out.stdout), evil);
        }
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 0);
    }

    #[tokio::test]
    async fn helpers_time_out() {
        let mut c = command("sleep");
        c.arg("30");
        assert!(output_within(c, 1, "sleep").await.unwrap_err().contains("1 seconds"));
    }
}
