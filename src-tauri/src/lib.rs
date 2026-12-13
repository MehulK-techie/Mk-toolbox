mod commands;

use commands::{api, ffmpeg, jobs::Jobs, media, ocr, store, system};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_clipboard_manager::init());

    // In-app updates (desktop only; Android updates ship as a new APK).
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());

    builder
        .manage(Jobs::default())
        .invoke_handler(tauri::generate_handler![
            system::check_binaries,
            system::launch_localsend,
            system::default_output_dir,
            system::ensure_dir,
            system::file_size,
            system::reveal_in_folder,
            system::open_in_default_app,
            store::store_read,
            store::store_write,
            store::store_path,
            api::http_request,
            media::inspect_url,
            media::start_download,
            media::cancel_job,
            ffmpeg::probe_media,
            ffmpeg::start_ffmpeg_job,
            ocr::ocr_native,
        ])
        .run(tauri::generate_context!())
        .expect("error while running MK Toolbox");
}
