mod commands;

use std::time::Duration;

use commands::{api, diag, ffmpeg, files, guard, jobs, media, ocr, reel, store, system, transcribe, updater, whisper_models};
use tauri::{Manager, RunEvent};

/// Pages the window may show: the bundled app, or the dev server in debug builds.
fn is_app_url(url: &tauri::Url) -> bool {
    match (url.scheme(), url.host_str()) {
        ("tauri", Some("localhost")) => true,
        ("http" | "https", Some("tauri.localhost")) => true, // Windows and Android
        ("http", Some("localhost" | "127.0.0.1")) => cfg!(debug_assertions) && url.port() == Some(1420),
        ("about", _) => url.as_str() == "about:blank",
        _ => false,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();

    // First plugin on purpose: a second launch only focuses the running window.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| focus(app)));

    let builder = builder
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("navigation-guard")
                .on_navigation(|_, url| {
                    let ok = is_app_url(url);
                    if !ok {
                        diag::warn("navigation", &format!("blocked a page change to {}", url.scheme()));
                    }
                    ok
                })
                .build(),
        );

    // In-app updates (desktop only; Android updates ship as a new APK).
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build()).manage(updater::Found::default());

    let app = builder
        .manage(jobs::Jobs::default())
        .manage(guard::Grants::default())
        .manage(files::PendingSaves::default())
        .setup(|app| {
            let handle = app.handle().clone();
            if let Ok(dir) = app.path().app_log_dir() {
                diag::init(dir);
            }
            diag::info("app", &format!("start {} on {} {}", env!("CARGO_PKG_VERSION"), std::env::consts::OS, std::env::consts::ARCH));
            let grants = app.state::<guard::Grants>();
            grants.load(app.path().app_config_dir()?.join("grants.json"));
            files::init_work(&handle)?;
            // Crash leftovers in the download folders: off the startup path.
            let dirs = grants.dirs();
            tauri::async_runtime::spawn_blocking(move || {
                let mut dirs = dirs;
                dirs.extend(files::output_dir(&handle).ok());
                files::sweep_job_dirs(&dirs);
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            system::check_binaries,
            system::get_platform_capabilities,
            system::launch_localsend,
            files::pick_files,
            files::pick_folder,
            files::pick_save_path,
            files::save_file,
            files::write_in_folder,
            files::stage_chunk,
            files::unstage,
            files::default_output_dir,
            files::has_access,
            files::list_access,
            files::clear_access,
            files::allow_media,
            files::reveal_in_folder,
            files::open_in_default_app,
            files::open_external,
            files::open_logs,
            diag::log_event,
            diag::read_log,
            store::store_migrate,
            store::store_backup,
            store::store_read,
            store::store_write,
            store::store_path,
            store::store_set_aside,
            api::http_request,
            jobs::cancel_job,
            media::inspect_url,
            media::start_download,
            media::fetch_thumbnail,
            ffmpeg::probe_media,
            ffmpeg::start_ffmpeg_job,
            ocr::ocr_native,
            reel::reel_cache_dir,
            reel::reel_collect,
            reel::reel_frames,
            reel::extract_embedded_subs,
            transcribe::whisper_status,
            transcribe::transcribe_media,
            whisper_models::whisper_download_model,
            whisper_models::whisper_delete_model,
            whisper_models::whisper_select_model,
            updater::update_check,
            updater::update_install,
        ])
        .on_window_event(|window, event| {
            #[cfg(desktop)]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                confirm_close(window, api);
            }
            #[cfg(mobile)]
            let _ = (window, event);
        })
        .build(tauri::generate_context!())
        .expect("error while starting MK Toolbox");

    let mut draining = false;
    app.run(move |app, event| {
        if let RunEvent::ExitRequested { api, code, .. } = event {
            let jobs = app.state::<jobs::Jobs>().inner().clone();
            if jobs.active() > 0 && !draining {
                draining = true;
                api.prevent_exit();
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    if !jobs.shutdown(Duration::from_secs(6)).await {
                        diag::warn("app", "some jobs did not stop in time");
                    }
                    app.exit(code.unwrap_or(0));
                });
                return;
            }
            files::clear_work();
            diag::info("app", "exit");
        }
    });
}

#[cfg(desktop)]
fn focus(app: &tauri::AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Closing with work in progress asks first. A native dialog, so it works even
/// if the page has stopped responding.
#[cfg(desktop)]
fn confirm_close(window: &tauri::Window, api: &tauri::CloseRequestApi) {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
    let n = window.state::<jobs::Jobs>().active();
    if n == 0 {
        return;
    }
    api.prevent_close();
    let w = window.clone();
    let what = if n == 1 { "1 task is still running.".to_string() } else { format!("{n} tasks are still running.") };
    window
        .dialog()
        .message(format!("{what} Quitting stops it and removes unfinished files."))
        .title("Quit MK Toolbox?")
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom("Stop and quit".into(), "Keep working".into()))
        .show(move |quit| {
            if quit {
                let _ = w.destroy();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::is_app_url;

    #[test]
    fn navigation_stays_in_the_app() {
        let ok = |u: &str| is_app_url(&tauri::Url::parse(u).unwrap());
        assert!(ok("tauri://localhost/index.html") && ok("http://tauri.localhost/"));
        for bad in ["https://example.com/", "https://tauri.localhost.evil.com/", "file:///etc/passwd", "data:text/html,x", "javascript:alert(1)", "blob:https://example.com/x", "tauri://evil/", "http://localhost:8080/"] {
            assert!(!ok(bad), "{bad}");
        }
    }

    /// The security posture is configuration, so it is tested like code.
    #[test]
    fn csp_and_capabilities_stay_strict() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let csp = &conf["app"]["security"]["csp"];
        let script = csp["script-src"].as_str().unwrap();
        for bad in ["data:", "blob:", "'unsafe-inline'", "'unsafe-eval'", "http:", "https:", "*"] {
            assert!(!script.split(' ').any(|t| t == bad), "script-src allows {bad}");
        }
        for (k, v) in csp.as_object().unwrap() {
            assert!(!v.as_str().unwrap().split(' ').any(|t| t == "*" || t == "https:" || t == "http:"), "{k} is too open");
        }
        assert_eq!(csp["object-src"], "'none'");
        assert_eq!(csp["frame-src"], "'none'");
        let scope = conf["app"]["security"]["assetProtocol"]["scope"].to_string();
        assert!(!scope.contains("$HOME") && !scope.contains("$TEMP"), "{scope}");

        let cap: serde_json::Value = serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        for p in cap["permissions"].as_array().unwrap() {
            let id = p.as_str().unwrap_or_else(|| p["identifier"].as_str().unwrap());
            for banned in ["fs:", "shell:", "http:", "dialog:", "opener:", "updater:", "process:", "core:default", "core:webview", "core:window"] {
                assert!(!id.starts_with(banned), "the webview must not get {id}");
            }
        }
    }
}
