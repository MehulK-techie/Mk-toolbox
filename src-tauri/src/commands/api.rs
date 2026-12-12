//! CORS-free HTTP client for the API Lab. Requests are made from Rust, so the
//! webview's same-origin policy does not apply.

use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

const MAX_BODY: usize = 25 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpRequest {
    method: String,
    url: String,
    #[serde(default)]
    headers: Vec<(String, String)>,
    body: Option<String>,
    timeout_ms: Option<u64>,
    #[serde(default = "yes")]
    follow_redirects: bool,
}

fn yes() -> bool {
    true
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpResponse {
    status: u16,
    status_text: String,
    http_version: String,
    url: String,
    headers: Vec<(String, String)>,
    body: String,
    binary: bool,
    truncated: bool,
    size: usize,
    /// Time to response headers (server latency).
    ttfb_ms: f64,
    /// Total time including the body download.
    time_ms: f64,
}

#[tauri::command]
pub async fn http_request(req: HttpRequest) -> Result<HttpResponse, String> {
    let method = reqwest::Method::from_bytes(req.method.trim().to_uppercase().as_bytes()).map_err(|_| format!("Invalid method {}", req.method))?;
    let url = reqwest::Url::parse(req.url.trim()).map_err(|e| format!("Invalid URL: {e}"))?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("Only http:// and https:// URLs are supported".into());
    }

    let client = reqwest::Client::builder()
        .user_agent(concat!("MK-Toolbox-API-Lab/", env!("CARGO_PKG_VERSION")))
        .redirect(if req.follow_redirects { reqwest::redirect::Policy::limited(10) } else { reqwest::redirect::Policy::none() })
        .timeout(Duration::from_millis(req.timeout_ms.unwrap_or(30_000).clamp(1_000, 300_000)))
        .build()
        .map_err(|e| e.to_string())?;

    let mut builder = client.request(method, url);
    for (k, v) in req.headers.iter().filter(|(k, _)| !k.trim().is_empty()) {
        builder = builder.header(k.trim(), v);
    }
    if let Some(body) = req.body.filter(|b| !b.is_empty()) {
        builder = builder.body(body);
    }

    let started = Instant::now();
    let res = builder.send().await.map_err(describe)?;
    let ttfb_ms = started.elapsed().as_secs_f64() * 1000.0;
    let status = res.status();
    let http_version = format!("{:?}", res.version());
    let final_url = res.url().to_string();
    let headers = res
        .headers()
        .iter()
        .map(|(k, v)| (k.to_string(), String::from_utf8_lossy(v.as_bytes()).into_owned()))
        .collect();
    let bytes = res.bytes().await.map_err(describe)?;
    let time_ms = started.elapsed().as_secs_f64() * 1000.0;

    let size = bytes.len();
    let truncated = size > MAX_BODY;
    let slice = &bytes[..size.min(MAX_BODY)];
    let (body, binary) = match std::str::from_utf8(slice) {
        Ok(s) => (s.to_string(), false),
        Err(e) if truncated && e.error_len().is_none() => (String::from_utf8_lossy(slice).into_owned(), false),
        Err(_) => (format!("<binary response: {size} bytes>"), true),
    };

    Ok(HttpResponse {
        status: status.as_u16(),
        status_text: status.canonical_reason().unwrap_or("").to_string(),
        http_version,
        url: final_url,
        headers,
        body,
        binary,
        truncated,
        size,
        ttfb_ms,
        time_ms,
    })
}

fn describe(e: reqwest::Error) -> String {
    if e.is_timeout() {
        "Request timed out".into()
    } else if e.is_connect() {
        format!("Could not connect: {e}")
    } else {
        // Include the source chain (DNS / TLS details are in there).
        let mut msg = e.to_string();
        let mut src = std::error::Error::source(&e);
        while let Some(s) = src {
            msg.push_str(&format!(": {s}"));
            src = s.source();
        }
        msg
    }
}
