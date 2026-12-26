//! One outbound HTTP path for everything the webview can trigger (API Tester,
//! thumbnails). Every hop, including redirects and the address DNS returns,
//! is checked before a connection is made.

use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use reqwest::header::{HeaderMap, HeaderName, LOCATION};
use reqwest::{Client, Method, Response, StatusCode, Url};

const MAX_REDIRECTS: usize = 10;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Zone {
    Public,
    /// Loopback, RFC 1918, CGNAT, link-local, ULA.
    Private,
    /// Cloud metadata endpoints: never reachable from the app.
    Metadata,
    /// Unspecified, multicast, broadcast, reserved.
    Invalid,
}

fn zone_v4(ip: Ipv4Addr) -> Zone {
    let [a, b, c, d] = ip.octets();
    if (a, b, c, d) == (169, 254, 169, 254) || (a, b, c, d) == (169, 254, 170, 2) || (a, b, c, d) == (100, 100, 100, 200) {
        return Zone::Metadata;
    }
    if a == 0 || ip.is_multicast() || ip.is_broadcast() || a >= 240 {
        return Zone::Invalid;
    }
    if ip.is_loopback() || ip.is_private() || ip.is_link_local() || (a == 100 && (64..128).contains(&b)) || (a == 192 && b == 0 && c == 0) || (a == 198 && (b == 18 || b == 19)) {
        return Zone::Private;
    }
    Zone::Public
}

pub fn zone(ip: IpAddr) -> Zone {
    match ip {
        IpAddr::V4(v4) => zone_v4(v4),
        IpAddr::V6(v6) => {
            let s = v6.segments();
            // Addresses that embed an IPv4 one: ::ffff:a.b.c.d, 64:ff9b::a.b.c.d, 2002:a.b.c.d::
            let embedded = |hi: u16, lo: u16| Ipv4Addr::new((hi >> 8) as u8, hi as u8, (lo >> 8) as u8, lo as u8);
            if let Some(v4) = v6.to_ipv4_mapped() {
                return zone_v4(v4);
            }
            if s[0] == 0x64 && s[1] == 0xff9b {
                return zone_v4(embedded(s[6], s[7]));
            }
            if s[0] == 0x2002 {
                return zone_v4(embedded(s[1], s[2]));
            }
            if s == [0xfd00, 0xec2, 0, 0, 0, 0, 0, 0x254] {
                return Zone::Metadata;
            }
            if v6.is_unspecified() || v6.is_multicast() {
                return Zone::Invalid;
            }
            if v6.is_loopback() || (s[0] & 0xfe00) == 0xfc00 || (s[0] & 0xffc0) == 0xfe80 {
                return Zone::Private;
            }
            Zone::Public
        }
    }
}

const METADATA_HOSTS: &[&str] = &["metadata.google.internal", "metadata.goog", "metadata", "instance-data", "instance-data.ec2.internal"];

fn allowed(ip: IpAddr, allow_private: bool) -> Result<(), String> {
    match zone(ip) {
        Zone::Public => Ok(()),
        Zone::Private if allow_private => Ok(()),
        Zone::Private => Err(format!("Blocked: {ip} is on your local network. Turn on \"Allow local network\" to send requests there.")),
        Zone::Metadata => Err(format!("Blocked: {ip} is a cloud metadata address, which can expose credentials.")),
        Zone::Invalid => Err(format!("Blocked: {ip} is not a usable address.")),
    }
}

/// Scheme and literal-host checks (names are checked again after DNS).
pub fn check_url(url: &Url, allow_private: bool) -> Result<(), String> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err("Only http:// and https:// URLs are supported".into());
    }
    let host = url.host_str().ok_or("The URL has no host")?.trim_end_matches('.').to_ascii_lowercase();
    if METADATA_HOSTS.contains(&host.as_str()) {
        return Err("Blocked: that is a cloud metadata address, which can expose credentials.".into());
    }
    if let Ok(ip) = host.trim_matches(['[', ']']).parse::<IpAddr>() {
        return allowed(ip, allow_private);
    }
    if (host == "localhost" || host.ends_with(".localhost")) && !allow_private {
        return allowed(IpAddr::V4(Ipv4Addr::LOCALHOST), false);
    }
    Ok(())
}

/// Did the person themselves type a local address?
pub fn is_local_target(url: &Url) -> bool {
    let Some(host) = url.host_str() else { return false };
    let host = host.trim_end_matches('.').to_ascii_lowercase();
    host == "localhost" || host.ends_with(".localhost") || host.trim_matches(['[', ']']).parse::<IpAddr>().is_ok_and(|ip| zone(ip) == Zone::Private)
}

/// Resolver that refuses names pointing at blocked addresses. The connection
/// uses exactly the addresses checked here, so DNS rebinding has no window.
struct Guarded {
    allow_private: bool,
}

impl Resolve for Guarded {
    fn resolve(&self, name: Name) -> Resolving {
        let allow = self.allow_private;
        Box::pin(async move {
            let found: Vec<SocketAddr> = tokio::net::lookup_host((name.as_str(), 0)).await?.collect();
            let mut blocked = None;
            let ok: Vec<SocketAddr> = found
                .into_iter()
                .filter(|a| match allowed(a.ip(), allow) {
                    Ok(()) => true,
                    Err(e) => {
                        blocked = Some(e);
                        false
                    }
                })
                .collect();
            if ok.is_empty() {
                return Err(blocked.unwrap_or_else(|| "The address could not be found".into()).into());
            }
            Ok(Box::new(ok.into_iter()) as Addrs)
        })
    }
}

fn client(allow_private: bool, timeout: Duration, user_agent: &str) -> Result<Client, String> {
    let b = Client::builder()
        .user_agent(user_agent)
        .redirect(reqwest::redirect::Policy::none()) // followed by hand below
        .dns_resolver(Arc::new(Guarded { allow_private }))
        .connect_timeout(Duration::from_secs(15).min(timeout))
        .timeout(timeout);
    #[cfg(test)]
    let b = b.no_proxy();
    b.build().map_err(|e| e.to_string())
}

/// Headers that must not follow a redirect to another site.
fn is_credential(name: &HeaderName) -> bool {
    let n = name.as_str();
    ["authorization", "cookie", "proxy-authorization"].contains(&n) || ["token", "secret", "api-key", "apikey", "password", "session", "auth"].iter().any(|k| n.contains(k))
}

pub struct Call {
    pub method: Method,
    pub url: Url,
    pub headers: HeaderMap,
    pub body: Option<Vec<u8>>,
    pub timeout: Duration,
    pub follow_redirects: bool,
    pub allow_private: bool,
    pub user_agent: &'static str,
}

/// Send a request, re-validating every redirect target.
pub async fn send(call: Call) -> Result<Response, String> {
    let Call { mut method, mut url, mut headers, mut body, timeout, follow_redirects, allow_private, user_agent } = call;
    let client = client(allow_private, timeout, user_agent)?;
    for _ in 0..=MAX_REDIRECTS {
        check_url(&url, allow_private)?;
        let mut req = client.request(method.clone(), url.clone()).headers(headers.clone());
        if let Some(b) = &body {
            req = req.body(b.clone());
        }
        let res = req.send().await.map_err(|e| describe(&e))?;
        let status = res.status();
        let next = match res.headers().get(LOCATION).and_then(|l| l.to_str().ok()) {
            Some(l) if follow_redirects && matches!(status.as_u16(), 301 | 302 | 303 | 307 | 308) => url.join(l).map_err(|_| format!("The server redirected to an invalid address: {l}"))?,
            _ => return Ok(res),
        };
        check_url(&next, allow_private).map_err(|e| format!("Redirect refused. {e}"))?;
        if url.scheme() == "https" && next.scheme() == "http" {
            return Err("Redirect refused: the server tried to move a secure (https) request to plain http.".into());
        }
        if next.origin() != url.origin() {
            let drop: Vec<HeaderName> = headers.keys().filter(|k| is_credential(k)).cloned().collect();
            for k in drop {
                headers.remove(k);
            }
        }
        // Same rules as browsers: 303, and POST after 301/302, become GET.
        if status == StatusCode::SEE_OTHER && method != Method::HEAD || matches!(status.as_u16(), 301 | 302) && method == Method::POST {
            method = Method::GET;
            body = None;
            headers.remove(reqwest::header::CONTENT_TYPE);
            headers.remove(reqwest::header::CONTENT_LENGTH);
        }
        url = next;
    }
    Err(format!("Stopped after {MAX_REDIRECTS} redirects"))
}

/// Read at most `max` bytes. Returns (bytes, truncated).
pub async fn read_capped(mut res: Response, max: usize) -> Result<(Vec<u8>, bool), String> {
    let mut out = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|e| describe(&e))? {
        let room = max - out.len();
        if chunk.len() > room {
            out.extend_from_slice(&chunk[..room]);
            return Ok((out, true));
        }
        out.extend_from_slice(&chunk);
    }
    Ok((out, false))
}

/// The most specific reason in an error chain (DNS / TLS details sit at the end).
pub fn describe(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        return "The request timed out".into();
    }
    let mut last = e.to_string();
    let mut src = std::error::Error::source(e);
    while let Some(s) = src {
        last = s.to_string();
        if last.starts_with("Blocked:") {
            return last;
        }
        src = s.source();
    }
    if e.is_connect() { format!("Could not connect: {last}") } else { last }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// Tiny HTTP server: answers every request with `reply(request_text)`.
    pub async fn serve(reply: impl Fn(&str) -> String + Send + Sync + 'static) -> u16 {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = l.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = l.accept().await {
                let mut buf = vec![0; 8192];
                let n = s.read(&mut buf).await.unwrap_or(0);
                let _ = s.write_all(reply(&String::from_utf8_lossy(&buf[..n])).as_bytes()).await;
            }
        });
        port
    }

    fn get(url: &str, allow_private: bool) -> Call {
        Call { method: Method::GET, url: Url::parse(url).unwrap(), headers: HeaderMap::new(), body: None, timeout: Duration::from_secs(5), follow_redirects: true, allow_private, user_agent: "test" }
    }

    #[test]
    fn zones() {
        let z = |s: &str| zone(s.parse().unwrap());
        for ip in ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.1", "192.168.1.1", "169.254.1.1", "100.64.0.1", "::1", "fd12::1", "fe80::1", "::ffff:127.0.0.1", "64:ff9b::7f00:1", "2002:7f00:1::"] {
            assert_eq!(z(ip), Zone::Private, "{ip}");
        }
        for ip in ["169.254.169.254", "::ffff:169.254.169.254", "fd00:ec2::254", "100.100.100.200"] {
            assert_eq!(z(ip), Zone::Metadata, "{ip}");
        }
        for ip in ["0.0.0.0", "255.255.255.255", "224.0.0.1", "::"] {
            assert_eq!(z(ip), Zone::Invalid, "{ip}");
        }
        for ip in ["1.1.1.1", "172.32.0.1", "2606:4700::1111"] {
            assert_eq!(z(ip), Zone::Public, "{ip}");
        }
    }

    #[test]
    fn url_tricks_are_blocked() {
        // Decimal, hex, octal and short forms are normalised by the URL parser first.
        for u in ["http://127.0.0.1/", "http://2130706433/", "http://0x7f.1/", "http://017700000001/", "http://localhost/", "http://a.localhost/", "http://[::1]/", "http://[::ffff:10.0.0.1]/", "http://192.168.0.1:8080/", "http://user@127.0.0.1/"] {
            assert!(check_url(&Url::parse(u).unwrap(), false).is_err(), "{u}");
        }
        for u in ["http://169.254.169.254/latest/meta-data/", "http://metadata.google.internal/", "http://metadata.google.internal./"] {
            assert!(check_url(&Url::parse(u).unwrap(), true).is_err(), "{u} stays blocked even with local access on");
        }
        for u in ["file:///etc/passwd", "ftp://example.com/", "gopher://x/"] {
            assert!(check_url(&Url::parse(u).unwrap(), true).is_err(), "{u}");
        }
        assert!(check_url(&Url::parse("https://example.com/").unwrap(), false).is_ok());
    }

    #[tokio::test]
    async fn names_that_resolve_to_local_addresses_are_blocked() {
        let url = "http://localhost/"; // straight to the resolver, past the literal checks
        let err = client(false, Duration::from_secs(5), "t").unwrap().get(url).send().await.unwrap_err();
        assert!(describe(&err).starts_with("Blocked:"), "{}", describe(&err));
    }

    #[tokio::test]
    async fn redirect_to_metadata_is_refused() {
        let port = serve(|_| "HTTP/1.1 302 Found\r\nLocation: http://169.254.169.254/latest/meta-data/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into()).await;
        let err = send(get(&format!("http://127.0.0.1:{port}/"), true)).await.unwrap_err();
        assert!(err.contains("Redirect refused") && err.contains("metadata"), "{err}");
    }

    /// A public first hop can't be hosted in a test, so the per-hop check is
    /// exercised with the exact policy a public request runs under.
    #[tokio::test]
    async fn redirect_to_loopback_is_refused_for_public_requests() {
        for target in ["http://127.0.0.1/admin", "http://localhost:8080/", "http://[::1]/", "http://10.0.0.5/", "//127.0.0.1/x"] {
            let next = Url::parse("https://example.com/start").unwrap().join(target).unwrap();
            assert!(check_url(&next, false).is_err(), "{target}");
        }
        assert!(send(get("http://127.0.0.1:9/", false)).await.unwrap_err().starts_with("Blocked:"));
    }

    #[tokio::test]
    async fn credentials_do_not_follow_cross_site_redirects() {
        let b = serve(|r| {
            let r = r.to_ascii_lowercase();
            let leaked = r.contains("s3cret");
            let kept = r.contains("x-plain: ok");
            let body = format!("leaked={leaked} kept={kept}");
            format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
        })
        .await;
        let a = serve(move |_| format!("HTTP/1.1 307 T\r\nLocation: http://127.0.0.1:{b}/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")).await;
        let mut c = get(&format!("http://127.0.0.1:{a}/"), true);
        for h in ["authorization", "cookie", "x-api-key", "x-auth-token"] {
            c.headers.insert(HeaderName::from_static(h), "s3cret".parse().unwrap());
        }
        c.headers.insert(HeaderName::from_static("x-plain"), "ok".parse().unwrap());
        let (body, _) = read_capped(send(c).await.unwrap(), 1000).await.unwrap();
        assert_eq!(String::from_utf8(body).unwrap(), "leaked=false kept=true");
    }

    #[tokio::test]
    async fn redirect_loops_and_huge_bodies_are_bounded() {
        let port = serve(|_| "HTTP/1.1 302 F\r\nLocation: /again\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".into()).await;
        assert!(send(get(&format!("http://127.0.0.1:{port}/"), true)).await.unwrap_err().contains("redirects"));
        let port = serve(|_| format!("HTTP/1.1 200 OK\r\nContent-Length: 5000\r\nConnection: close\r\n\r\n{}", "x".repeat(5000))).await;
        let (body, cut) = read_capped(send(get(&format!("http://127.0.0.1:{port}/"), true)).await.unwrap(), 100).await.unwrap();
        assert!(cut && body.len() == 100);
    }
}
