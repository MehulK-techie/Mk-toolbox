//! CORS-free HTTP client for the API Tester. Requests are made from Rust, so
//! the webview's same-origin policy does not apply; `net` decides what is
//! reachable instead.

use std::time::{Duration, Instant};

use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use serde::{Deserialize, Serialize};
use tauri::State;

use super::jobs::Jobs;
use super::net;

const MAX_BODY: usize = 25 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HttpRequest {
    id: String,
    method: String,
    url: String,
    #[serde(default)]
    headers: Vec<(String, String)>,
    body: Option<String>,
    timeout_ms: Option<u64>,
    #[serde(default = "yes")]
    follow_redirects: bool,
    /// Loopback and LAN targets for requests that didn't start there.
    #[serde(default)]
    allow_private: bool,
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
pub async fn http_request(jobs: State<'_, Jobs>, req: HttpRequest) -> Result<HttpResponse, String> {
    let job = jobs.register(&req.id)?;
    tokio::select! {
        r = run(req) => r,
        _ = job.token.cancelled() => Err("Cancelled".into()),
    }
}

async fn run(req: HttpRequest) -> Result<HttpResponse, String> {
    let method = reqwest::Method::from_bytes(req.method.trim().to_uppercase().as_bytes()).map_err(|_| format!("Invalid method {}", req.method))?;
    let url = reqwest::Url::parse(req.url.trim()).map_err(|e| format!("Invalid URL: {e}"))?;
    let mut headers = HeaderMap::new();
    for (k, v) in req.headers.iter().filter(|(k, _)| !k.trim().is_empty()) {
        let name = HeaderName::from_bytes(k.trim().as_bytes()).map_err(|_| format!("Invalid header name: {k}"))?;
        let value = HeaderValue::from_str(v).map_err(|_| format!("The value of the {name} header contains characters that aren't allowed"))?;
        headers.append(name, value);
    }
    // Typing a local address is itself the permission to reach local addresses.
    let allow_private = req.allow_private || net::is_local_target(&url);

    let started = Instant::now();
    let res = net::send(net::Call {
        method,
        url,
        headers,
        body: req.body.filter(|b| !b.is_empty()).map(String::into_bytes),
        timeout: Duration::from_millis(req.timeout_ms.unwrap_or(30_000).clamp(1_000, 300_000)),
        follow_redirects: req.follow_redirects,
        allow_private,
        user_agent: concat!("MK-Toolbox-API-Tester/", env!("CARGO_PKG_VERSION")),
    })
    .await?;
    let ttfb_ms = started.elapsed().as_secs_f64() * 1000.0;
    let status = res.status();
    let http_version = format!("{:?}", res.version());
    let final_url = res.url().to_string();
    let headers = res.headers().iter().map(|(k, v)| (k.to_string(), String::from_utf8_lossy(v.as_bytes()).into_owned())).collect();
    let (bytes, truncated) = net::read_capped(res, MAX_BODY).await?;
    let time_ms = started.elapsed().as_secs_f64() * 1000.0;

    let size = bytes.len();
    let (body, binary) = match std::str::from_utf8(&bytes) {
        Ok(s) => (s.to_string(), false),
        // Cut in the middle of a character: still text.
        Err(e) if truncated && e.error_len().is_none() => (String::from_utf8_lossy(&bytes).into_owned(), false),
        Err(_) => (format!("<binary response: {size} bytes>"), true),
    };

    Ok(HttpResponse { status: status.as_u16(), status_text: status.canonical_reason().unwrap_or("").to_string(), http_version, url: final_url, headers, body, binary, truncated, size, ttfb_ms, time_ms })
}
