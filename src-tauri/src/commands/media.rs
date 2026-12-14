//! Async yt-dlp wrapper: URL inspection, preset downloads with live progress
//! events (`download-progress`) and clean cancellation.

use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, BufReader};

use super::jobs::Jobs;
use super::proc::{command, kill_tree, resolve_binary, strip_ansi, tail_lines};

const PROGRESS_PREFIX: &str = "MKPROG|";
const FILE_PREFIX: &str = "MKFILE|";
const ITEM_PREFIX: &str = "MKITEM|";

fn yt_dlp() -> Result<std::path::PathBuf, String> {
    resolve_binary("yt-dlp").ok_or_else(|| {
        "yt-dlp was not found. Install it (Fedora: sudo dnf install yt-dlp, Windows: winget install yt-dlp.yt-dlp) and retry.".to_string()
    })
}

// ---------------------------------------------------------------- inspect

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FormatInfo {
    id: String,
    ext: String,
    kind: &'static str, // "video+audio" | "video" | "audio"
    height: Option<u64>,
    fps: Option<f64>,
    vcodec: Option<String>,
    acodec: Option<String>,
    abr: Option<f64>,
    tbr: Option<f64>,
    filesize: Option<u64>,
    note: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    id: String,
    title: String,
    channel: Option<String>,
    duration: Option<f64>,
    thumbnail: Option<String>,
    webpage_url: String,
    is_playlist: bool,
    entry_count: Option<u64>,
    view_count: Option<u64>,
    upload_date: Option<String>,
    formats: Vec<FormatInfo>,
}

fn s(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).filter(|x| !x.is_empty() && *x != "none").map(str::to_string)
}

fn best_thumbnail(v: &Value) -> Option<String> {
    if let Some(t) = s(v, "thumbnail") {
        return Some(t);
    }
    // Playlists carry a list of thumbnails; take the largest.
    v.get("thumbnails")?.as_array()?.iter().rev().find_map(|t| s(t, "url"))
}

/// Run `yt-dlp -J` and return a compact summary (the raw JSON can be MBs).
#[tauri::command]
pub async fn inspect_url(url: String) -> Result<MediaInfo, String> {
    let url = url.trim().to_string();
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("Please paste a full http(s) URL".into());
    }
    let bin = yt_dlp()?;
    let fut = command(&bin)
        .args(["-J", "--no-warnings", "--flat-playlist", "--", &url])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output();
    let out = tokio::time::timeout(Duration::from_secs(90), fut)
        .await
        .map_err(|_| "yt-dlp timed out while inspecting the URL".to_string())?
        .map_err(|e| format!("Failed to run yt-dlp: {e}"))?;
    if !out.status.success() {
        let err = strip_ansi(&String::from_utf8_lossy(&out.stderr));
        let lines: Vec<String> = err.lines().map(str::to_string).collect();
        return Err(tail_lines(&lines, 3));
    }
    let v: Value = serde_json::from_slice(&out.stdout).map_err(|e| format!("Unexpected yt-dlp output: {e}"))?;

    let is_playlist = v.get("_type").and_then(Value::as_str) == Some("playlist");
    let mut formats: Vec<FormatInfo> = v
        .get("formats")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|f| {
                    let vcodec = s(f, "vcodec");
                    let acodec = s(f, "acodec");
                    let ext = s(f, "ext")?;
                    if ext == "mhtml" {
                        return None; // storyboards
                    }
                    let kind = match (&vcodec, &acodec) {
                        (Some(_), Some(_)) => "video+audio",
                        (Some(_), None) => "video",
                        (None, Some(_)) => "audio",
                        (None, None) => return None,
                    };
                    Some(FormatInfo {
                        id: s(f, "format_id")?,
                        ext,
                        kind,
                        height: f.get("height").and_then(Value::as_u64),
                        fps: f.get("fps").and_then(Value::as_f64),
                        vcodec,
                        acodec,
                        abr: f.get("abr").and_then(Value::as_f64),
                        tbr: f.get("tbr").and_then(Value::as_f64),
                        filesize: f
                            .get("filesize")
                            .and_then(Value::as_u64)
                            .or_else(|| f.get("filesize_approx").and_then(Value::as_u64)),
                        note: s(f, "format_note"),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    // Best first: by height, then bitrate.
    formats.sort_by(|a, b| {
        b.height
            .unwrap_or(0)
            .cmp(&a.height.unwrap_or(0))
            .then(b.tbr.unwrap_or(0.0).total_cmp(&a.tbr.unwrap_or(0.0)))
    });

    Ok(MediaInfo {
        id: s(&v, "id").unwrap_or_default(),
        title: s(&v, "title").unwrap_or_else(|| "Untitled".into()),
        channel: s(&v, "channel").or_else(|| s(&v, "uploader")),
        duration: v.get("duration").and_then(Value::as_f64),
        thumbnail: best_thumbnail(&v),
        webpage_url: s(&v, "webpage_url").unwrap_or(url),
        is_playlist,
        entry_count: v
            .get("playlist_count")
            .and_then(Value::as_u64)
            .or_else(|| v.get("entries").and_then(Value::as_array).map(|e| e.len() as u64)),
        view_count: v.get("view_count").and_then(Value::as_u64),
        upload_date: s(&v, "upload_date"),
        formats,
    })
}

// --------------------------------------------------------------- download

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadRequest {
    id: String,
    url: String,
    /// "best" | "1080" | "datasaver" | "mp3" | "m4a" | "wav" | "opus" | "gif" | "subs" | "reel" | "format"
    preset: String,
    output_dir: String,
    playlist: bool,
    /// Explicit format id from the inspector (preset "format").
    format_id: Option<String>,
    /// Optional clip range ("HH:MM:SS" or seconds): only this section is downloaded.
    section_start: Option<String>,
    section_end: Option<String>,
    /// Read login cookies from a local browser profile (`--cookies-from-browser`)
    /// so that login-gated Reels / posts download.
    cookies_browser: Option<String>,
}

/// Browsers yt-dlp can read cookies from (validated: the value becomes an argument).
const COOKIE_BROWSERS: &[&str] = &["chrome", "edge", "firefox", "brave", "chromium", "opera", "vivaldi", "safari"];

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    id: String,
    /// "starting" | "downloading" | "processing" | "done" | "error" | "cancelled"
    status: &'static str,
    percent: Option<f64>,
    downloaded: Option<f64>,
    total: Option<f64>,
    speed: Option<f64>,
    eta: Option<f64>,
    title: Option<String>,
    item: Option<String>,
    filepath: Option<String>,
    files: Vec<String>,
    message: Option<String>,
}

fn num(s: &str) -> Option<f64> {
    let t = s.trim();
    if t.is_empty() || t == "NA" || t == "None" {
        None
    } else {
        t.parse::<f64>().ok()
    }
}

/// `--download-sections` value for an optional start/end, validated as timestamps.
fn section_arg(start: Option<&str>, end: Option<&str>) -> Result<Option<String>, String> {
    let parse = |t: Option<&str>| -> Result<Option<f64>, String> {
        match t.map(str::trim).filter(|t| !t.is_empty()) {
            None => Ok(None),
            Some(t) => crate::commands::ffmpeg::parse_timestamp(t).map(Some).ok_or_else(|| format!("Invalid time: {t}")),
        }
    };
    let (s, e) = (parse(start)?, parse(end)?);
    if s.is_none() && e.is_none() {
        return Ok(None);
    }
    let s = s.unwrap_or(0.0);
    if let Some(e) = e {
        if e <= s {
            return Err("End time must be after start time".into());
        }
        return Ok(Some(format!("*{s:.2}-{e:.2}")));
    }
    Ok(Some(format!("*{s:.2}-inf")))
}

fn preset_args(req: &DownloadRequest) -> Result<Vec<String>, String> {
    let v = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    Ok(match req.preset.as_str() {
        "best" => v(&["-f", "bv*+ba/b", "--merge-output-format", "mp4"]),
        "1080" => v(&["-f", "bv*[height<=1080]+ba/b[height<=1080]", "--merge-output-format", "mp4"]),
        "datasaver" => v(&["-f", "bv*[height<=720]+ba/b[height<=720]", "--merge-output-format", "mp4"]),
        // Small video stream re-encoded to an animated GIF by yt-dlp's ffmpeg postprocessor.
        "gif" => v(&["-f", "bv*[height<=480]/b[height<=480]/bv*/b", "--recode-video", "gif"]),
        "mp3" => v(&["-x", "--audio-format", "mp3", "--audio-quality", "320K"]),
        "opus" => v(&["-x", "--audio-format", "opus", "--audio-quality", "0"]),
        "m4a" => v(&["-f", "ba[ext=m4a]/ba/b", "-x", "--audio-format", "m4a", "--audio-quality", "0"]),
        "wav" => v(&["-x", "--audio-format", "wav"]),
        // Reel Visualizer: a light, widely playable MP4 plus every caption
        // track (uploaded or auto-generated) and info.json for the digest.
        "reel" => v(&[
            "-f",
            "bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/bv*[height<=720]+ba/b[height<=720]/b",
            "--merge-output-format",
            "mp4",
            "--write-info-json",
            "--write-subs",
            "--write-auto-subs",
            "--sub-langs",
            "en.*,hi.*,-live_chat",
            "--sub-format",
            "vtt/srt/best",
        ]),
        // Subtitles only (uploaded, else auto-generated), converted to .srt;
        // a plain-text transcript is written next to each file afterwards.
        "subs" => v(&[
            "--skip-download",
            "--write-subs",
            "--write-auto-subs",
            "--sub-langs",
            "en.*,hi.*,-live_chat",
            "--sub-format",
            "srt/vtt/best",
            "--convert-subs",
            "srt",
        ]),
        "format" => {
            let id = req.format_id.as_deref().filter(|s| !s.is_empty()).ok_or("No format selected")?;
            if !id.chars().all(|c| c.is_ascii_alphanumeric() || "-_".contains(c)) {
                return Err("Invalid format id".into());
            }
            v(&["-f", &format!("{id}+ba/{id}"), "--merge-output-format", "mp4"])
        }
        other => return Err(format!("Unknown preset: {other}")),
    })
}

/// Start a download in the background. Progress arrives as
/// `download-progress` events; the call returns as soon as yt-dlp starts.
#[tauri::command]
pub async fn start_download(app: AppHandle, jobs: State<'_, Jobs>, req: DownloadRequest) -> Result<(), String> {
    let bin = yt_dlp()?;
    let url = req.url.trim().to_string();
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("Please paste a full http(s) URL".into());
    }
    tokio::fs::create_dir_all(&req.output_dir)
        .await
        .map_err(|e| format!("Cannot create output folder: {e}"))?;

    let mut args: Vec<String> = vec![
        "--newline".into(),
        "--no-warnings".into(),
        "--progress".into(),
        "--windows-filenames".into(),
        "--no-mtime".into(),
        "-P".into(),
        req.output_dir.clone(),
        "--progress-template".into(),
        format!(
            "download:{PROGRESS_PREFIX}%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(info.title)s"
        ),
        "--print".into(),
        format!("before_dl:{ITEM_PREFIX}%(playlist_index|)s|%(n_entries|)s|%(title)s"),
        "--print".into(),
        format!("after_move:{FILE_PREFIX}%(filepath)s"),
    ];
    if req.preset == "reel" {
        args.extend(["--no-playlist".into(), "-o".into(), "%(id).80B.%(ext)s".into()]);
    } else if req.playlist {
        args.extend([
            "--yes-playlist".into(),
            "-o".into(),
            "%(playlist_title|Playlist).120B/%(playlist_index)03d - %(title).150B.%(ext)s".into(),
        ]);
    } else {
        args.extend(["--no-playlist".into(), "-o".into(), "%(title).180B [%(id)s].%(ext)s".into()]);
    }
    if req.preset != "subs" && req.preset != "reel" {
        args.push("--embed-metadata".into());
    }
    if let Some(browser) = req.cookies_browser.as_deref().map(str::trim).filter(|b| !b.is_empty()) {
        let browser = browser.to_ascii_lowercase();
        if !COOKIE_BROWSERS.contains(&browser.as_str()) {
            return Err(format!("Unsupported browser for cookies: {browser}"));
        }
        args.extend(["--cookies-from-browser".into(), browser]);
    }
    if let Some(ff) = resolve_binary("ffmpeg") {
        args.push("--ffmpeg-location".into());
        args.push(ff.to_string_lossy().into_owned());
    }
    args.extend(preset_args(&req)?);
    if let Some(section) = section_arg(req.section_start.as_deref(), req.section_end.as_deref())? {
        args.extend(["--download-sections".into(), section, "--force-keyframes-at-cuts".into()]);
    }
    args.push("--".into());
    args.push(url);

    let mut child = command(&bin)
        .args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to start yt-dlp: {e}"))?;

    let token = jobs.register(&req.id)?;
    let id = req.id.clone();
    let is_subs = req.preset == "subs";
    let out_dir = std::path::PathBuf::from(&req.output_dir);
    let started_at = std::time::SystemTime::now();
    let _ = app.emit("download-progress", DownloadProgress { id: id.clone(), status: "starting", ..Default::default() });

    let stdout = child.stdout.take().ok_or("no stdout")?;
    let stderr = child.stderr.take().ok_or("no stderr")?;

    tauri::async_runtime::spawn(async move {
        let mut out_reader = BufReader::new(stdout);
        let mut err_reader = BufReader::new(stderr);
        let mut out_buf = Vec::new();
        let mut err_buf = Vec::new();
        let mut err_lines: Vec<String> = Vec::new();
        let mut state = DownloadProgress { id: id.clone(), status: "downloading", ..Default::default() };
        let mut out_open = true;
        let mut err_open = true;
        let mut last_emit = std::time::Instant::now() - Duration::from_secs(1);

        let cancelled = loop {
            if !out_open && !err_open {
                break false;
            }
            tokio::select! {
                _ = token.cancelled() => break true,
                r = out_reader.read_until(b'\n', &mut out_buf), if out_open => {
                    match r {
                        Ok(0) | Err(_) => out_open = false,
                        Ok(_) => {
                            let line = strip_ansi(String::from_utf8_lossy(&out_buf).trim_end());
                            out_buf.clear();
                            if let Some(rest) = line.strip_prefix(PROGRESS_PREFIX) {
                                let parts: Vec<&str> = rest.splitn(6, '|').collect();
                                if parts.len() >= 5 {
                                    let done = num(parts[0]);
                                    let total = num(parts[1]).or_else(|| num(parts[2]));
                                    state.status = "downloading";
                                    state.downloaded = done;
                                    state.total = total;
                                    state.speed = num(parts[3]);
                                    state.eta = num(parts[4]);
                                    state.percent = match (done, total) {
                                        (Some(d), Some(t)) if t > 0.0 => Some((d / t * 100.0).min(100.0)),
                                        _ => state.percent,
                                    };
                                    if let Some(t) = parts.get(5).filter(|t| !t.is_empty() && **t != "NA") {
                                        state.title = Some(t.to_string());
                                    }
                                    // Throttle to ~8 events/s.
                                    if last_emit.elapsed() >= Duration::from_millis(120) {
                                        last_emit = std::time::Instant::now();
                                        let _ = app.emit("download-progress", state.clone());
                                    }
                                }
                            } else if let Some(rest) = line.strip_prefix(ITEM_PREFIX) {
                                let parts: Vec<&str> = rest.splitn(3, '|').collect();
                                if parts.len() == 3 {
                                    state.title = Some(parts[2].to_string());
                                    state.item = if parts[0].is_empty() || parts[0] == "NA" {
                                        None
                                    } else {
                                        Some(format!("{}/{}", parts[0], parts[1]))
                                    };
                                    state.percent = Some(0.0);
                                    let _ = app.emit("download-progress", state.clone());
                                }
                            } else if let Some(path) = line.strip_prefix(FILE_PREFIX) {
                                state.filepath = Some(path.to_string());
                                state.files.push(path.to_string());
                                let _ = app.emit("download-progress", state.clone());
                            } else if line.starts_with("[Merger]")
                                || line.starts_with("[ExtractAudio]")
                                || line.starts_with("[VideoConvertor]")
                                || line.starts_with("[Metadata]")
                                || line.starts_with("[FixupM3u8]")
                            {
                                state.status = "processing";
                                state.message = Some(line.clone());
                                let _ = app.emit("download-progress", state.clone());
                            }
                        }
                    }
                }
                r = err_reader.read_until(b'\n', &mut err_buf), if err_open => {
                    match r {
                        Ok(0) | Err(_) => err_open = false,
                        Ok(_) => {
                            err_lines.push(strip_ansi(String::from_utf8_lossy(&err_buf).trim_end()));
                            if err_lines.len() > 200 { err_lines.drain(..100); }
                            err_buf.clear();
                        }
                    }
                }
            }
        };

        if cancelled {
            kill_tree(&mut child).await;
            state.status = "cancelled";
            state.message = Some("Cancelled".into());
        } else {
            match child.wait().await {
                Ok(st) if st.success() => {
                    state.status = "done";
                    state.percent = Some(100.0);
                    state.message = None;
                    if is_subs {
                        let made = write_transcripts(&out_dir, started_at).await;
                        if made.is_empty() {
                            state.status = "error";
                            state.message = Some("No English/Hindi subtitles are available for this video".into());
                        } else {
                            state.filepath = made.first().cloned();
                            state.files = made;
                        }
                    }
                }
                Ok(_) | Err(_) => {
                    state.status = "error";
                    let msg = tail_lines(&err_lines, 3);
                    state.message = Some(if msg.is_empty() { "yt-dlp failed".into() } else { msg });
                }
            }
        }
        app.state::<Jobs>().finish(&id);
        let _ = app.emit("download-progress", state);
    });

    Ok(())
}

/// Cancel a running download or ffmpeg job.
#[tauri::command]
pub fn cancel_job(jobs: State<'_, Jobs>, id: String) -> bool {
    jobs.cancel(&id)
}

/// Turn SRT cues into readable text: drop indices/timings/tags and the
/// rolling duplicates YouTube auto-captions produce.
pub fn srt_to_text(srt: &str) -> String {
    let mut out: Vec<String> = Vec::new();
    for line in srt.lines() {
        let t = line.trim().trim_start_matches('\u{feff}');
        if t.is_empty() || t.contains("-->") || t.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        let mut clean = String::with_capacity(t.len());
        let mut in_tag = false;
        for c in t.chars() {
            match c {
                '<' => in_tag = true,
                '>' if in_tag => in_tag = false,
                _ if !in_tag => clean.push(c),
                _ => {}
            }
        }
        let clean = clean.replace("&amp;", "&").replace("&gt;", ">").replace("&lt;", "<").replace("&nbsp;", " ");
        let clean = clean.trim();
        if !clean.is_empty() && out.last().map(String::as_str) != Some(clean) {
            out.push(clean.to_string());
        }
    }
    out.join("\n")
}

/// Find .srt files written by this run (output folder + one level of
/// playlist subfolders) and save a .txt transcript beside each.
async fn write_transcripts(dir: &std::path::Path, since: std::time::SystemTime) -> Vec<String> {
    let since = since - Duration::from_secs(2);
    let mut dirs_to_scan = vec![dir.to_path_buf()];
    let mut made = Vec::new();
    let mut i = 0;
    while i < dirs_to_scan.len() {
        let current = dirs_to_scan[i].clone();
        i += 1;
        let Ok(mut rd) = tokio::fs::read_dir(&current).await else { continue };
        while let Ok(Some(entry)) = rd.next_entry().await {
            let path = entry.path();
            let Ok(meta) = entry.metadata().await else { continue };
            if meta.is_dir() {
                if current == dir {
                    dirs_to_scan.push(path);
                }
                continue;
            }
            let fresh = meta.modified().map(|m| m >= since).unwrap_or(false);
            if !fresh || path.extension().and_then(|e| e.to_str()) != Some("srt") {
                continue;
            }
            if let Ok(srt) = tokio::fs::read_to_string(&path).await {
                let txt = path.with_extension("txt");
                if tokio::fs::write(&txt, srt_to_text(&srt)).await.is_ok() {
                    made.push(path.to_string_lossy().into_owned());
                    made.push(txt.to_string_lossy().into_owned());
                }
            }
        }
    }
    made
}

#[cfg(test)]
mod tests {
    use super::srt_to_text;

    #[test]
    fn srt_cleanup() {
        let srt = "1\n00:00:00,000 --> 00:00:02,000\n<c>Hello</c> world\n\n2\n00:00:02,000 --> 00:00:04,000\nHello world\nNext &amp; last\n";
        assert_eq!(srt_to_text(srt), "Hello world\nNext & last");
    }
}
