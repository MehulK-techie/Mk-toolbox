# Source before cargo on this Windows dev machine (GNU Rust toolchain).
#  - Linking: Rust's own bundled self-contained MinGW gcc/ld (copes with the
#    space in the user profile path; WinLibs gcc does not).
#  - dlltool / gcc -E: WinLibs, appended to PATH. windres is a copy in
#    ~/.cargo/mingw-windres (a folder without gcc), because windres runs a
#    gcc that sits next to it without quoting its path.
SC="$HOME/.rustup/toolchains/stable-x86_64-pc-windows-gnu/lib/rustlib/x86_64-pc-windows-gnu/bin/self-contained"
WINLIBS="$HOME/AppData/Local/Microsoft/WinGet/Packages/BrechtSanders.WinLibs.POSIX.UCRT_Microsoft.Winget.Source_8wekyb3d8bbwe/mingw64/bin"
export PATH="$HOME/.cargo/bin:$HOME/.cargo/mingw-windres:$PATH:$WINLIBS"
export CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER="$(cygpath -w "$SC/x86_64-w64-mingw32-gcc.exe")"
export RUSTFLAGS="-C link-self-contained=yes -L native=C:/Users/MEHULK~1/.cargo/mingw-importlibs"
export CARGO_TARGET_DIR="C:\\Users\\MEHULK~1\\AppData\\Local\\mk-toolbox-target"
