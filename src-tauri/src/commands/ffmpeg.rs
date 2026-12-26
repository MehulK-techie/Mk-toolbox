//! Local ffmpeg jobs: trim (stream copy or accurate re-encode) and H.264
//! compression, with `ffmpeg-progress` events and cancellation.

use std::ffi::OsString;
use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, BufReader};

use super::atomic::{self, Mode};
use super::files::PendingSaves;
use super::guard::Grants;
use super::jobs::Jobs;
use super::proc::{command, kill_tree, output_within, resolve_binary, tail_lines};

fn ffmpeg() -> Result<std::path::PathBuf, String> {
    resolve_binary("ffmpeg").ok_or_else(|| {
        "ffmpeg was not found. Install it (Fedora: sudo dnf install ffmpeg, Windows: winget install Gyan.FFmpeg) and retry.".to_string()
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeResult {
    duration: Option<f64>,
    has_video: bool,
    has_audio: bool,
    size: u64,
    summary: Vec<String>,
}

/// Parse "HH:MM:SS.ms" (also "MM:SS" or plain seconds) into seconds.
pub fn parse_timestamp(t: &str) -> Option<f64> {
    let t = t.trim();
    if t.is_empty() {
        return None;
    }
    let mut total = 0.0;
    for part in t.split(':') {
        let n = part.trim().parse::<f64>().ok().filter(|n| n.is_finite() && *n >= 0.0)?;
        total = total * 60.0 + n;
    }
    Some(total)
}

/// Inspect a media file with `ffmpeg -i` (no ffprobe dependency).
#[tauri::command]
pub async fn probe_media(app: AppHandle, grants: State<'_, Grants>, path: String) -> Result<ProbeResult, String> {
    let path = grants.file(&path)?;
    super::files::allow_playback(&app, &path);
    probe_file(&path).await
}

/// Local files only: a playlist inside a media file must not make ffmpeg open
/// network addresses or other protocols.
pub const LOCAL_ONLY: [&str; 2] = ["-protocol_whitelist", "file,pipe,crypto,data"];

pub async fn probe_file(path: &std::path::Path) -> Result<ProbeResult, String> {
    let bin = ffmpeg()?;
    let size = tokio::fs::metadata(&path).await.map_err(|e| e.to_string())?.len();
    let mut cmd = command(&bin);
    cmd.arg("-hide_banner").args(LOCAL_ONLY).arg("-i").arg(path).stdout(Stdio::null()).stderr(Stdio::piped());
    let out = output_within(cmd, 60, "ffmpeg").await?;
    let text = String::from_utf8_lossy(&out.stderr);
    let mut duration = None;
    let mut has_video = false;
    let mut has_audio = false;
    let mut summary = Vec::new();
    for line in text.lines() {
        let l = line.trim();
        if let Some(rest) = l.strip_prefix("Duration:") {
            duration = rest.split(',').next().and_then(parse_timestamp);
            summary.push(l.to_string());
        } else if l.starts_with("Stream #") {
            if l.contains(": Video:") && !l.contains("attached pic") {
                has_video = true;
            }
            if l.contains(": Audio:") {
                has_audio = true;
            }
            summary.push(l.to_string());
        }
    }
    if duration.is_none() && !has_video && !has_audio {
        return Err("ffmpeg could not read this file as audio/video".into());
    }
    Ok(ProbeResult { duration, has_video, has_audio, size, summary })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegRequest {
    id: String,
    input: String,
    output: String,
    /// "trim" | "compress" | "gif" | "mp3"
    mode: String,
    start: Option<String>,
    end: Option<String>,
    /// Trim only: re-encode for frame accuracy instead of stream copy.
    reencode: bool,
    crf: Option<u32>,
    /// x264 preset, e.g. "veryfast" | "medium" | "slow"
    preset: Option<String>,
    /// Compress only: cap the output height (e.g. 1080, 720).
    max_height: Option<u32>,
    audio_bitrate: Option<u32>,
    has_video: bool,
    duration: Option<f64>,
    /// GIF only: output width in px and frame rate.
    gif_width: Option<u32>,
    gif_fps: Option<u32>,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegProgress {
    id: String,
    /// "running" | "done" | "error" | "cancelled"
    status: &'static str,
    percent: Option<f64>,
    speed: Option<String>,
    output: Option<String>,
    size: Option<u64>,
    message: Option<String>,
}

const X264_PRESETS: &[&str] = &["ultrafast", "superfast", "veryfast", "faster", "fast", "medium", "slow", "slower"];

#[tauri::command]
pub async fn start_ffmpeg_job(app: AppHandle, jobs: State<'_, Jobs>, grants: State<'_, Grants>, saves: State<'_, PendingSaves>, req: FfmpegRequest) -> Result<(), String> {
    let bin = ffmpeg()?;
    let input = grants.file(&req.input)?;
    let output = saves.take(&req.output)?;
    if dunce::canonicalize(&output).is_ok_and(|o| o == input) {
        return Err("Choose a different name: the output can't replace the file being converted.".into());
    }
    let start = req.start.as_deref().and_then(parse_timestamp);
    let end = req.end.as_deref().and_then(parse_timestamp);
    if let (Some(s), Some(e)) = (start, end) {
        if e <= s {
            return Err("End time must be after start time".into());
        }
    }
    let crf = req.crf.unwrap_or(24).clamp(14, 40).to_string();
    let preset = req.preset.clone().filter(|p| X264_PRESETS.contains(&p.as_str())).unwrap_or_else(|| "medium".into());
    let abr = format!("{}k", req.audio_bitrate.unwrap_or(128).clamp(48, 320));

    let mut args: Vec<OsString> = vec!["-hide_banner".into(), "-nostdin".into(), "-y".into()];
    args.extend(LOCAL_ONLY.map(OsString::from));
    if let Some(s) = start {
        args.extend(["-ss".into(), format!("{s:.3}").into()]);
    }
    args.extend(["-i".into(), input.clone().into_os_string()]);
    let span = match (start, end) {
        (s, Some(e)) => Some(e - s.unwrap_or(0.0)),
        (Some(s), None) => req.duration.map(|d| (d - s).max(0.0)),
        (None, None) => req.duration,
    };
    if let (Some(_), Some(d)) = (end, span) {
        args.extend(["-t".into(), format!("{d:.3}").into()]);
    }

    let encode_video = |args: &mut Vec<OsString>| {
        args.extend(
            ["-c:v", "libx264", "-crf", &crf, "-preset", &preset, "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", &abr, "-movflags", "+faststart"]
                .iter()
                .map(OsString::from),
        );
    };

    match req.mode.as_str() {
        "trim" => {
            if !req.reencode {
                args.extend(["-c".into(), "copy".into(), "-avoid_negative_ts".into(), "make_zero".into()]);
            } else if req.has_video {
                encode_video(&mut args);
            } // audio-only re-encode: let ffmpeg pick the codec from the extension
        }
        "compress" => {
            if !req.has_video {
                return Err("Compression needs a video file; use Trim for audio".into());
            }
            if let Some(h) = req.max_height.filter(|h| *h >= 144) {
                args.extend(["-vf".into(), format!("scale=-2:'min({h},ih)'").into()]);
            }
            encode_video(&mut args);
        }
        "gif" => {
            if !req.has_video {
                return Err("GIF needs a video file".into());
            }
            let w = req.gif_width.unwrap_or(480).clamp(120, 1280);
            let fps = req.gif_fps.unwrap_or(15).clamp(5, 30);
            args.extend([
                "-an".into(),
                "-vf".into(),
                format!("fps={fps},scale={w}:-2:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4").into(),
                "-loop".into(),
                "0".into(),
            ]);
        }
        "mp3" => {
            args.extend(["-vn".into(), "-c:a".into(), "libmp3lame".into(), "-b:a".into(), abr.clone().into()]);
        }
        other => return Err(format!("Unknown mode: {other}")),
    }
    let job = jobs.register(&req.id)?;
    // Encode next to the target under a scratch name (same extension, so ffmpeg
    // picks the right format) and rename when it is complete.
    let part = scratch_name(&output, &req.id);
    args.extend(["-progress".into(), "pipe:1".into(), "-nostats".into(), part.clone().into_os_string()]);
    let mut child = command(&bin).args(&args).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| format!("Failed to start ffmpeg: {e}"))?;
    let stdout = child.stdout.take().ok_or("no stdout")?;
    let stderr = child.stderr.take().ok_or("no stderr")?;
    let id = req.id.clone();

    tauri::async_runtime::spawn(async move {
        let mut out_lines = BufReader::new(stdout).lines();
        let mut err_lines_reader = BufReader::new(stderr).lines();
        let mut err_lines: Vec<String> = Vec::new();
        let mut state = FfmpegProgress { id: id.clone(), status: "running", percent: Some(0.0), ..Default::default() };
        let _ = app.emit("ffmpeg-progress", state.clone());
        let mut out_open = true;
        let mut err_open = true;
        let mut last_emit = std::time::Instant::now();

        let cancelled = loop {
            if !out_open && !err_open {
                break false;
            }
            tokio::select! {
                _ = job.token.cancelled() => break true,
                r = out_lines.next_line(), if out_open => match r {
                    Ok(Some(line)) => {
                        if let Some((k, v)) = line.split_once('=') {
                            match k {
                                // out_time_us and (despite the name) out_time_ms are microseconds.
                                "out_time_us" | "out_time_ms" => {
                                    if let (Ok(us), Some(total)) = (v.trim().parse::<f64>(), span) {
                                        if total > 0.0 {
                                            state.percent = Some((us / 1_000_000.0 / total * 100.0).clamp(0.0, 100.0));
                                        }
                                    }
                                }
                                "speed" => state.speed = Some(v.trim().to_string()),
                                "progress" if last_emit.elapsed() >= Duration::from_millis(150) || v == "end" => {
                                    last_emit = std::time::Instant::now();
                                    let _ = app.emit("ffmpeg-progress", state.clone());
                                }
                                _ => {}
                            }
                        }
                    }
                    _ => out_open = false,
                },
                r = err_lines_reader.next_line(), if err_open => match r {
                    Ok(Some(line)) => {
                        err_lines.push(line);
                        if err_lines.len() > 200 { err_lines.drain(..100); }
                    }
                    _ => err_open = false,
                },
            }
        };

        if cancelled {
            kill_tree(&mut child).await;
            state.status = "cancelled";
        } else {
            match child.wait().await {
                Ok(st) if st.success() => match atomic::move_into_place(&part, &output, Mode::Replace).and_then(|p| std::fs::metadata(&p).map(|m| (p, m.len()))) {
                    Ok((saved, size)) => {
                        let saved = app.state::<Grants>().allow_file(&saved).unwrap_or(saved);
                        state.status = "done";
                        state.percent = Some(100.0);
                        state.output = Some(saved.to_string_lossy().into_owned());
                        state.size = Some(size);
                    }
                    Err(e) => {
                        state.status = "error";
                        state.message = Some(format!("The file was converted but could not be saved: {e}"));
                    }
                },
                _ => {
                    state.status = "error";
                    let msg = tail_lines(&err_lines, 3);
                    super::diag::error("ffmpeg", &msg);
                    state.message = Some(friendly(&msg));
                }
            }
        }
        let _ = tokio::fs::remove_file(&part).await; // already gone after a success
        drop(job);
        let _ = app.emit("ffmpeg-progress", state);
    });

    Ok(())
}

fn scratch_name(output: &std::path::Path, id: &str) -> std::path::PathBuf {
    let ext = output.extension().and_then(|e| e.to_str()).unwrap_or("tmp");
    output.with_file_name(format!("{}{id}.{ext}", atomic::TMP_PREFIX))
}

/// Say what went wrong and what to do about it.
pub fn friendly(msg: &str) -> String {
    let l = msg.to_ascii_lowercase();
    if l.contains("no space left") {
        "The disk is full. Free some space and try again.".into()
    } else if l.contains("permission denied") || l.contains("read-only file system") {
        "ffmpeg can't write to that folder. Choose another place to save.".into()
    } else if l.contains("unknown encoder") {
        "This ffmpeg build is missing an encoder this preset needs. Install the full ffmpeg (Settings, Environment).".into()
    } else if l.contains("moov atom not found") || l.contains("invalid data found") {
        "This file is damaged or incomplete, so ffmpeg can't read it.".into()
    } else if l.contains("could not find tag for codec") || l.contains("codec not currently supported in container") {
        "This format can't hold the original streams without re-encoding. Turn on \"Exact cut\" and try again.".into()
    } else if l.contains("does not contain any stream") || l.contains("matches no streams") {
        "This file has no audio or video of the kind this task needs.".into()
    } else if msg.is_empty() {
        "ffmpeg stopped without saying why. Try another preset.".into()
    } else {
        msg.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::{friendly, parse_timestamp, scratch_name};

    #[test]
    fn scratch_files_are_recognisable() {
        let p = scratch_name(std::path::Path::new("/v/My clip.mp4"), "ff-1");
        assert_eq!(p, std::path::Path::new("/v/.mk-tmp-ff-1.mp4"));
        assert!(friendly("x: No space left on device").contains("disk is full"));
    }

    #[test]
    fn timestamps() {
        assert_eq!(parse_timestamp("00:01:15"), Some(75.0));
        assert_eq!(parse_timestamp("03:40"), Some(220.0));
        assert_eq!(parse_timestamp("12.5"), Some(12.5));
        assert_eq!(parse_timestamp("1:00:00.250"), Some(3600.25));
        assert_eq!(parse_timestamp("abc"), None);
        assert_eq!(parse_timestamp(""), None);
    }
}
