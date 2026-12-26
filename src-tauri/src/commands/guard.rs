//! The trust boundary for file paths.
//!
//! The webview never gets a file-system permission. It can only name paths the
//! person picked in a native dialog (or that the app itself produced), and
//! every command re-checks that here, on canonical paths, so a compromised
//! page cannot reach `~/.ssh`, the Startup folder or anything else by asking.

use std::collections::BTreeSet;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use super::atomic;

const MAX_FILES: usize = 400;
const MAX_DIRS: usize = 60;
const VERSION: u32 = 1;

// ------------------------------------------------------------ file names

const RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "COM0", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT0", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];

/// Characters that reorder or hide text ("invoice\u{202e}fdp.exe").
fn is_deceptive(c: char) -> bool {
    matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2069}' | '\u{feff}')
}

/// One safe file name on every OS: no separators, control characters,
/// Windows-reserved device names, leading/trailing dots or trailing spaces.
pub fn safe_file_name(name: &str) -> String {
    let mut s: String = name
        .chars()
        .filter(|c| !is_deceptive(*c))
        .map(|c| if c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') { '_' } else { c })
        .collect();
    s = s.trim().trim_start_matches('.').trim_end_matches(['.', ' ']).to_string();
    // Keep the extension when shortening (most file systems allow 255 bytes).
    if s.len() > 200 {
        let (stem, ext) = match s.rfind('.') {
            Some(i) if s.len() - i <= 12 => (s[..i].to_string(), s[i..].to_string()),
            _ => (s.clone(), String::new()),
        };
        let mut cut = 200 - ext.len();
        while !stem.is_char_boundary(cut) {
            cut -= 1;
        }
        s = format!("{}{ext}", stem[..cut].trim_end());
    }
    let stem = s.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    if RESERVED.contains(&stem.as_str()) {
        s.insert(0, '_');
    }
    if s.is_empty() {
        s.push_str("file");
    }
    s
}

/// Syntactic checks that need no disk access.
pub fn clean_path(raw: &str) -> Result<PathBuf, String> {
    if raw.is_empty() || raw.len() > 4096 {
        return Err("That path is not valid".into());
    }
    if raw.contains('\0') {
        return Err("Paths can't contain null bytes".into());
    }
    // \\server\share, \\?\ and \\.\ : network shares leak credentials, device paths bypass checks.
    if raw.starts_with("\\\\") || raw.starts_with("//") {
        return Err("Network and device paths are not supported".into());
    }
    let p = PathBuf::from(raw);
    if !p.is_absolute() {
        return Err("A full path is needed".into());
    }
    if p.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("Paths can't contain \"..\"".into());
    }
    Ok(p)
}

/// First free name: "report.pdf", "report (2).pdf", "report (3).pdf" …
pub fn unique_path(path: &Path) -> PathBuf {
    if std::fs::symlink_metadata(path).is_err() {
        return path.to_path_buf();
    }
    let dir = path.parent().unwrap_or(Path::new(""));
    let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or("file");
    let ext = path.extension().and_then(|s| s.to_str()).map(|e| format!(".{e}")).unwrap_or_default();
    (2..10_000)
        .map(|n| dir.join(format!("{stem} ({n}){ext}")))
        .find(|p| std::fs::symlink_metadata(p).is_err())
        .unwrap_or_else(|| dir.join(format!("{stem} ({}){ext}", super::diag::now_ms())))
}

// --------------------------------------------------------------- grants

#[derive(Serialize, Deserialize, Default, Clone)]
struct Saved {
    version: u32,
    #[serde(default)]
    files: Vec<PathBuf>,
    #[serde(default)]
    dirs: Vec<PathBuf>,
}

#[derive(Default)]
struct Inner {
    files: Vec<PathBuf>,
    dirs: Vec<PathBuf>,
    /// Folders the app owns (work folder, ~/Downloads/MK-Toolbox); not persisted.
    own: BTreeSet<PathBuf>,
    store: Option<PathBuf>,
}

/// What the person has given the app access to, kept by Rust only.
#[derive(Default)]
pub struct Grants(Mutex<Inner>);

fn canonical(p: &Path) -> Result<PathBuf, String> {
    dunce::canonicalize(p).map_err(|e| match e.kind() {
        std::io::ErrorKind::NotFound => "That file or folder no longer exists. It may have been moved or deleted.".to_string(),
        std::io::ErrorKind::PermissionDenied => "The system refused access to that file or folder.".to_string(),
        _ => format!("Could not open that path: {e}"),
    })
}

const DENIED: &str = "MK Toolbox doesn't have access to that location yet. Choose the file or folder again to allow it.";

impl Grants {
    /// Load saved grants. A damaged file means "nothing granted", never a crash.
    pub fn load(&self, store: PathBuf) {
        let saved = std::fs::read(&store).ok().and_then(|b| serde_json::from_slice::<Saved>(&b).ok()).filter(|s| s.version == VERSION).unwrap_or_default();
        if let Ok(mut g) = self.0.lock() {
            g.files = saved.files.into_iter().filter(|p| p.is_absolute()).take(MAX_FILES).collect();
            g.dirs = saved.dirs.into_iter().filter(|p| p.is_absolute()).take(MAX_DIRS).collect();
            g.store = Some(store);
        }
    }

    fn save(g: &Inner) {
        let Some(store) = &g.store else { return };
        let saved = Saved { version: VERSION, files: g.files.clone(), dirs: g.dirs.clone() };
        if let Ok(json) = serde_json::to_vec_pretty(&saved) {
            if let Err(e) = atomic::write(store, &json, atomic::Mode::Replace) {
                super::diag::warn("grants", &format!("could not save file access list: {e}"));
            }
        }
    }

    pub fn own_dir(&self, dir: &Path) {
        if let (Ok(mut g), Ok(c)) = (self.0.lock(), canonical(dir)) {
            g.own.insert(c);
        }
    }

    pub fn allow_file(&self, path: &Path) -> Result<PathBuf, String> {
        let c = canonical(path)?;
        if let Ok(mut g) = self.0.lock() {
            g.files.retain(|p| p != &c);
            g.files.insert(0, c.clone());
            g.files.truncate(MAX_FILES);
            Self::save(&g);
        }
        Ok(c)
    }

    pub fn allow_dir(&self, path: &Path) -> Result<PathBuf, String> {
        let c = canonical(path)?;
        if !c.is_dir() {
            return Err("That is not a folder".into());
        }
        if let Ok(mut g) = self.0.lock() {
            g.dirs.retain(|p| p != &c);
            g.dirs.insert(0, c.clone());
            g.dirs.truncate(MAX_DIRS);
            Self::save(&g);
        }
        Ok(c)
    }

    fn covers(&self, c: &Path) -> bool {
        let Ok(g) = self.0.lock() else { return false };
        g.files.iter().any(|f| f == c) || g.dirs.iter().chain(g.own.iter()).any(|d| c.starts_with(d))
    }

    /// An existing path the webview may use. Symlinks are resolved first, so a
    /// link inside an allowed folder that points elsewhere is refused.
    pub fn existing(&self, raw: &str) -> Result<PathBuf, String> {
        let c = canonical(&clean_path(raw)?)?;
        if self.covers(&c) { Ok(c) } else { Err(DENIED.into()) }
    }

    pub fn file(&self, raw: &str) -> Result<PathBuf, String> {
        let p = self.existing(raw)?;
        if p.is_file() { Ok(p) } else { Err("That is not a file".into()) }
    }

    pub fn dir(&self, raw: &str) -> Result<PathBuf, String> {
        let p = self.existing(raw)?;
        if p.is_dir() { Ok(p) } else { Err("That is not a folder".into()) }
    }

    /// A folder that may have to be created first (its nearest existing parent must be allowed).
    pub fn dir_or_create(&self, raw: &str) -> Result<PathBuf, String> {
        let p = clean_path(raw)?;
        if p.exists() {
            return self.dir(raw);
        }
        let mut parent = p.parent();
        while let Some(d) = parent {
            if d.exists() {
                if !self.covers(&canonical(d)?) {
                    return Err(DENIED.into());
                }
                std::fs::create_dir_all(&p).map_err(|e| format!("Could not create the folder: {e}"))?;
                return self.dir(raw);
            }
            parent = d.parent();
        }
        Err(DENIED.into())
    }

    pub fn dirs(&self) -> Vec<PathBuf> {
        self.0.lock().map(|g| g.dirs.iter().chain(g.own.iter()).cloned().collect()).unwrap_or_default()
    }

    pub fn counts(&self) -> (usize, Vec<String>) {
        self.0.lock().map(|g| (g.files.len(), g.dirs.iter().map(|d| d.to_string_lossy().into_owned()).collect())).unwrap_or_default()
    }

    /// Forget everything the person picked.
    pub fn clear(&self) {
        if let Ok(mut g) = self.0.lock() {
            g.files.clear();
            g.dirs.clear();
            Self::save(&g);
        }
    }
}

// ------------------------------------------------------------ what may be opened

/// Types the system may open on a click. Programs, scripts, installers and
/// shortcuts are never launched: the folder is shown instead.
const OPENABLE: &[&str] = &[
    "pdf", "png", "jpg", "jpeg", "webp", "avif", "gif", "bmp", "ico", "mp4", "mkv", "webm", "mov", "m4v", "avi", "mp3", "m4a", "aac", "wav", "flac", "ogg", "opus", "txt", "md", "srt", "vtt", "csv", "json", "yaml", "yml", "log",
];

pub fn is_openable(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| OPENABLE.contains(&e.to_ascii_lowercase().as_str()))
}

/// Only https links leave the app. `http` needs an explicit yes in the UI.
pub fn check_external_url(raw: &str, allow_http: bool) -> Result<String, String> {
    if raw.len() > 8192 || raw.chars().any(|c| c.is_control()) {
        return Err("That link is not valid".into());
    }
    let url = reqwest::Url::parse(raw.trim()).map_err(|_| "That link is not valid".to_string())?;
    match url.scheme() {
        "https" => {}
        "http" if allow_http => {}
        "http" => return Err("INSECURE_LINK: This link is not encrypted (http)".into()),
        other => return Err(format!("Links of type \"{other}:\" can't be opened from MK Toolbox")),
    }
    if url.host_str().is_none_or(str::is_empty) {
        return Err("That link has no website address".into());
    }
    Ok(url.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    #[test]
    fn hostile_file_names_become_plain_names() {
        for bad in ["../../etc/passwd", "..\\..\\Windows\\system32", "a/b\\c", "x\0y", "nul", "CON", "con.txt", "Aux.pdf", "LPT1.tar.gz", ".bashrc", "trailing. . ", "", "   ", "...", "a\nb", "invoice\u{202e}fdp.exe"] {
            let s = safe_file_name(bad);
            assert!(!s.is_empty() && !s.contains(['/', '\\', '\0', '\n', '\u{202e}']), "{bad:?} -> {s:?}");
            assert!(!s.starts_with('.') && !s.ends_with(['.', ' ']), "{bad:?} -> {s:?}");
            let stem = s.split('.').next().unwrap().to_ascii_uppercase();
            assert!(!RESERVED.contains(&stem.as_str()), "{bad:?} -> {s:?}");
            assert_eq!(Path::new(&s).components().count(), 1);
        }
        // Shell metacharacters are legal in names and stay literal: nothing here goes through a shell.
        assert_eq!(safe_file_name("a; rm -rf ~.pdf"), "a; rm -rf ~.pdf");
        assert_eq!(safe_file_name("$(whoami).pdf"), "$(whoami).pdf");
        assert_eq!(safe_file_name("हिन्दी नोट्स.pdf"), "हिन्दी नोट्स.pdf");
        let long = safe_file_name(&format!("{}.pdf", "न".repeat(400)));
        assert!(long.len() <= 200 && long.ends_with(".pdf"));
    }

    #[test]
    fn path_syntax_checks() {
        for bad in ["", "relative.txt", "/tmp/../etc/passwd", "/tmp/a\0b", "\\\\server\\share\\x", "//server/share", "\\\\?\\C:\\x"] {
            assert!(clean_path(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn only_granted_paths_are_usable() {
        let t = tmp();
        let ok = t.path().join("picked");
        let secret = t.path().join("secret");
        std::fs::create_dir_all(&ok).unwrap();
        std::fs::create_dir_all(&secret).unwrap();
        std::fs::write(ok.join("a.txt"), "a").unwrap();
        std::fs::write(secret.join("id_rsa"), "k").unwrap();
        let g = Grants::default();
        g.load(t.path().join("grants.json"));
        let s = |p: PathBuf| p.to_string_lossy().into_owned();
        assert!(g.file(&s(ok.join("a.txt"))).is_err(), "nothing is granted at first");
        g.allow_dir(&ok).unwrap();
        assert!(g.file(&s(ok.join("a.txt"))).is_ok());
        assert!(g.file(&s(secret.join("id_rsa"))).is_err());
        assert!(g.file(&format!("{}/../secret/id_rsa", ok.display())).is_err());
        // A sibling that merely shares the prefix is not inside.
        std::fs::create_dir_all(t.path().join("picked-too")).unwrap();
        assert!(g.dir(&s(t.path().join("picked-too"))).is_err());
        // New folders only below allowed ones.
        assert!(g.dir_or_create(&s(ok.join("new/sub"))).is_ok());
        assert!(g.dir_or_create(&s(secret.join("new"))).is_err());
        assert!(!secret.join("new").exists());
        // Grants survive a restart; a damaged file grants nothing.
        let again = Grants::default();
        again.load(t.path().join("grants.json"));
        assert!(again.file(&s(ok.join("a.txt"))).is_ok());
        std::fs::write(t.path().join("grants.json"), "{ nope").unwrap();
        let broken = Grants::default();
        broken.load(t.path().join("grants.json"));
        assert!(broken.file(&s(ok.join("a.txt"))).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_cannot_escape_a_grant() {
        let t = tmp();
        let ok = t.path().join("picked");
        std::fs::create_dir_all(&ok).unwrap();
        std::fs::write(t.path().join("outside.txt"), "x").unwrap();
        std::os::unix::fs::symlink(t.path().join("outside.txt"), ok.join("link.txt")).unwrap();
        std::os::unix::fs::symlink(t.path(), ok.join("up")).unwrap();
        let g = Grants::default();
        g.allow_dir(&ok).unwrap();
        assert!(g.file(&ok.join("link.txt").to_string_lossy()).is_err());
        assert!(g.file(&ok.join("up/outside.txt").to_string_lossy()).is_err());
        assert!(g.dir_or_create(&ok.join("up/evil").to_string_lossy()).is_err());
    }

    #[test]
    fn unique_names() {
        let t = tmp();
        let p = t.path().join("report.pdf");
        assert_eq!(unique_path(&p), p);
        std::fs::write(&p, "1").unwrap();
        assert_eq!(unique_path(&p), t.path().join("report (2).pdf"));
        std::fs::write(t.path().join("report (2).pdf"), "2").unwrap();
        assert_eq!(unique_path(&p), t.path().join("report (3).pdf"));
    }

    #[test]
    fn external_links() {
        assert!(check_external_url("https://example.com/a?b=c", false).is_ok());
        assert!(check_external_url("http://example.com", false).unwrap_err().starts_with("INSECURE_LINK"));
        assert!(check_external_url("http://example.com", true).is_ok());
        for bad in ["javascript:alert(1)", "data:text/html,<script>alert(1)</script>", "file:///etc/passwd", "cmd:calc", "ms-msdt:/id", "smb://x/y", "\\\\host\\share", "https://", "https://a\nb", "calc & calc", "vscode://x"] {
            assert!(check_external_url(bad, true).is_err(), "{bad}");
        }
    }

    #[test]
    fn programs_are_never_opened() {
        for bad in ["x.exe", "x.desktop", "x.sh", "x.bat", "x.lnk", "x.scr", "x.jar", "x.app", "x.html", "x.svg", "x", "x.pdf.exe"] {
            assert!(!is_openable(Path::new(bad)), "{bad}");
        }
        assert!(is_openable(Path::new("report.PDF")));
    }
}
