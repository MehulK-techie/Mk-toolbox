//! Offline speech-to-text (desktop), modelled on thewh1teagle/vibe's core:
//!
//! 1. ffmpeg (bundled sidecar or system) turns any video/audio into a 16 kHz,
//!    16-bit mono PCM WAV;
//! 2. the GGML model is downloaded on first use (see `whisper_models`);
//! 3. whisper.cpp, compiled into the app through `whisper-rs`, transcribes it
//!    with real progress (`transcribe-progress`), live segments
//!    (`transcribe-segment`), silence filtering (Silero VAD) and Cancel.
//!
//! GPU (Metal on macOS, Vulkan with the `gpu-vulkan` feature) is used when it
//! initialises; otherwise the same run happens on the CPU. External Whisper
//! CLIs (whisper.cpp / faster-whisper / openai-whisper) remain as an opt-in
//! fallback chosen in Settings, or used automatically when this CPU can't run
//! the built-in engine.
//!
//! Nothing here runs at startup: the model is loaded on the first transcription
//! and kept for the next files in the queue.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use tokio_util::sync::CancellationToken;
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters, WhisperVadParams};

use super::jobs::Jobs;
use super::proc::{command, kill_tree, resolve_binary, strip_ansi, tail_lines};
use super::whisper_models::{self as models, ModelSpec};

fn work_root() -> PathBuf {
    std::env::temp_dir().join("mk-toolbox").join("whisper")
}

fn safe_id(id: &str) -> Result<String, String> {
    let ok = !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    ok.then(|| id.to_string()).ok_or_else(|| "Invalid id".to_string())
}

fn ffmpeg() -> Result<PathBuf, String> {
    resolve_binary("ffmpeg").ok_or_else(|| "ffmpeg was not found, so the audio can't be prepared. Install it (macOS: brew install ffmpeg, Windows: winget install Gyan.FFmpeg) and retry.".to_string())
}

// ------------------------------------------------------------ hardware

/// The release build targets a portable x86-64 baseline (see
/// `.cargo/config.toml`); refuse to run it on a CPU without those features
/// instead of crashing with an illegal instruction.
pub fn cpu_unsupported() -> Option<String> {
    #[cfg(target_arch = "x86_64")]
    {
        let missing: Vec<&str> = [
            ("AVX", std::arch::is_x86_feature_detected!("avx")),
            ("AVX2", std::arch::is_x86_feature_detected!("avx2")),
            ("FMA", std::arch::is_x86_feature_detected!("fma")),
            ("F16C", std::arch::is_x86_feature_detected!("f16c")),
            ("BMI2", std::arch::is_x86_feature_detected!("bmi2")),
            ("SSE4.2", std::arch::is_x86_feature_detected!("sse4.2")),
        ]
        .into_iter()
        .filter(|(_, ok)| !ok)
        .map(|(n, _)| n)
        .collect();
        if !missing.is_empty() {
            return Some(format!("This CPU lacks {} needed by the built-in engine", missing.join(", ")));
        }
    }
    None
}

/// Which GPU backend this build carries ("Metal", "Vulkan", "CUDA") if any.
fn gpu_backend() -> Option<&'static str> {
    if cfg!(target_os = "macos") {
        Some("Metal")
    } else if cfg!(feature = "gpu-cuda") {
        Some("CUDA")
    } else if cfg!(feature = "gpu-vulkan") {
        Some("Vulkan")
    } else {
        None
    }
}

/// Human label for where inference runs when the GPU path is taken.
fn gpu_label() -> Option<String> {
    #[cfg(feature = "gpu-vulkan")]
    {
        let devices = whisper_rs::vulkan::list_devices();
        return devices.first().map(|d| format!("Vulkan · {}", d.name));
    }
    #[allow(unreachable_code)]
    gpu_backend().map(|b| format!("{b} GPU"))
}

fn threads() -> i32 {
    std::thread::available_parallelism().map(|n| n.get().clamp(1, 8)).unwrap_or(4) as i32
}

// ------------------------------------------------------------ model cache

struct Loaded {
    path: PathBuf,
    gpu: bool,
    ctx: Arc<WhisperContext>,
}

fn cache() -> &'static Mutex<Option<Loaded>> {
    static CTX: OnceLock<Mutex<Option<Loaded>>> = OnceLock::new();
    CTX.get_or_init(|| Mutex::new(None))
}

/// Drop the cached context if it was loaded from `path` (model deleted).
pub fn forget_model(path: &Path) {
    if let Ok(mut c) = cache().lock() {
        if c.as_ref().is_some_and(|l| l.path == path) {
            *c = None;
        }
    }
}

/// Load (or reuse) a model. Tries the GPU first when this build has one and
/// silently falls back to the CPU if that fails. Returns (context, gpu_used).
fn load_context(path: &Path, allow_gpu: bool) -> Result<(Arc<WhisperContext>, bool), String> {
    // Route whisper.cpp/ggml logging through the (silent) `log` facade instead of stderr.
    whisper_rs::install_logging_hooks();
    let mut c = cache().lock().map_err(|_| "Whisper engine state is poisoned; restart the app")?;
    if let Some(l) = c.as_ref() {
        if l.path == path && (allow_gpu || !l.gpu) {
            return Ok((l.ctx.clone(), l.gpu));
        }
    }
    *c = None; // free the previous model before loading the next one
    let p = path.to_str().ok_or("The models folder path is not valid UTF-8")?;
    let try_load = |gpu: bool| {
        let mut params = WhisperContextParameters::default();
        params.use_gpu(gpu);
        // Flash attention speeds up GPU decoding; CPU stays on the reference path.
        params.flash_attn(gpu);
        WhisperContext::new_with_params(p, params)
    };
    let want_gpu = allow_gpu && gpu_backend().is_some();
    let (ctx, gpu) = match want_gpu.then(|| try_load(true)) {
        Some(Ok(ctx)) => (ctx, true),
        _ => (try_load(false).map_err(|e| format!("Could not load the Whisper model ({e}). Delete it in Settings → Transcription and download it again."))?, false),
    };
    let ctx = Arc::new(ctx);
    *c = Some(Loaded { path: path.to_path_buf(), gpu, ctx: ctx.clone() });
    Ok((ctx, gpu))
}

// ------------------------------------------------------------ audio

/// Any media → 16 kHz, 16-bit, mono PCM WAV (what whisper.cpp expects).
pub async fn normalize_audio(input: &Path, wav: &Path, token: &CancellationToken) -> Result<(), String> {
    let mut cmd = command(ffmpeg()?);
    cmd.args(["-hide_banner", "-nostdin", "-loglevel", "error", "-i"])
        .arg(input)
        .args(["-map", "0:a:0", "-vn", "-sn", "-dn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-f", "wav", "-y"])
        .arg(wav);
    match run_cancellable(cmd, token).await {
        Ok(()) => Ok(()),
        Err(e) if e == "Cancelled" => Err(e),
        Err(e) => Err(audio_error(&e)),
    }
}

fn audio_error(ffmpeg_err: &str) -> String {
    let l = ffmpeg_err.to_ascii_lowercase();
    // ffmpeg ≤6: "Stream map '0:a:0' matches no streams"; ffmpeg 7+: "Failed to set value '0:a:0' for option 'map'".
    if l.contains("matches no streams") || (l.contains("0:a:0") && l.contains("map")) || l.contains("does not contain any stream") || l.contains("output file #0 does not contain") {
        "This file has no audio track, so there is nothing to transcribe. If it is a downloaded Reel, download it again with sound (Video or Audio preset).".into()
    } else if l.contains("invalid data found") || l.contains("moov atom not found") {
        "ffmpeg could not read this file. It may be incomplete or not a media file.".into()
    } else {
        format!("Could not prepare the audio: {ffmpeg_err}")
    }
}

/// Read the normalized WAV as f32 samples in [-1, 1].
fn read_wav(path: &Path) -> Result<Vec<f32>, String> {
    let reader = hound::WavReader::open(path).map_err(|e| format!("Could not read the prepared audio: {e}"))?;
    let spec = reader.spec();
    if spec.channels != 1 || spec.sample_rate != 16_000 || spec.bits_per_sample != 16 {
        return Err("Prepared audio has an unexpected format".into());
    }
    let samples: Vec<f32> = reader.into_samples::<i16>().filter_map(Result::ok).map(|s| s as f32 / 32768.0).collect();
    if samples.len() < 1_600 {
        return Err("The audio track is empty (shorter than 0.1 s).".into());
    }
    Ok(samples)
}

// ------------------------------------------------------------ events

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
struct ProgressEvent {
    id: String,
    /// "audio" | "model" | "loading" | "transcribing"
    stage: &'static str,
    percent: Option<f64>,
    downloaded: Option<u64>,
    total: Option<u64>,
    model: Option<String>,
    device: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Segment {
    pub start_ms: i64,
    pub end_ms: i64,
    pub text: String,
}

fn emit_progress(app: &AppHandle, ev: ProgressEvent) {
    let _ = app.emit("transcribe-progress", ev);
}

// ------------------------------------------------------------ engine run

struct RunOpts {
    language: Option<&'static str>,
    vad: Option<String>,
}

/// One whisper.cpp pass over `samples`. Blocking: call from spawn_blocking.
/// `on_progress` gets 0–100, `on_segment` every finished segment as it is decoded.
fn run_whisper(ctx: &WhisperContext, samples: &[f32], opts: &RunOpts, token: &CancellationToken, mut on_progress: impl FnMut(i32) + 'static, mut on_segment: impl FnMut(Segment) + 'static) -> Result<(Vec<Segment>, Option<String>), String> {
    let mut state = ctx.create_state().map_err(|e| format!("Could not start Whisper: {e}"))?;
    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    params.set_n_threads(threads());
    params.set_language(opts.language.or(Some("auto")));
    params.set_translate(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_special(false);
    params.set_print_timestamps(false);
    // Silence filtering: drop blank / non-speech tokens and silent windows.
    params.set_suppress_blank(true);
    params.set_suppress_nst(true);
    params.set_no_speech_thold(0.6);
    if let Some(vad) = &opts.vad {
        params.set_vad_model_path(Some(vad));
        let mut vp = WhisperVadParams::new();
        vp.set_threshold(0.5);
        vp.set_min_silence_duration(300);
        vp.set_speech_pad(200);
        params.set_vad_params(vp);
        params.enable_vad(true);
    }

    let mut last = -1;
    params.set_progress_callback_safe(move |p: i32| {
        let p = p.clamp(0, 100);
        if p != last {
            last = p;
            on_progress(p);
        }
    });
    params.set_segment_callback_safe_lossy(move |s: whisper_rs::SegmentCallbackData| {
        let text = s.text.trim().to_string();
        if !text.is_empty() {
            // whisper.cpp timestamps are in 10 ms units.
            on_segment(Segment { start_ms: s.start_timestamp * 10, end_ms: s.end_timestamp * 10, text });
        }
    });
    // whisper-rs's abort trampoline reads its user data as `F`, so F must be the boxed type.
    let abort = token.clone();
    let cb: Box<dyn FnMut() -> bool> = Box::new(move || abort.is_cancelled());
    params.set_abort_callback_safe::<_, Box<dyn FnMut() -> bool>>(cb);

    let res = state.full(params, samples);
    if token.is_cancelled() {
        return Err("Cancelled".into());
    }
    res.map_err(|e| format!("Whisper failed: {e}"))?;
    let segments: Vec<Segment> = state
        .as_iter()
        .filter_map(|s| {
            let text = s.to_str_lossy().ok()?.trim().to_string();
            (!text.is_empty()).then(|| Segment { start_ms: s.start_timestamp() * 10, end_ms: s.end_timestamp() * 10, text })
        })
        .collect();
    let lang = whisper_rs::get_lang_str(state.full_lang_id_from_state()).map(str::to_string);
    Ok((segments, lang))
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct LiveSegment {
    id: String,
    #[serde(flatten)]
    seg: Segment,
}

pub fn to_srt(segments: &[Segment]) -> String {
    fn t(ms: i64) -> String {
        let ms = ms.max(0);
        format!("{:02}:{:02}:{:02},{:03}", ms / 3_600_000, ms / 60_000 % 60, ms / 1000 % 60, ms % 1000)
    }
    segments
        .iter()
        .enumerate()
        .map(|(i, s)| format!("{}\n{} --> {}\n{}\n", i + 1, t(s.start_ms), t(s.end_ms.max(s.start_ms)), s.text))
        .collect::<Vec<_>>()
        .join("\n")
}

fn lang_code(l: Option<&str>) -> Option<&'static str> {
    match l {
        Some("en") => Some("en"),
        Some("hi") => Some("hi"),
        _ => None,
    }
}

/// Only one transcription runs at a time (it uses every core); others wait.
fn run_lock() -> &'static tokio::sync::Mutex<()> {
    static LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| tokio::sync::Mutex::new(()))
}

async fn builtin(app: &AppHandle, req: &TranscribeRequest, token: &CancellationToken, work: &Path) -> Result<Transcript, String> {
    let _turn = tokio::select! {
        g = run_lock().lock() => g,
        _ = token.cancelled() => return Err("Cancelled".into()),
    };
    let id = req.id.clone();

    // 1. Audio → 16 kHz mono WAV.
    emit_progress(app, ProgressEvent { id: id.clone(), stage: "audio", ..Default::default() });
    let wav = work.join("audio.wav");
    normalize_audio(Path::new(&req.path), &wav, token).await?;

    // 2. Model (downloaded on first use) + silence filter.
    let spec: &ModelSpec = req.model.as_deref().and_then(models::spec).filter(|s| s.id != models::VAD.id).unwrap_or_else(|| models::model_for(app, req.quality.as_deref()));
    let (app_d, id_d, model_d) = (app.clone(), id.clone(), spec.id.to_string());
    let model_path = models::ensure_model(app, spec, token, move |d, t| {
        let ev = models::progress_event(&id_d, &model_d, d, t);
        emit_progress(&app_d, ProgressEvent { id: id_d.clone(), stage: "model", percent: ev.percent, downloaded: Some(d), total: t, model: Some(model_d.clone()), ..Default::default() });
    })
    .await?;
    // The VAD model is under 1 MB; if it can't be fetched, transcribe without it.
    let vad = models::ensure_model(app, &models::VAD, token, |_, _| {}).await.ok().and_then(|p| p.to_str().map(str::to_string));
    if token.is_cancelled() {
        return Err("Cancelled".into());
    }

    // 3. Load + transcribe on a blocking thread.
    emit_progress(app, ProgressEvent { id: id.clone(), stage: "loading", model: Some(spec.id.into()), ..Default::default() });
    let samples = {
        let wav = wav.clone();
        tokio::task::spawn_blocking(move || read_wav(&wav)).await.map_err(|e| e.to_string())??
    };
    let duration_ms = samples.len() as i64 * 1000 / 16_000;
    let language = lang_code(req.language.as_deref());
    let allow_gpu = req.gpu.unwrap_or(true);
    let (app_b, token_b, model_b) = (app.clone(), token.clone(), model_path.clone());
    let started = Instant::now();
    let out = tokio::task::spawn_blocking(move || -> Result<(Vec<Segment>, Option<String>, String), String> {
        let attempt = |gpu_ok: bool, vad: Option<String>| -> Result<(Vec<Segment>, Option<String>, String), String> {
            let (ctx, gpu) = load_context(&model_b, gpu_ok)?;
            // No usable GPU device (e.g. Vulkan build on a machine without one) means ggml ran on the CPU.
            let device = if gpu { gpu_label().unwrap_or_else(|| "CPU".into()) } else { "CPU".to_string() };
            emit_progress(&app_b, ProgressEvent { id: id.clone(), stage: "transcribing", percent: Some(0.0), device: Some(device.clone()), ..Default::default() });
            let opts = RunOpts { language, vad };
            let (app_p, id_p, dev_p) = (app_b.clone(), id.clone(), device.clone());
            let on_progress = move |p: i32| emit_progress(&app_p, ProgressEvent { id: id_p.clone(), stage: "transcribing", percent: Some(p as f64), device: Some(dev_p.clone()), ..Default::default() });
            let (app_s, id_s) = (app_b.clone(), id.clone());
            let on_segment = move |seg: Segment| {
                let _ = app_s.emit("transcribe-segment", LiveSegment { id: id_s.clone(), seg });
            };
            run_whisper(&ctx, &samples, &opts, &token_b, on_progress, on_segment).map(|(s, l)| (s, l, device))
        };
        match attempt(allow_gpu, vad.clone()) {
            Ok(r) => Ok(r),
            Err(e) if e == "Cancelled" => Err(e),
            // GPU or VAD trouble mid-run: retry once on the plain CPU path.
            Err(first) => attempt(false, None).map_err(|second| if second == "Cancelled" { second } else { format!("{first}. CPU retry: {second}") }),
        }
    })
    .await
    .map_err(|e| format!("Whisper crashed: {e}"))??;
    let (segments, detected, device) = out;
    Ok(Transcript {
        engine: format!("Built-in Whisper ({})", spec.label),
        device: Some(device),
        model: Some(spec.id.to_string()),
        language: detected,
        srt: to_srt(&segments),
        segments,
        duration_ms: Some(duration_ms),
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

// ------------------------------------------------------------ CLI fallback

#[derive(Clone, Copy, PartialEq)]
pub enum CliEngine {
    WhisperCpp,
    FasterWhisper,
    OpenAi,
}

impl CliEngine {
    fn label(self) -> &'static str {
        match self {
            CliEngine::WhisperCpp => "whisper.cpp CLI",
            CliEngine::FasterWhisper => "faster-whisper CLI",
            CliEngine::OpenAi => "openai-whisper CLI",
        }
    }
}

/// The first local Whisper CLI found, best engine first.
pub fn whisper_cli() -> Option<(CliEngine, PathBuf)> {
    const CANDIDATES: &[(&str, CliEngine)] = &[
        ("whisper-cli", CliEngine::WhisperCpp),
        ("whisper-cpp", CliEngine::WhisperCpp),
        ("whisper.cpp", CliEngine::WhisperCpp),
        ("whisper-ctranslate2", CliEngine::FasterWhisper),
        ("whisper", CliEngine::OpenAi),
    ];
    CANDIDATES.iter().find_map(|(name, engine)| resolve_binary(name).map(|p| (*engine, p)))
}

async fn run_cancellable(mut cmd: tokio::process::Command, token: &CancellationToken) -> Result<(), String> {
    let mut child = cmd.stdout(Stdio::null()).stderr(Stdio::piped()).spawn().map_err(|e| format!("Failed to start: {e}"))?;
    let mut stderr = child.stderr.take();
    let collect = async move {
        let mut buf = Vec::new();
        if let Some(s) = stderr.as_mut() {
            let _ = tokio::io::AsyncReadExt::read_to_end(s, &mut buf).await;
        }
        buf
    };
    tokio::pin!(collect);
    let mut err_bytes = None;
    let status = loop {
        tokio::select! {
            _ = token.cancelled() => {
                kill_tree(&mut child).await;
                return Err("Cancelled".into());
            }
            b = &mut collect, if err_bytes.is_none() => err_bytes = Some(b),
            st = child.wait(), if err_bytes.is_some() => break st.map_err(|e| e.to_string())?,
        }
    };
    if status.success() {
        return Ok(());
    }
    let text = strip_ansi(&String::from_utf8_lossy(&err_bytes.unwrap_or_default()));
    let lines: Vec<String> = text.lines().filter(|l| !l.trim().is_empty()).map(str::to_string).collect();
    Err(if lines.is_empty() { "The command failed".into() } else { tail_lines(&lines, 3) })
}

fn first_srt(dir: &Path) -> Option<PathBuf> {
    std::fs::read_dir(dir).ok()?.flatten().map(|e| e.path()).find(|p| p.extension().and_then(|e| e.to_str()) == Some("srt"))
}

async fn external(app: &AppHandle, req: &TranscribeRequest, token: &CancellationToken, work: &Path, engine: CliEngine, bin: &Path) -> Result<Transcript, String> {
    let lang = lang_code(req.language.as_deref());
    let started = Instant::now();
    emit_progress(app, ProgressEvent { id: req.id.clone(), stage: "transcribing", device: Some(engine.label().into()), ..Default::default() });
    match engine {
        CliEngine::WhisperCpp => {
            // whisper-cli shares the built-in model files.
            let spec = models::model_for(app, req.quality.as_deref());
            let (app_d, id_d) = (app.clone(), req.id.clone());
            let model = models::ensure_model(app, spec, token, move |d, t| {
                let ev = models::progress_event(&id_d, spec.id, d, t);
                emit_progress(&app_d, ProgressEvent { id: id_d.clone(), stage: "model", percent: ev.percent, downloaded: Some(d), total: t, model: Some(spec.id.into()), ..Default::default() });
            })
            .await?;
            let wav = work.join("audio.wav");
            emit_progress(app, ProgressEvent { id: req.id.clone(), stage: "audio", ..Default::default() });
            normalize_audio(Path::new(&req.path), &wav, token).await?;
            emit_progress(app, ProgressEvent { id: req.id.clone(), stage: "transcribing", device: Some(engine.label().into()), ..Default::default() });
            let mut cmd = command(bin);
            cmd.arg("-m")
                .arg(&model)
                .arg("-f")
                .arg(&wav)
                .args(["-osrt", "-t", &threads().to_string(), "-l", lang.unwrap_or("auto"), "-of"])
                .arg(work.join("transcript"));
            run_cancellable(cmd, token).await?;
        }
        CliEngine::FasterWhisper | CliEngine::OpenAi => {
            let mut cmd = command(bin);
            let size = if req.quality.as_deref() == Some("accurate") { "small" } else { "base" };
            cmd.arg(&req.path).args(["--model", size, "--output_format", "srt", "--output_dir"]).arg(work);
            if engine == CliEngine::OpenAi {
                cmd.args(["--fp16", "False"]);
            } else {
                let gpu = resolve_binary("nvidia-smi").is_some();
                cmd.args(["--vad_filter", "True", "--compute_type", if gpu { "float16" } else { "int8" }, "--device", if gpu { "cuda" } else { "cpu" }]);
            }
            if let Some(l) = lang {
                cmd.args(["--language", l]);
            }
            run_cancellable(cmd, token).await?;
        }
    }
    let srt_path = first_srt(work).ok_or("Whisper finished without writing a transcript")?;
    let srt = tokio::fs::read_to_string(&srt_path).await.map_err(|e| e.to_string())?;
    Ok(Transcript {
        engine: engine.label().to_string(),
        device: None,
        model: None,
        language: lang.map(str::to_string),
        srt,
        segments: Vec::new(),
        duration_ms: None,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}

// ------------------------------------------------------------ commands

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscribeRequest {
    id: String,
    path: String,
    /// Model id from the catalog; default: the model selected for `quality`.
    model: Option<String>,
    /// "en", "hi" or None/"auto" for auto-detect.
    language: Option<String>,
    /// "fast" | "accurate".
    quality: Option<String>,
    /// "builtin" (default) or "cli" (external Whisper, from Settings).
    engine: Option<String>,
    /// Allow the GPU (default true).
    gpu: Option<bool>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Transcript {
    engine: String,
    device: Option<String>,
    model: Option<String>,
    /// Detected (or requested) language code.
    language: Option<String>,
    srt: String,
    /// Empty for the CLI engines (parse `srt` instead).
    segments: Vec<Segment>,
    duration_ms: Option<i64>,
    elapsed_ms: u64,
}

/// Offline speech-to-text. Progress: `transcribe-progress`; live segments:
/// `transcribe-segment`; cancel with `cancel_job(id)`.
#[tauri::command]
pub async fn transcribe_media(app: AppHandle, jobs: State<'_, Jobs>, req: TranscribeRequest) -> Result<Transcript, String> {
    if !Path::new(&req.path).is_file() {
        return Err("Media file not found. It may have been moved or deleted.".into());
    }
    let work = work_root().join(safe_id(&req.id)?);
    let _ = tokio::fs::remove_dir_all(&work).await;
    tokio::fs::create_dir_all(&work).await.map_err(|e| e.to_string())?;
    let token = jobs.register(&req.id)?;

    let want_cli = req.engine.as_deref() == Some("cli");
    let cli = whisper_cli();
    let result = match (want_cli, cpu_unsupported(), cli) {
        (true, _, Some((engine, bin))) => external(&app, &req, &token, &work, engine, &bin).await,
        (true, _, None) => Err("External Whisper is selected in Settings but no whisper-cli / whisper-ctranslate2 / whisper was found. Switch Settings → Transcription back to Built-in.".into()),
        // This CPU can't run the built-in engine: use the external CLI instead.
        (false, Some(_), Some((engine, bin))) => external(&app, &req, &token, &work, engine, &bin).await,
        (false, Some(why), None) => Err(format!("{why}. Install whisper.cpp or faster-whisper and choose External in Settings → Transcription.")),
        (false, None, _) => builtin(&app, &req, &token, &work).await,
    };
    jobs.finish(&req.id);
    let _ = tokio::fs::remove_dir_all(&work).await;
    result
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CliInfo {
    engine: &'static str,
    binary: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperStatus {
    /// The embedded engine is usable on this machine.
    builtin: bool,
    builtin_error: Option<String>,
    whisper_cpp: &'static str,
    /// GPU backend compiled into this build ("Metal", "Vulkan", "CUDA").
    gpu_backend: Option<&'static str>,
    gpu_device: Option<String>,
    cli: Option<CliInfo>,
    models: Vec<models::ModelInfo>,
    vad_installed: bool,
    selection: models::Selection,
    models_dir: String,
    ffmpeg: bool,
}

#[tauri::command]
pub async fn whisper_status(app: AppHandle) -> Result<WhisperStatus, String> {
    let (dir, list, vad) = models::list(&app)?;
    let unsupported = cpu_unsupported();
    let cli = tokio::task::spawn_blocking(whisper_cli).await.ok().flatten();
    Ok(WhisperStatus {
        builtin: unsupported.is_none(),
        builtin_error: unsupported,
        whisper_cpp: whisper_rs::WHISPER_CPP_VERSION,
        gpu_backend: gpu_backend(),
        gpu_device: if cfg!(feature = "gpu-vulkan") { tokio::task::spawn_blocking(gpu_label).await.ok().flatten() } else { gpu_label() },
        cli: cli.map(|(e, p)| CliInfo { engine: e.label(), binary: p.to_string_lossy().into_owned() }),
        models: list,
        vad_installed: vad,
        selection: models::read_selection(&app),
        models_dir: dir.to_string_lossy().into_owned(),
        ffmpeg: resolve_binary("ffmpeg").is_some(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn srt_format() {
        let s = vec![Segment { start_ms: 0, end_ms: 1500, text: "Hello".into() }, Segment { start_ms: 3_723_004, end_ms: 3_725_000, text: "नमस्ते".into() }];
        assert_eq!(to_srt(&s), "1\n00:00:00,000 --> 00:00:01,500\nHello\n\n2\n01:02:03,004 --> 01:02:05,000\nनमस्ते\n");
    }

    #[test]
    fn languages() {
        assert_eq!(lang_code(Some("hi")), Some("hi"));
        assert_eq!(lang_code(Some("auto")), None);
        assert_eq!(lang_code(Some("fr; rm -rf")), None);
    }

    #[test]
    fn audio_errors_are_actionable() {
        assert!(audio_error("Stream map '0:a:0' matches no streams.").contains("no audio track"));
        assert!(audio_error("Failed to set value '0:a:0' for option 'map': Invalid argument").contains("no audio track"));
    }

    /// End-to-end engine run: ffmpeg → 16 kHz WAV → whisper.cpp with progress,
    /// live segments and Cancel. Needs a GGML model:
    /// `MK_WHISPER_MODEL=/path/ggml-base.bin cargo test --lib engine_e2e -- --nocapture`
    /// (optionally MK_WHISPER_AUDIO=speech file, MK_WHISPER_VAD=silero model).
    #[tokio::test]
    async fn engine_e2e() {
        let Ok(model) = std::env::var("MK_WHISPER_MODEL") else {
            eprintln!("MK_WHISPER_MODEL not set; skipping");
            return;
        };
        let dir = std::env::temp_dir().join("mk-toolbox-test-e2e");
        let _ = std::fs::create_dir_all(&dir);
        let input = match std::env::var("MK_WHISPER_AUDIO") {
            Ok(p) => PathBuf::from(p),
            Err(_) => {
                let p = dir.join("tone.mp4");
                command(ffmpeg().unwrap()).args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=300:duration=4", "-y"]).arg(&p).status().await.unwrap();
                p
            }
        };
        let wav = dir.join("audio.wav");
        normalize_audio(&input, &wav, &CancellationToken::new()).await.unwrap();
        let samples = read_wav(&wav).unwrap();
        let t0 = Instant::now();
        let (ctx, gpu) = load_context(Path::new(&model), true).unwrap();
        eprintln!("model loaded in {:?} (gpu: {gpu})", t0.elapsed());

        let progress = Arc::new(Mutex::new(Vec::<i32>::new()));
        let live = Arc::new(Mutex::new(Vec::<Segment>::new()));
        let (p2, l2) = (progress.clone(), live.clone());
        let opts = RunOpts { language: std::env::var("MK_WHISPER_LANG").ok().and_then(|l| lang_code(Some(&l))), vad: std::env::var("MK_WHISPER_VAD").ok() };
        let t1 = Instant::now();
        let (segments, lang) = run_whisper(&ctx, &samples, &opts, &CancellationToken::new(), move |p| p2.lock().unwrap().push(p), move |s| l2.lock().unwrap().push(s)).unwrap();
        let progress = progress.lock().unwrap().clone();
        eprintln!("transcribed {:.1}s of audio in {:?}; language {lang:?}", samples.len() as f64 / 16000.0, t1.elapsed());
        eprintln!("progress events: {progress:?}");
        eprintln!("live segments: {}", live.lock().unwrap().len());
        eprintln!("SRT:\n{}", to_srt(&segments));
        assert!(!progress.is_empty() && progress.windows(2).all(|w| w[0] <= w[1]), "progress must be monotonic");
        assert_eq!(*live.lock().unwrap(), segments, "live segments must match the final result");
        if std::env::var("MK_WHISPER_EXPECT_TEXT").is_ok() {
            assert!(!segments.is_empty() && segments.iter().all(|s| s.end_ms >= s.start_ms));
        }

        // Cancel: an already-cancelled token stops the run and reports "Cancelled".
        let token = CancellationToken::new();
        token.cancel();
        let err = run_whisper(&ctx, &samples, &opts, &token, |_| {}, |_| {}).unwrap_err();
        assert_eq!(err, "Cancelled");
    }

    /// Generates a tone + silence clip with ffmpeg, normalizes it and checks the WAV.
    #[tokio::test]
    async fn normalizes_to_16k_mono() {
        if resolve_binary("ffmpeg").is_none() {
            return;
        }
        let dir = std::env::temp_dir().join("mk-toolbox-test-norm");
        let _ = std::fs::create_dir_all(&dir);
        let src = dir.join("in.mp4");
        let ok = command(ffmpeg().unwrap())
            .args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=440:duration=2:sample_rate=44100", "-f", "lavfi", "-i", "color=c=black:s=64x64:d=2", "-ac", "2", "-shortest", "-y"])
            .arg(&src)
            .status()
            .await
            .unwrap()
            .success();
        assert!(ok);
        let wav = dir.join("out.wav");
        normalize_audio(&src, &wav, &CancellationToken::new()).await.unwrap();
        let samples = read_wav(&wav).unwrap();
        assert!((samples.len() as i64 - 32_000).abs() < 1_000, "{}", samples.len());

        // A video with no audio track gives the friendly error.
        let silent = dir.join("silent.mp4");
        command(ffmpeg().unwrap()).args(["-hide_banner", "-loglevel", "error", "-f", "lavfi", "-i", "color=c=black:s=64x64:d=1", "-y"]).arg(&silent).status().await.unwrap();
        let err = normalize_audio(&silent, &dir.join("x.wav"), &CancellationToken::new()).await.unwrap_err();
        assert!(err.contains("no audio track"), "{err}");
    }
}
