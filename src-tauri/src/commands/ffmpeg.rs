//! Local ffmpeg jobs: trim (stream copy or accurate re-encode) and H.264
//! compression, with `ffmpeg-progress` events and cancellation.

use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncBufReadExt, BufReader};

use super::jobs::Jobs;
use super::proc::{command, kill_tree, resolve_binary, tail_lines};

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
        total = total * 60.0 + part.trim().parse::<f64>().ok()?;
    }
    Some(total)
}

/// Inspect a media file with `ffmpeg -i` (no ffprobe dependency).
#[tauri::command]
pub async fn probe_media(path: String) -> Result<ProbeResult, String> {
    let bin = ffmpeg()?;
    let size = tokio::fs::metadata(&path).await.map_err(|e| e.to_string())?.len();
    let out = command(&bin)
        .args(["-hide_banner", "-i", &path])
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .await
        .map_err(|e| e.to_string())?;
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
pub async fn start_ffmpeg_job(app: AppHandle, jobs: State<'_, Jobs>, req: FfmpegRequest) -> Result<(), String> {
    let bin = ffmpeg()?;
    if req.input == req.output {
        return Err("Output must be different from the input file".into());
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

    let mut args: Vec<String> = vec!["-hide_banner".into(), "-nostdin".into(), "-y".into()];
    if let Some(s) = start {
        args.extend(["-ss".into(), format!("{s:.3}")]);
    }
    args.extend(["-i".into(), req.input.clone()]);
    let span = match (start, end) {
        (s, Some(e)) => Some(e - s.unwrap_or(0.0)),
        (Some(s), None) => req.duration.map(|d| (d - s).max(0.0)),
        (None, None) => req.duration,
    };
    if let (Some(_), Some(d)) = (end, span) {
        args.extend(["-t".into(), format!("{d:.3}")]);
    }

    let encode_video = |args: &mut Vec<String>| {
        args.extend(
            ["-c:v", "libx264", "-crf", &crf, "-preset", &preset, "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", &abr, "-movflags", "+faststart"]
                .iter()
                .map(|s| s.to_string()),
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
                args.extend(["-vf".into(), format!("scale=-2:'min({h},ih)'")]);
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
                format!("fps={fps},scale={w}:-2:flags=lanczos,split[s0][s1];[s0]palettegen=stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=4"),
                "-loop".into(),
                "0".into(),
            ]);
        }
        "mp3" => {
            args.extend(["-vn".into(), "-c:a".into(), "libmp3lame".into(), "-b:a".into(), abr.clone()]);
        }
        other => return Err(format!("Unknown mode: {other}")),
    }
    args.extend(["-progress".into(), "pipe:1".into(), "-nostats".into(), req.output.clone()]);

    let token = jobs.register(&req.id)?;
    let mut child = match command(&bin).args(&args).stdout(Stdio::piped()).stderr(Stdio::piped()).spawn() {
        Ok(c) => c,
        Err(e) => {
            jobs.finish(&req.id);
            return Err(format!("Failed to start ffmpeg: {e}"));
        }
    };
    let stdout = child.stdout.take().ok_or("no stdout")?;
    let stderr = child.stderr.take().ok_or("no stderr")?;
    let id = req.id.clone();
    let output = req.output.clone();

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
                _ = token.cancelled() => break true,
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
            let _ = tokio::fs::remove_file(&output).await;
            state.status = "cancelled";
        } else {
            match child.wait().await {
                Ok(st) if st.success() => {
                    state.status = "done";
                    state.percent = Some(100.0);
                    state.output = Some(output.clone());
                    state.size = tokio::fs::metadata(&output).await.ok().map(|m| m.len());
                }
                _ => {
                    state.status = "error";
                    let msg = tail_lines(&err_lines, 3);
                    state.message = Some(if msg.is_empty() { "ffmpeg failed".into() } else { msg });
                }
            }
        }
        app.state::<Jobs>().finish(&id);
        let _ = app.emit("ffmpeg-progress", state);
    });

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::parse_timestamp;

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
