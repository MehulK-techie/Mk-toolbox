//! Async yt-dlp wrapper: URL inspection, preset downloads with live progress
//! events (`download-progress`) and clean cancellation.

use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, State};
use tokio::io::{AsyncBufReadExt, BufReader};

use tokio_util::sync::CancellationToken;

use super::atomic::{self, Mode};
use super::ffmpeg::LOCAL_ONLY;
use super::files::JOB_DIR_PREFIX;
use super::guard::{unique_path, Grants};
use super::jobs::Jobs;
use super::net;
use super::proc::{command, kill_tree, output_within, resolve_binary, strip_ansi, tail_lines};

const PROGRESS_PREFIX: &str = "MKPROG|";
const FILE_PREFIX: &str = "MKFILE|";
const ITEM_PREFIX: &str = "MKITEM|";

fn yt_dlp() -> Result<std::path::PathBuf, String> {
    resolve_binary("yt-dlp").ok_or_else(|| {
        "yt-dlp was not found. Install it (Fedora: sudo dnf install yt-dlp, Windows: winget install yt-dlp.yt-dlp) and retry.".to_string()
    })
}

/// A web address yt-dlp may be given (always passed after `--`).
fn media_url(raw: &str) -> Result<String, String> {
    let url = reqwest::Url::parse(raw.trim()).ok().filter(|u| matches!(u.scheme(), "http" | "https") && u.host_str().is_some()).ok_or("Paste a full link that starts with https://")?;
    net::check_url(&url, true)?; // cloud metadata addresses are never media
    Ok(url.to_string())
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
    /// "@handle" style creator id where the site has one.
    handle: Option<String>,
    duration: Option<f64>,
    thumbnail: Option<String>,
    webpage_url: String,
    extractor: Option<String>,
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
pub async fn inspect_url(grants: State<'_, Grants>, url: String, cookies_browser: Option<String>, cookies_file: Option<String>) -> Result<MediaInfo, String> {
    let url = media_url(&url)?;
    let bin = yt_dlp()?;
    let cookies = cookie_args(&grants, cookies_browser.as_deref(), cookies_file.as_deref())?;
    let mut cmd = command(&bin);
    cmd.args(["-J", "--no-warnings", "--flat-playlist", "--socket-timeout", "20"]).args(&cookies).args(["--", &url]).stdout(Stdio::piped()).stderr(Stdio::piped());
    let out = output_within(cmd, 90, "yt-dlp").await?;
    if !out.status.success() {
        let err = strip_ansi(&String::from_utf8_lossy(&out.stderr));
        let lines: Vec<String> = err.lines().map(str::to_string).collect();
        return Err(friendly_error(tail_lines(&lines, 3)));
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
        handle: s(&v, "uploader_id")
            .filter(|h| !h.chars().all(|c| c.is_ascii_digit()))
            .map(|h| if h.starts_with('@') { h } else { format!("@{h}") }),
        extractor: s(&v, "extractor_key"),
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
    /// "best" | "4k" | "1080" | "datasaver" | "mp3" | "m4a" | "wav" | "opus" | "gif" | "subs" | "reel" | "format"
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
    /// Or an imported Netscape cookies.txt (`--cookies`).
    #[serde(default)]
    cookies_file: Option<String>,
}

/// Browsers yt-dlp can read cookies from (validated: the value becomes an argument).
const COOKIE_BROWSERS: &[&str] = &["chrome", "edge", "firefox", "brave", "chromium", "opera", "vivaldi", "safari"];

/// Prefix the frontend looks for to show "Connect Browser Session".
const LOGIN_REQUIRED: &str = "LOGIN_REQUIRED: ";

/// yt-dlp messages that mean the site wants a signed-in session.
fn is_login_wall(msg: &str) -> bool {
    let m = msg.to_ascii_lowercase();
    [
        "login required",
        "log in",
        "login to",
        "sign in to confirm",
        "use --cookies",
        "--cookies-from-browser",
        "rate-limit reached",
        "requested content is not available",
        "private",
        "empty media response",
        "not authorized",
    ]
    .iter()
    .any(|k| m.contains(k))
}

fn friendly_error(msg: String) -> String {
    if is_login_wall(&msg) && !msg.starts_with(LOGIN_REQUIRED) {
        format!("{LOGIN_REQUIRED}{msg}")
    } else {
        msg
    }
}

/// `--cookies-from-browser` / `--cookies` arguments, validated.
fn cookie_args(grants: &Grants, browser: Option<&str>, file: Option<&str>) -> Result<Vec<String>, String> {
    if let Some(path) = file.map(str::trim).filter(|f| !f.is_empty()) {
        let path = grants.file(path).map_err(|_| "MK Toolbox can't read the cookies.txt file. Import it again in Settings, Downloader login.".to_string())?;
        return Ok(vec!["--cookies".into(), path.to_string_lossy().into_owned()]);
    }
    if let Some(browser) = browser.map(str::trim).filter(|b| !b.is_empty()) {
        let browser = browser.to_ascii_lowercase();
        if !COOKIE_BROWSERS.contains(&browser.as_str()) {
            return Err(format!("Unsupported browser for cookies: {browser}"));
        }
        return Ok(vec!["--cookies-from-browser".into(), browser]);
    }
    Ok(Vec::new())
}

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

/// Parsed, validated clip range in seconds (end None = to the end).
fn section_range(start: Option<&str>, end: Option<&str>) -> Result<Option<(f64, Option<f64>)>, String> {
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
    }
    Ok(Some((s, e)))
}

/// `--download-sections` value for a clip range.
fn section_arg(range: (f64, Option<f64>)) -> String {
    match range {
        (s, Some(e)) => format!("*{s:.2}-{e:.2}"),
        (s, None) => format!("*{s:.2}-inf"),
    }
}

/// Video presets: always end up as MP4 with H.264 video and AAC audio, so the
/// file plays on Android, iPhone, Windows and in WhatsApp. H.264 streams are
/// preferred at download time; anything else is converted afterwards.
fn h264_selector(max_height: Option<u32>) -> String {
    match max_height {
        Some(h) => format!(
            "bv*[height<={h}][vcodec^=avc]+ba[ext=m4a]/b[height<={h}][ext=mp4][vcodec^=avc]/bv*[height<={h}]+ba[ext=m4a]/bv*[height<={h}]+ba/b[height<={h}]/b"
        ),
        None => "bv*[vcodec^=avc]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b".to_string(),
    }
}

const VIDEO_PRESETS: &[&str] = &["best", "4k", "1080", "datasaver", "format"];

fn preset_args(req: &DownloadRequest) -> Result<Vec<String>, String> {
    let v = |a: &[&str]| a.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let mp4 = |sel: String| vec!["-f".to_string(), sel, "--merge-output-format".into(), "mp4".into()];
    Ok(match req.preset.as_str() {
        "best" => mp4(h264_selector(None)),
        // 4K is only offered as VP9/AV1 on most sites: take the best stream up
        // to 2160p and convert it to H.264 afterwards.
        "4k" => mp4("bv*[height<=2160]+ba[ext=m4a]/bv*[height<=2160]+ba/b[height<=2160]/b".into()),
        "1080" => mp4(h264_selector(Some(1080))),
        "datasaver" => mp4(h264_selector(Some(720))),
        // Small video stream re-encoded to an animated GIF by yt-dlp's ffmpeg postprocessor.
        "gif" => v(&["-f", "bv*[height<=480]/b[height<=480]/bv*/b", "--recode-video", "gif"]),
        "mp3" => v(&["-f", "ba/b", "-x", "--audio-format", "mp3", "--audio-quality", "320K"]),
        "opus" => v(&["-f", "ba/b", "-x", "--audio-format", "opus", "--audio-quality", "0"]),
        "m4a" => v(&["-f", "ba[ext=m4a]/ba/b", "-x", "--audio-format", "m4a", "--audio-quality", "0"]),
        "wav" => v(&["-f", "ba/b", "-x", "--audio-format", "wav"]),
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
            mp4(format!("{id}+ba[ext=m4a]/{id}+ba/{id}"))
        }
        other => return Err(format!("Unknown preset: {other}")),
    })
}

/// How one yt-dlp run ended.
enum RunEnd {
    Done,
    Failed(String),
    Cancelled,
}

/// Run yt-dlp with `args`, translating its output into progress events.
async fn run_ytdlp(app: &AppHandle, bin: &std::path::Path, args: &[String], token: &CancellationToken, state: &mut DownloadProgress) -> RunEnd {
    let mut child = match command(bin).args(args).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn() {
        Ok(c) => c,
        Err(e) => return RunEnd::Failed(format!("Failed to start yt-dlp: {e}")),
    };
    let (Some(stdout), Some(stderr)) = (child.stdout.take(), child.stderr.take()) else {
        return RunEnd::Failed("yt-dlp has no output pipes".into());
    };
    let mut out_reader = BufReader::new(stdout);
    let mut err_reader = BufReader::new(stderr);
    let mut out_buf = Vec::new();
    let mut err_buf = Vec::new();
    let mut err_lines: Vec<String> = Vec::new();
    let mut out_open = true;
    let mut err_open = true;
    let mut last_emit = std::time::Instant::now() - Duration::from_secs(1);
    state.status = "downloading";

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
        return RunEnd::Cancelled;
    }
    match child.wait().await {
        Ok(st) if st.success() => RunEnd::Done,
        _ => {
            let msg = tail_lines(&err_lines, 3);
            RunEnd::Failed(if msg.is_empty() { "yt-dlp failed".into() } else { msg })
        }
    }
}

/// Codecs of the first video and audio stream, from `ffmpeg -i` (no ffprobe needed).
async fn stream_codecs(ff: &std::path::Path, path: &std::path::Path) -> (Option<String>, Option<String>) {
    let mut cmd = command(ff);
    cmd.arg("-hide_banner").args(LOCAL_ONLY).arg("-i").arg(path).stdout(Stdio::null()).stderr(Stdio::piped());
    let Ok(out) = output_within(cmd, 60, "ffmpeg").await else { return (None, None) };
    let text = String::from_utf8_lossy(&out.stderr);
    let codec_after = |line: &str, tag: &str| line.split(tag).nth(1).and_then(|r| r.split([',', ' ']).find(|w| !w.is_empty())).map(str::to_string);
    let mut v = None;
    let mut a = None;
    for l in text.lines() {
        let l = l.trim();
        if !l.starts_with("Stream #") {
            continue;
        }
        if v.is_none() && l.contains(": Video:") && !l.contains("attached pic") {
            v = codec_after(l, "Video: ");
        }
        if a.is_none() && l.contains(": Audio:") {
            a = codec_after(l, "Audio: ");
        }
    }
    (v, a)
}

/// Run one ffmpeg command, honouring cancellation. Err carries the last log lines.
async fn run_ffmpeg(ff: &std::path::Path, args: &[std::ffi::OsString], token: &CancellationToken) -> Result<bool, String> {
    let mut child = command(ff)
        .args(args)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to start ffmpeg: {e}"))?;
    let stderr = child.stderr.take();
    let collect = async move {
        let mut lines = Vec::new();
        if let Some(se) = stderr {
            let mut r = BufReader::new(se).lines();
            while let Ok(Some(l)) = r.next_line().await {
                lines.push(l);
                if lines.len() > 60 {
                    lines.drain(..30);
                }
            }
        }
        lines
    };
    tokio::select! {
        _ = token.cancelled() => {
            kill_tree(&mut child).await;
            Ok(false)
        }
        lines = collect => {
            let st = child.wait().await.map_err(|e| e.to_string())?;
            if st.success() { Ok(true) } else { Err(tail_lines(&lines, 3)) }
        }
    }
}

fn os(a: &[&str]) -> Vec<std::ffi::OsString> {
    a.iter().map(std::ffi::OsString::from).collect()
}

/// Make a downloaded video an MP4 with H.264 + AAC (copying whatever already
/// fits). Returns the final path.
async fn ensure_h264_mp4(ff: &std::path::Path, path: &std::path::Path, token: &CancellationToken) -> Result<std::path::PathBuf, String> {
    let (v, a) = stream_codecs(ff, path).await;
    let is_mp4 = path.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("mp4"));
    let v_ok = v.as_deref() == Some("h264");
    let a_ok = a.is_none() || a.as_deref() == Some("aac");
    if v.is_none() || (is_mp4 && v_ok && a_ok) {
        return Ok(path.to_path_buf());
    }
    let target = path.with_extension("mp4");
    let tmp = path.with_extension("h264.tmp.mp4");
    let mut args = os(&["-hide_banner", "-nostdin", "-y"]);
    args.extend(os(&LOCAL_ONLY));
    args.push("-i".into());
    args.push(path.as_os_str().to_owned());
    args.extend(os(&["-map", "0:v:0", "-map", "0:a:0?", "-c:v"]));
    if v_ok {
        args.extend(os(&["copy"]));
    } else {
        args.extend(os(&["libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]));
    }
    args.extend(os(&["-c:a"]));
    args.extend(os(if a_ok { &["copy"] } else { &["aac", "-b:a", "160k"] }));
    args.extend(os(&["-movflags", "+faststart"]));
    args.push(tmp.as_os_str().to_owned());
    match run_ffmpeg(ff, &args, token).await {
        Ok(true) => {
            // Only replace the download itself, never a neighbour with the same name.
            let _ = tokio::fs::remove_file(path).await;
            atomic::move_into_place(&tmp, &target, Mode::KeepBoth).map_err(|e| format!("Could not save the converted file: {e}"))
        }
        Ok(false) => {
            let _ = tokio::fs::remove_file(&tmp).await;
            Err("Cancelled".into())
        }
        Err(e) => {
            let _ = tokio::fs::remove_file(&tmp).await;
            Err(format!("Converting to MP4 (H.264 + AAC) failed: {e}"))
        }
    }
}

/// Clip fallback: cut a fully downloaded file with ffmpeg (frame accurate).
async fn cut_with_ffmpeg(ff: &std::path::Path, input: &std::path::Path, out_dir: &std::path::Path, range: (f64, Option<f64>), token: &CancellationToken) -> Result<std::path::PathBuf, String> {
    let ext = input.extension().and_then(|e| e.to_str()).unwrap_or("mp4").to_ascii_lowercase();
    let stem = input.file_stem().and_then(|s| s.to_str()).unwrap_or("clip");
    let tag = |t: f64| format!("{:02}m{:02}s", (t / 60.0) as u64, (t % 60.0) as u64);
    let label = match range.1 {
        Some(e) => format!("{}-{}", tag(range.0), tag(e)),
        None => format!("{}-end", tag(range.0)),
    };
    let (out_ext, codec): (&str, &[&str]) = match ext.as_str() {
        "mp3" => ("mp3", &["-c:a", "libmp3lame", "-b:a", "320k"]),
        "m4a" | "aac" => ("m4a", &["-c:a", "aac", "-b:a", "192k"]),
        "wav" => ("wav", &["-c:a", "pcm_s16le"]),
        "opus" | "ogg" => ("opus", &["-c:a", "libopus", "-b:a", "128k"]),
        "gif" => ("gif", &[]),
        _ => ("mp4", &["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart"]),
    };
    let out = out_dir.join(format!("{stem} [clip {label}].{out_ext}"));
    let out = unique_path(&out);
    // Fast input seek, then an output duration: unambiguous across ffmpeg versions.
    let mut args = os(&["-hide_banner", "-nostdin", "-y"]);
    args.extend(os(&LOCAL_ONLY));
    args.push("-ss".into());
    args.push(format!("{:.3}", range.0).into());
    args.push("-i".into());
    args.push(input.as_os_str().to_owned());
    if let Some(e) = range.1 {
        args.push("-t".into());
        args.push(format!("{:.3}", e - range.0).into());
    }
    args.extend(os(codec));
    args.push(out.as_os_str().to_owned());
    match run_ffmpeg(ff, &args, token).await? {
        true => Ok(out),
        false => Err("Cancelled".into()),
    }
}

/// Start a download in the background. Progress arrives as
/// `download-progress` events; the call returns as soon as yt-dlp starts.
#[tauri::command]
pub async fn start_download(app: AppHandle, jobs: State<'_, Jobs>, grants: State<'_, Grants>, req: DownloadRequest) -> Result<(), String> {
    let bin = yt_dlp()?;
    let url = media_url(&req.url)?;
    let out_dir = grants.dir_or_create(&req.output_dir)?;
    let range = section_range(req.section_start.as_deref(), req.section_end.as_deref())?;

    let mut base: Vec<String> = vec![
        "--newline".into(),
        "--no-warnings".into(),
        "--progress".into(),
        "--windows-filenames".into(),
        "--no-mtime".into(),
        "--socket-timeout".into(),
        "30".into(),
        "--retries".into(),
        "8".into(),
        "--fragment-retries".into(),
        "8".into(),
        "--retry-sleep".into(),
        "exp=1:20".into(),
        "--progress-template".into(),
        format!(
            "download:{PROGRESS_PREFIX}%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(info.title)s"
        ),
        "--print".into(),
        format!("before_dl:{ITEM_PREFIX}%(playlist_index|)s|%(n_entries|)s|%(title)s"),
        "--print".into(),
        format!("after_move:{FILE_PREFIX}%(filepath)s"),
    ];
    let output_template = if req.preset == "reel" {
        base.push("--no-playlist".into());
        "%(id).80B.%(ext)s"
    } else if req.playlist {
        base.push("--yes-playlist".into());
        "%(playlist_title|Playlist).120B/%(playlist_index)03d - %(title).150B.%(ext)s"
    } else {
        base.push("--no-playlist".into());
        "%(title).180B [%(id)s].%(ext)s"
    };
    base.extend(["-o".into(), output_template.into()]);
    if req.preset != "subs" && req.preset != "reel" {
        base.push("--embed-metadata".into());
    }
    base.extend(cookie_args(&grants, req.cookies_browser.as_deref(), req.cookies_file.as_deref())?);
    let ff = resolve_binary("ffmpeg");
    if let Some(ff) = &ff {
        base.push("--ffmpeg-location".into());
        base.push(ff.to_string_lossy().into_owned());
    }
    base.extend(preset_args(&req)?);

    let job = jobs.register(&req.id)?;
    let id = req.id.clone();
    let is_subs = req.preset == "subs";
    let is_reel = req.preset == "reel";
    let is_video = VIDEO_PRESETS.contains(&req.preset.as_str());

    // Everything happens in a hidden folder on the same disk. Finished files
    // are moved out at the end, so cancelling or failing leaves nothing behind
    // and an existing file is never overwritten.
    let scratch = ScratchDir(out_dir.join(format!("{JOB_DIR_PREFIX}{id}")));
    std::fs::create_dir_all(&scratch.0).map_err(|e| format!("Can't write to the download folder: {e}. Choose another folder."))?;

    let first_args = {
        let mut a = base.clone();
        a.extend(["-P".into(), scratch.0.to_string_lossy().into_owned()]);
        if let Some(r) = range {
            a.extend(["--download-sections".into(), section_arg(r), "--force-keyframes-at-cuts".into()]);
        }
        a.extend(["--".into(), url.clone()]);
        a
    };
    let _ = app.emit("download-progress", DownloadProgress { id: id.clone(), status: "starting", ..Default::default() });

    tauri::async_runtime::spawn(async move {
        let token = job.token.clone();
        let mut state = DownloadProgress { id: id.clone(), status: "downloading", ..Default::default() };
        let mut end = run_ytdlp(&app, &bin, &first_args, &token, &mut state).await;

        // Clip fallback: some sites/streams can't be cut by --download-sections.
        // Download the whole file and cut it with ffmpeg.
        if let (RunEnd::Failed(first_err), Some(r), Some(ffp)) = (&end, range, ff.as_ref()) {
            let full_dir = scratch.0.join("full");
            state = DownloadProgress { id: id.clone(), status: "downloading", message: Some("Clip download failed, fetching the full video to cut it locally".into()), ..Default::default() };
            let _ = app.emit("download-progress", state.clone());
            let mut a = base.clone();
            a.extend(["-P".into(), full_dir.to_string_lossy().into_owned(), "--".into(), url.clone()]);
            end = match run_ytdlp(&app, &bin, &a, &token, &mut state).await {
                RunEnd::Done => match state.filepath.clone() {
                    Some(full) => {
                        state.status = "processing";
                        state.message = Some("Cutting the clip with ffmpeg".into());
                        let _ = app.emit("download-progress", state.clone());
                        match cut_with_ffmpeg(ffp, std::path::Path::new(&full), &scratch.0, r, &token).await {
                            Ok(p) => {
                                state.files = vec![p.to_string_lossy().into_owned()];
                                RunEnd::Done
                            }
                            Err(e) if e == "Cancelled" => RunEnd::Cancelled,
                            Err(e) => RunEnd::Failed(e),
                        }
                    }
                    None => RunEnd::Failed(first_err.clone()),
                },
                RunEnd::Failed(_) => RunEnd::Failed(first_err.clone()),
                RunEnd::Cancelled => RunEnd::Cancelled,
            };
            let _ = tokio::fs::remove_dir_all(&full_dir).await;
        }

        // Every video preset ends as MP4 (H.264 + AAC).
        if let (RunEnd::Done, true, Some(ffp)) = (&end, is_video, ff.as_ref()) {
            let mut converted = Vec::new();
            for f in state.files.clone() {
                let p = std::path::PathBuf::from(&f);
                let video_ext = p.extension().and_then(|e| e.to_str()).is_some_and(|e| ["mp4", "mkv", "webm", "mov", "m4v"].contains(&e.to_ascii_lowercase().as_str()));
                if !video_ext {
                    converted.push(f);
                    continue;
                }
                state.status = "processing";
                state.message = Some("Making sure it plays everywhere (MP4, H.264 + AAC)".into());
                let _ = app.emit("download-progress", state.clone());
                match ensure_h264_mp4(ffp, &p, &token).await {
                    Ok(out) => converted.push(out.to_string_lossy().into_owned()),
                    Err(e) => {
                        end = if e == "Cancelled" { RunEnd::Cancelled } else { RunEnd::Failed(e) };
                        break;
                    }
                }
            }
            if matches!(end, RunEnd::Done) {
                state.files = converted;
            }
        }

        if matches!(end, RunEnd::Done) && is_subs {
            state.files = write_transcripts(&scratch.0);
            if state.files.is_empty() {
                end = RunEnd::Failed("No English or Hindi subtitles are available for this video".into());
            }
        }

        // Move the results out. After a cancelled or failed playlist, the
        // videos that did finish are kept.
        let done: Vec<std::path::PathBuf> = match end {
            RunEnd::Done if is_reel => all_files(&scratch.0),
            _ => state.files.iter().map(std::path::PathBuf::from).filter(|p| p.is_file()).collect(),
        };
        let mode = if is_reel { Mode::Replace } else { Mode::KeepBoth };
        let mut saved = Vec::new();
        for from in &done {
            match deliver(&scratch.0, from, &out_dir, mode) {
                Ok(to) => saved.push(to.to_string_lossy().into_owned()),
                Err(e) => end = RunEnd::Failed(format!("Could not save to the download folder: {e}")),
            }
        }
        state.filepath = saved.iter().find(|f| !f.ends_with(".json")).cloned();
        state.files = saved;
        if matches!(end, RunEnd::Done) && state.files.is_empty() {
            end = RunEnd::Failed("The site returned nothing to save. Try another quality.".into());
        }

        match end {
            RunEnd::Cancelled => {
                state.status = "cancelled";
                state.message = Some("Cancelled".into());
            }
            RunEnd::Failed(msg) => {
                super::diag::error("download", &msg);
                state.status = "error";
                state.message = Some(friendly_error(msg));
            }
            RunEnd::Done => {
                state.status = "done";
                state.percent = Some(100.0);
                state.message = None;
            }
        }
        drop(scratch);
        drop(job);
        let _ = app.emit("download-progress", state);
    });

    Ok(())
}

/// Job folder that disappears with the job, however it ends.
struct ScratchDir(std::path::PathBuf);
impl Drop for ScratchDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Every finished file below `dir` (yt-dlp's partial files are skipped).
fn all_files(dir: &std::path::Path) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    let mut todo = vec![dir.to_path_buf()];
    while let Some(d) = todo.pop() {
        for e in std::fs::read_dir(d).into_iter().flatten().flatten() {
            let (Ok(t), name) = (e.file_type(), e.file_name().to_string_lossy().into_owned()) else { continue };
            if t.is_dir() {
                todo.push(e.path());
            } else if t.is_file() && !name.ends_with(".part") && !name.ends_with(".ytdl") && !name.contains(".temp.") {
                out.push(e.path());
            }
        }
    }
    out.sort();
    out
}

/// Move one finished file to the same relative place below `out` (playlists have a subfolder).
fn deliver(scratch: &std::path::Path, from: &std::path::Path, out: &std::path::Path, mode: Mode) -> Result<std::path::PathBuf, String> {
    let real = dunce::canonicalize(from).map_err(|e| e.to_string())?;
    let root = dunce::canonicalize(scratch).map_err(|e| e.to_string())?;
    let rel = real.strip_prefix(&root).map_err(|_| "unexpected output location".to_string())?;
    let to = out.join(rel);
    if let Some(p) = to.parent() {
        std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
        // A link in the download folder must not lead the file elsewhere.
        if !dunce::canonicalize(p).map_err(|e| e.to_string())?.starts_with(out) {
            return Err("the target folder is a link to another place".into());
        }
    }
    atomic::move_into_place(&real, &to, mode).map_err(|e| e.to_string())
}

/// Preview image as a `data:` URL. The webview itself has no network access,
/// so remote pages can't be contacted by injected markup.
#[tauri::command]
pub async fn fetch_thumbnail(url: String) -> Result<String, String> {
    use base64::Engine as _;
    const MAX: usize = 4 * 1024 * 1024;
    let url = reqwest::Url::parse(&url).map_err(|_| "Not a thumbnail URL".to_string())?;
    let mut headers = reqwest::header::HeaderMap::new();
    headers.insert(reqwest::header::ACCEPT, reqwest::header::HeaderValue::from_static("image/avif,image/webp,image/png,image/jpeg;q=0.9"));
    let resp = net::send(net::Call {
        method: reqwest::Method::GET,
        url,
        headers,
        body: None,
        timeout: Duration::from_secs(20),
        follow_redirects: true,
        allow_private: false,
        user_agent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
    })
    .await?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let mime = resp.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).map(|v| v.split(';').next().unwrap_or("").trim().to_ascii_lowercase()).unwrap_or_default();
    if !["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"].contains(&mime.as_str()) {
        return Err("Not an image".into());
    }
    let (bytes, truncated) = net::read_capped(resp, MAX).await?;
    if truncated {
        return Err("Thumbnail too large".into());
    }
    Ok(format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes)))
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

/// Save a .txt transcript beside every .srt file of this job.
fn write_transcripts(dir: &std::path::Path) -> Vec<String> {
    let mut made = Vec::new();
    for path in all_files(dir).into_iter().filter(|p| p.extension().and_then(|e| e.to_str()) == Some("srt")) {
        let Ok(srt) = std::fs::read(&path) else { continue };
        made.push(path.to_string_lossy().into_owned());
        let txt = path.with_extension("txt");
        if std::fs::write(&txt, srt_to_text(&String::from_utf8_lossy(&srt))).is_ok() {
            made.push(txt.to_string_lossy().into_owned());
        }
    }
    made
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clip_ranges() {
        assert_eq!(section_range(Some("00:00:15"), Some("00:00:35")).unwrap(), Some((15.0, Some(35.0))));
        assert_eq!(section_arg((15.0, Some(35.0))), "*15.00-35.00");
        assert_eq!(section_arg((90.0, None)), "*90.00-inf");
        assert!(section_range(Some("40"), Some("10")).is_err());
        assert_eq!(section_range(None, None).unwrap(), None);
    }

    #[test]
    fn prefers_h264_and_aac() {
        let s = h264_selector(Some(1080));
        assert!(s.starts_with("bv*[height<=1080][vcodec^=avc]+ba[ext=m4a]"));
        assert_eq!(h264_selector(None), "bv*[vcodec^=avc]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/b");
    }

    #[test]
    fn login_wall_is_flagged() {
        let e = friendly_error("ERROR: [Instagram] abc: Requested content is not available, rate-limit reached or login required".into());
        assert!(e.starts_with("LOGIN_REQUIRED: "));
        assert_eq!(friendly_error("ERROR: Unsupported URL".into()), "ERROR: Unsupported URL");
    }

    /// Real ffmpeg pipeline on local files: `cargo test --lib media -- --ignored`
    /// with MK_TEST_MEDIA pointing at a folder holding vp9.webm and h264.mp4.
    #[tokio::test]
    #[ignore]
    async fn ffmpeg_pipeline() {
        let dir = std::path::PathBuf::from(std::env::var("MK_TEST_MEDIA").expect("MK_TEST_MEDIA"));
        let ff = crate::commands::proc::resolve_binary("ffmpeg").expect("ffmpeg");
        let token = CancellationToken::new();
        let work = dir.join("work");
        let _ = std::fs::remove_dir_all(&work);
        std::fs::create_dir_all(&work).unwrap();
        // VP9 + Opus WebM becomes H.264 + AAC MP4.
        std::fs::copy(dir.join("vp9.webm"), work.join("clip.webm")).unwrap();
        let out = ensure_h264_mp4(&ff, &work.join("clip.webm"), &token).await.unwrap();
        assert_eq!(out.extension().unwrap(), "mp4");
        assert!(!work.join("clip.webm").exists());
        assert_eq!(stream_codecs(&ff, &out).await, (Some("h264".into()), Some("aac".into())));
        // An H.264/AAC MP4 is left alone.
        let ok = dir.join("h264.mp4");
        assert_eq!(ensure_h264_mp4(&ff, &ok, &token).await.unwrap(), ok);
        // Fallback cut 00:15 to 00:35 is 20 s long and H.264 + AAC.
        let cut = cut_with_ffmpeg(&ff, &ok, &work, (15.0, Some(35.0)), &token).await.unwrap();
        assert!(cut.file_name().unwrap().to_string_lossy().contains("[clip 00m15s-00m35s]"));
        assert_eq!(stream_codecs(&ff, &cut).await, (Some("h264".into()), Some("aac".into())));
        let probe = crate::commands::ffmpeg::probe_file(&cut).await.unwrap();
        let d = probe_duration(&probe);
        assert!((d - 20.0).abs() < 0.5, "clip lasts {d}s");
    }

    fn probe_duration(p: &crate::commands::ffmpeg::ProbeResult) -> f64 {
        serde_json::to_value(p).unwrap()["duration"].as_f64().unwrap()
    }

    #[test]
    fn cookie_sources() {
        let g = Grants::default();
        assert_eq!(cookie_args(&g, Some("Chrome"), None).unwrap(), vec!["--cookies-from-browser", "chrome"]);
        assert!(cookie_args(&g, Some("netscape; rm"), None).is_err());
        assert!(cookie_args(&g, Some("chrome:/etc"), None).is_err());
        assert!(cookie_args(&g, None, Some("/etc/passwd")).is_err(), "not picked by the person");
        assert!(cookie_args(&g, None, None).unwrap().is_empty());
    }

    #[test]
    fn only_web_links_reach_ytdlp() {
        assert!(media_url("https://www.youtube.com/watch?v=x").is_ok());
        for bad in ["--exec=calc", "file:///etc/passwd", "javascript:alert(1)", "-o/tmp/x", "", "http://169.254.169.254/latest", "https:// --exec calc"] {
            assert!(media_url(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn results_are_delivered_without_overwriting() {
        let t = tempfile::tempdir().unwrap();
        let out = dunce::canonicalize(t.path()).unwrap();
        std::fs::write(out.join("Clip [x].mp4"), "old").unwrap();
        let scratch = ScratchDir(out.join(".mk-job-1"));
        std::fs::create_dir_all(scratch.0.join("List")).unwrap();
        std::fs::write(scratch.0.join("Clip [x].mp4"), "new").unwrap();
        std::fs::write(scratch.0.join("List/001.mp4"), "one").unwrap();
        std::fs::write(scratch.0.join("List/002.mp4.part"), "half").unwrap();
        let files = all_files(&scratch.0);
        assert_eq!(files.len(), 2);
        let to: Vec<_> = files.iter().map(|f| deliver(&scratch.0, f, &out, Mode::KeepBoth).unwrap()).collect();
        assert_eq!(to, [out.join("Clip [x] (2).mp4"), out.join("List/001.mp4")]);
        assert_eq!(std::fs::read_to_string(out.join("Clip [x].mp4")).unwrap(), "old");
        drop(scratch);
        assert!(!out.join(".mk-job-1").exists(), "nothing is left behind");
    }

    #[test]
    fn srt_cleanup() {
        let srt = "1\n00:00:00,000 --> 00:00:02,000\n<c>Hello</c> world\n\n2\n00:00:02,000 --> 00:00:04,000\nHello world\nNext &amp; last\n";
        assert_eq!(srt_to_text(srt), "Hello world\nNext & last");
    }
}
