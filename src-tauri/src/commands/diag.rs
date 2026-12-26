//! Diagnostics: one JSON object per line in a small rotating log file.
//! Secrets are stripped before anything reaches the disk, and file contents
//! are never logged.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use regex::Regex;
use serde::Serialize;

const MAX_BYTES: u64 = 1024 * 1024;
const KEEP: usize = 3;
const FILE: &str = "mk-toolbox.log";

static DIR: OnceLock<PathBuf> = OnceLock::new();
static LOCK: Mutex<()> = Mutex::new(());

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// UTC "2026-12-26T09:02:04.123Z" / "20261226-090204" without a date crate.
fn civil(ms: u64) -> (i64, u32, u32, u64, u64, u64, u64) {
    let secs = ms / 1000;
    let (days, rem) = ((secs / 86_400) as i64, secs % 86_400);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d, rem / 3600, rem / 60 % 60, rem % 60, ms % 1000)
}

pub fn iso(ms: u64) -> String {
    let (y, m, d, h, mi, s, f) = civil(ms);
    format!("{y:04}-{m:02}-{d:02}T{h:02}:{mi:02}:{s:02}.{f:03}Z")
}

pub fn stamp(ms: u64) -> String {
    let (y, m, d, h, mi, s, _) = civil(ms);
    format!("{y:04}{m:02}{d:02}-{h:02}{mi:02}{s:02}")
}

/// Remove credentials from a message: auth headers, tokens, keys, cookies,
/// URL logins and query strings (which often carry signed tokens).
pub fn redact(msg: &str) -> String {
    static RULES: OnceLock<Vec<(Regex, &str)>> = OnceLock::new();
    let rules = RULES.get_or_init(|| {
        [
            (r"(?s)-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(-----END [A-Z ]*PRIVATE KEY-----|$)", "[private key]"),
            (r"(?i)\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{6,}", "$1 [redacted]"),
            (r"eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*", "[jwt]"),
            (r"\b(ghp|gho|ghs|ghu|github_pat|sk|pk|rk|xox[abprs]|glpat|AIza|AKIA|ASIA)[-_A-Za-z0-9]{12,}", "[token]"),
            (r#"(?i)((?:pass(?:word|wd|phrase)?|secret|token|api[-_]?key|authorization|cookie|session(?:id)?|credential)s?["']?\s*[:=]\s*)("[^"]*"|'[^']*'|[^\s,;&}]+)"#, "$1[redacted]"),
            (r"(?i)\b(https?://)[^/\s@]+@", "$1[login]@"),
            (r"(?i)\b(https?://[^\s?#]+)[?#][^\s]*", "$1?[query removed]"),
        ]
        .into_iter()
        .filter_map(|(r, s)| Regex::new(r).ok().map(|r| (r, s)))
        .collect()
    });
    let mut out = msg.to_string();
    for (r, with) in rules {
        out = r.replace_all(&out, *with).into_owned();
    }
    out
}

fn rotate(dir: &Path) {
    let cur = dir.join(FILE);
    if std::fs::metadata(&cur).map(|m| m.len()).unwrap_or(0) < MAX_BYTES {
        return;
    }
    let old = |n: usize| dir.join(format!("{FILE}.{n}"));
    let _ = std::fs::remove_file(old(KEEP));
    for n in (1..KEEP).rev() {
        let _ = std::fs::rename(old(n), old(n + 1));
    }
    let _ = std::fs::rename(&cur, old(1));
}

#[derive(Serialize)]
struct Line<'a> {
    ts: String,
    level: &'a str,
    scope: &'a str,
    msg: String,
}

fn write_line(dir: &Path, level: &str, scope: &str, msg: &str) {
    let mut msg = redact(msg);
    if msg.len() > 4000 {
        let mut cut = 4000;
        while !msg.is_char_boundary(cut) {
            cut -= 1;
        }
        msg.truncate(cut);
        msg.push('…');
    }
    let Ok(json) = serde_json::to_string(&Line { ts: iso(now_ms()), level, scope, msg }) else { return };
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    rotate(dir);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join(FILE)) {
        let _ = writeln!(f, "{json}");
    }
}

pub fn log(level: &str, scope: &str, msg: &str) {
    if let Some(dir) = DIR.get() {
        write_line(dir, level, scope, msg);
    }
}
pub fn info(scope: &str, msg: &str) {
    log("info", scope, msg);
}
pub fn warn(scope: &str, msg: &str) {
    log("warn", scope, msg);
}
pub fn error(scope: &str, msg: &str) {
    log("error", scope, msg);
}

/// Start logging into `dir` and record panics from any thread.
pub fn init(dir: PathBuf) {
    if std::fs::create_dir_all(&dir).is_err() || DIR.set(dir).is_err() {
        return;
    }
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let at = info.location().map(|l| format!("{}:{}", l.file(), l.line())).unwrap_or_default();
        let what = info.payload().downcast_ref::<&str>().map(|s| s.to_string()).or_else(|| info.payload().downcast_ref::<String>().cloned()).unwrap_or_else(|| "panic".into());
        error("panic", &format!("{what} at {at}"));
        default(info);
    }));
}

pub fn dir() -> Option<&'static PathBuf> {
    DIR.get()
}

/// Central sink for errors caught in the webview.
#[tauri::command]
pub fn log_event(level: String, scope: String, message: String) {
    let level = match level.as_str() {
        "error" => "error",
        "warn" => "warn",
        _ => "info",
    };
    let scope: String = scope.chars().filter(|c| c.is_ascii_alphanumeric() || "-_:./".contains(*c)).take(60).collect();
    log(level, &format!("ui:{scope}"), &message);
}

/// The newest lines, for Settings → Diagnostics.
#[tauri::command]
pub async fn read_log(lines: usize) -> Result<Vec<String>, String> {
    let Some(dir) = DIR.get() else { return Ok(vec![]) };
    let text = match tokio::fs::read(dir.join(FILE)).await {
        Ok(b) => String::from_utf8_lossy(&b).into_owned(),
        Err(_) => return Ok(vec![]),
    };
    let all: Vec<&str> = text.lines().collect();
    Ok(all[all.len().saturating_sub(lines.min(500))..].iter().map(|s| s.to_string()).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dates() {
        assert_eq!(iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso(1_798_275_724_123), "2026-12-26T09:02:04.123Z");
        assert_eq!(stamp(951_782_400_000), "20000229-000000");
    }

    #[test]
    fn secrets_never_reach_the_log() {
        let dir = tempfile::tempdir().unwrap();
        let secrets = [
            "Authorization: Bearer abc123def456ghi",
            "failed for https://user:hunter2@example.com/x",
            "GET https://cdn.example.com/v.mp4?sig=SUPERSECRET&exp=1",
            "password=hunter2 token: \"tok_zzz999\"",
            "ghp_0123456789abcdefABCDEF0123456789abcd",
            "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl",
            "{\"apiKey\":\"k-hunter2\"}",
        ];
        for s in secrets {
            write_line(dir.path(), "error", "t", s);
        }
        let text = std::fs::read_to_string(dir.path().join(FILE)).unwrap();
        for leak in ["abc123def456", "hunter2", "SUPERSECRET", "tok_zzz999", "ghp_0123", "eyJhbGci"] {
            assert!(!text.contains(leak), "{leak} leaked:\n{text}");
        }
        assert!(text.contains("https://cdn.example.com/v.mp4"), "the useful part stays");
        assert!(text.lines().all(|l| serde_json::from_str::<serde_json::Value>(l).is_ok()));
    }

    #[test]
    fn rotation_is_bounded() {
        let dir = tempfile::tempdir().unwrap();
        for _ in 0..6 {
            std::fs::write(dir.path().join(FILE), vec![b'x'; MAX_BYTES as usize + 1]).unwrap();
            write_line(dir.path(), "info", "t", "hello");
        }
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), KEEP + 1);
        assert!(std::fs::metadata(dir.path().join(FILE)).unwrap().len() < 1000);
    }
}
