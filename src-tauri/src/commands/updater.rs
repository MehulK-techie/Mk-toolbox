//! Desktop updates, driven entirely from Rust. The webview can only say
//! "check" and "install what you found": it never supplies a version, URL,
//! comparator or downgrade flag.
//!
//! - the update must be strictly newer than the running version;
//! - the package signature must verify against the built-in public key;
//! - `requireSignedVersion` (tauri.conf.json) ties the announced version to the
//!   signature, so a tampered manifest can't relabel an old release as new.

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Update, UpdaterExt};

use super::diag;
use super::jobs::Jobs;

#[derive(Default)]
pub struct Found(Mutex<Option<Update>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    version: String,
    notes: Option<String>,
    /// The release carries a signature this build can verify.
    signed: bool,
}

#[derive(Serialize, Clone)]
struct Progress {
    done: u64,
    total: Option<u64>,
}

fn parse(v: &str) -> Option<semver::Version> {
    semver::Version::parse(v.trim().trim_start_matches('v')).ok()
}

/// Strictly monotonic: equal, older and unparsable versions are not updates.
pub fn is_newer(remote: &str, current: &str) -> bool {
    matches!((parse(remote), parse(current)), (Some(r), Some(c)) if r > c)
}

#[tauri::command]
pub async fn update_check(app: AppHandle, found: State<'_, Found>) -> Result<Option<UpdateInfo>, String> {
    let updater = app.updater_builder().timeout(Duration::from_secs(15)).version_comparator(|current, release| release.version > current).build().map_err(|e| e.to_string())?;
    let update = updater.check().await.map_err(|e| e.to_string())?;
    let info = update.as_ref().filter(|u| is_newer(&u.version, &u.current_version)).map(|u| UpdateInfo {
        version: u.version.trim_start_matches('v').to_string(),
        notes: u.body.clone().map(|b| b.chars().take(4000).collect()),
        signed: !u.signature.trim().is_empty() && u.raw_json.get("signed").and_then(|v| v.as_bool()) != Some(false) && has_pubkey(&app),
    });
    *found.0.lock().unwrap_or_else(|e| e.into_inner()) = if info.is_some() { update } else { None };
    Ok(info)
}

fn has_pubkey(app: &AppHandle) -> bool {
    app.config().plugins.0.get("updater").and_then(|u| u.get("pubkey")).and_then(|k| k.as_str()).is_some_and(|k| !k.is_empty())
}

#[tauri::command]
pub async fn update_install(app: AppHandle, found: State<'_, Found>, jobs: State<'_, Jobs>) -> Result<(), String> {
    let mut update = found.0.lock().unwrap_or_else(|e| e.into_inner()).clone().ok_or("Check for updates first")?;
    if !is_newer(&update.version, env!("CARGO_PKG_VERSION")) {
        return Err("That release is not newer than this version".into());
    }
    if update.download_url.scheme() != "https" {
        return Err("The update is not offered over a secure connection".into());
    }
    update.timeout = Some(Duration::from_secs(30 * 60));
    let mut done = 0u64;
    let handle = app.clone();
    let bytes = update
        .download(
            move |n, total| {
                done += n as u64;
                let _ = handle.emit("update-progress", Progress { done, total });
            },
            || {},
        )
        .await
        .map_err(|e| {
            diag::error("updater", &format!("download or verification failed: {e}"));
            format!("The update could not be downloaded and verified: {e}")
        })?;
    // Verified. Let running jobs clean up before the app is replaced.
    jobs.shutdown(Duration::from_secs(5)).await;
    diag::info("updater", &format!("installing {}", update.version));
    update.install(bytes).map_err(|e| e.to_string())?;
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::is_newer;

    #[test]
    fn versions_only_go_up() {
        assert!(is_newer("3.0.1", "3.0.0") && is_newer("v3.10.0", "3.9.9") && is_newer("3.0.0", "3.0.0-beta.1"));
        for (r, c) in [("3.0.0", "3.0.0"), ("2.9.9", "3.0.0"), ("3.0.0-rc.1", "3.0.0"), ("garbage", "3.0.0"), ("", "3.0.0"), ("99", "3.0.0")] {
            assert!(!is_newer(r, c), "{r} vs {c}");
        }
    }

    #[test]
    fn config_requires_signed_versions_and_forbids_downgrades() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        let u = &conf["plugins"]["updater"];
        assert_eq!(u["requireSignedVersion"], true);
        assert!(u.get("allowDowngrades").is_none_or(|v| v == false));
        assert!(u["endpoints"].as_array().unwrap().iter().all(|e| e.as_str().unwrap().starts_with("https://")));
    }
}
