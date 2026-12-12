fn main() {
    // MinGW's ld caps a DLL at 65535 exports. A debug `cdylib` (kept in
    // crate-type for Android) would otherwise auto-export every Rust symbol
    // on windows-gnu and fail with "export ordinal too large". The desktop
    // app links the rlib, so the DLL needs no exports there at all.
    let target = std::env::var("TARGET").unwrap_or_default();
    if target.ends_with("windows-gnu") || target.ends_with("windows-gnullvm") {
        println!("cargo:rustc-cdylib-link-arg=-Wl,--exclude-all-symbols");
    }
    tauri_build::build()
}
