//! Native Tesseract OCR (used when the `tesseract` CLI is installed; the
//! frontend falls back to bundled tesseract.js otherwise).

use std::process::Stdio;

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request};
use tauri::State;

use super::files::work_root;
use super::jobs::Jobs;
use super::proc::{command, output_within, resolve_binary, tail_lines};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeOcrResult {
    text: String,
    languages: String,
    missing: Vec<String>,
}

/// Raw-body command: the request body is the image bytes, the `x-ocr-langs`
/// header lists languages ("eng+hin") and `x-ocr-preserve-spaces: 1` keeps
/// runs of spaces between words (code, tables). `x-job-id` makes it cancellable.
#[tauri::command]
pub async fn ocr_native(jobs: State<'_, Jobs>, request: Request<'_>) -> Result<NativeOcrResult, String> {
    let bin = resolve_binary("tesseract").ok_or("tesseract CLI is not installed")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw image bytes".into());
    };
    let id = request.headers().get("x-job-id").and_then(|v| v.to_str().ok()).ok_or("missing job id")?;
    let job = jobs.register(id)?;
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
    let mut cmd = command(&bin);
    cmd.arg("--list-langs").stdout(Stdio::piped()).stderr(Stdio::piped());
    let list = output_within(cmd, 15, "tesseract").await?;
    let listing = format!("{}\n{}", String::from_utf8_lossy(&list.stdout), String::from_utf8_lossy(&list.stderr));
    let installed: Vec<&str> = listing.lines().map(str::trim).collect();
    let (have, missing): (Vec<String>, Vec<String>) = wanted.into_iter().partition(|l| installed.contains(&l.as_str()));
    let langs = if have.is_empty() { "eng".to_string() } else { have.join("+") };

    // Deleted when it goes out of scope, on success, error and timeout alike.
    let _ = std::fs::create_dir_all(work_root());
    let tmp = tempfile::Builder::new().prefix("ocr-").suffix(".png").tempfile_in(work_root()).map_err(|e| e.to_string())?;
    std::fs::write(tmp.path(), bytes).map_err(|e| e.to_string())?;

    let mut cmd = command(&bin);
    cmd.arg(tmp.path())
        .arg("stdout")
        .args(["-l", &langs, "--psm", "3"])
        .args(["-c", if preserve_spaces { "preserve_interword_spaces=1" } else { "preserve_interword_spaces=0" }])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // Dropping the future kills the process.
    let out = tokio::select! {
        out = output_within(cmd, 180, "tesseract") => out?,
        _ = job.token.cancelled() => return Err("Cancelled".into()),
    };
    if !out.status.success() {
        let err: Vec<String> = String::from_utf8_lossy(&out.stderr).lines().map(str::to_string).collect();
        return Err(tail_lines(&err, 3));
    }
    Ok(NativeOcrResult { text: String::from_utf8_lossy(&out.stdout).into_owned(), languages: langs, missing })
}
