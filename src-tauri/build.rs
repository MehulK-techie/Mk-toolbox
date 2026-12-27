/// Every command the webview may call. Anything registered in Rust but missing
/// here (or not granted in capabilities/default.json) is refused by Tauri.
const COMMANDS: &[&str] = &[
    "check_binaries",
    "get_platform_capabilities",
    "launch_localsend",
    "pick_files",
    "pick_folder",
    "pick_save_path",
    "save_file",
    "write_in_folder",
    "stage_chunk",
    "unstage",
    "default_output_dir",
    "has_access",
    "list_access",
    "clear_access",
    "allow_media",
    "reveal_in_folder",
    "open_in_default_app",
    "open_external",
    "open_logs",
    "log_event",
    "read_log",
    "store_migrate",
    "store_backup",
    "store_read",
    "store_write",
    "store_path",
    "store_set_aside",
    "http_request",
    "cancel_job",
    "inspect_url",
    "start_download",
    "fetch_thumbnail",
    "probe_media",
    "start_ffmpeg_job",
    "ocr_native",
    "reel_cache_dir",
    "reel_collect",
    "reel_frames",
    "extract_embedded_subs",
    "whisper_status",
    "transcribe_media",
    "whisper_download_model",
    "whisper_delete_model",
    "whisper_select_model",
    "update_check",
    "update_install",
];

fn main() {
    // MinGW's ld caps a DLL at 65535 exports. A debug `cdylib` (kept in
    // crate-type for Android) would otherwise auto-export every Rust symbol
    // on windows-gnu and fail with "export ordinal too large". The desktop
    // app links the rlib, so the DLL needs no exports there at all.
    let target = std::env::var("TARGET").unwrap_or_default();
    if target.ends_with("windows-gnu") || target.ends_with("windows-gnullvm") {
        println!("cargo:rustc-cdylib-link-arg=-Wl,--exclude-all-symbols");
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        link_clang_runtime();
    }
    let attrs = tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS));
    tauri_build::try_build(attrs).expect("failed to run the Tauri build script");
}

/// whisper.cpp's Metal backend uses Objective-C `@available(...)`, which clang
/// compiles to a call to `__isPlatformVersionAtLeast`. That function lives in
/// clang's own runtime library, which rustc leaves out of the link
/// (`-nodefaultlibs`), so add it back. The linker only takes what is missing.
fn link_clang_runtime() {
    let output = std::process::Command::new("xcrun")
        .args(["clang", "--print-resource-dir"])
        .output()
        .expect("failed to run xcrun clang; install the Xcode command line tools");
    assert!(output.status.success(), "xcrun clang --print-resource-dir failed: {}", String::from_utf8_lossy(&output.stderr));
    let resource_dir = String::from_utf8(output.stdout).expect("clang resource dir is not UTF-8");
    let dir = std::path::Path::new(resource_dir.trim()).join("lib/darwin");
    assert!(dir.join("libclang_rt.osx.a").is_file(), "libclang_rt.osx.a not found in {}", dir.display());
    println!("cargo:rustc-link-search=native={}", dir.display());
    println!("cargo:rustc-link-lib=clang_rt.osx");
}
