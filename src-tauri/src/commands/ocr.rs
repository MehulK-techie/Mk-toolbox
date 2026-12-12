//! Native Tesseract OCR (used when the `tesseract` CLI is installed; the
//! frontend falls back to bundled tesseract.js otherwise).

use std::process::Stdio;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};

use super::proc::{command, resolve_binary, tail_lines};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeOcrResult {
    text: String,
    languages: String,
    missing: Vec<String>,
}

/// Raw-body command: the request body is the image bytes, the `x-ocr-langs`
/// header lists languages ("eng+hin") and `x-ocr-preserve-spaces: 1` keeps
/// runs of spaces between words (code, tables).
#[tauri::command]
pub async fn ocr_native(request: Request<'_>) -> Result<NativeOcrResult, String> {
    let bin = resolve_binary("tesseract").ok_or("tesseract CLI is not installed")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw image bytes".into());
    };
    let wanted: Vec<String> = request
        .headers()
        .get("x-ocr-langs")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("eng")
        .split('+')
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_'))
        .collect();

    let preserve_spaces = request.headers().get("x-ocr-preserve-spaces").and_then(|v| v.to_str().ok()) == Some("1");

    // Only ask for languages that are actually installed.
    let list = command(&bin)
        .arg("--list-langs")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .await
        .map_err(|e| e.to_string())?;
    let listing = format!("{}\n{}", String::from_utf8_lossy(&list.stdout), String::from_utf8_lossy(&list.stderr));
    let installed: Vec<&str> = listing.lines().map(str::trim).collect();
    let (have, missing): (Vec<String>, Vec<String>) = wanted.into_iter().partition(|l| installed.contains(&l.as_str()));
    let langs = if have.is_empty() { "eng".to_string() } else { have.join("+") };

    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let tmp = std::env::temp_dir().join(format!("mk-toolbox-ocr-{stamp}.png"));
    tokio::fs::write(&tmp, bytes).await.map_err(|e| e.to_string())?;

    let run = command(&bin)
        .arg(&tmp)
        .arg("stdout")
        .args(["-l", &langs, "--psm", "3"])
        .args(["-c", if preserve_spaces { "preserve_interword_spaces=1" } else { "preserve_interword_spaces=0" }])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output();
    let result = tokio::time::timeout(Duration::from_secs(180), run).await;
    let _ = tokio::fs::remove_file(&tmp).await;
    let out = result.map_err(|_| "tesseract timed out".to_string())?.map_err(|e| e.to_string())?;
    if !out.status.success() {
        let err: Vec<String> = String::from_utf8_lossy(&out.stderr).lines().map(str::to_string).collect();
        return Err(tail_lines(&err, 3));
    }
    Ok(NativeOcrResult { text: String::from_utf8_lossy(&out.stdout).into_owned(), languages: langs, missing })
}
