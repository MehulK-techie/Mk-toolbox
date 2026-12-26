//! Crash-safe writes: temp file in the target folder, fsync, then rename.
//! An interrupted run leaves either the old file or the new one, never half.

use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use super::guard::unique_path;

#[derive(Clone, Copy, PartialEq)]
pub enum Mode {
    /// Replace the target (the person confirmed it, or it is the app's own file).
    Replace,
    /// Never touch an existing file: pick "name (2).ext" instead.
    KeepBoth,
}

pub const TMP_PREFIX: &str = ".mk-tmp-";

fn temp_in(dir: &Path) -> io::Result<tempfile::NamedTempFile> {
    let mut b = tempfile::Builder::new();
    b.prefix(TMP_PREFIX);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        // Respect the umask like any other saved file (tempfile defaults to 0600).
        b.permissions(std::fs::Permissions::from_mode(0o666));
    }
    b.tempfile_in(dir)
}

fn sync_dir(dir: &Path) {
    #[cfg(unix)]
    if let Ok(d) = std::fs::File::open(dir) {
        let _ = d.sync_all();
    }
    #[cfg(not(unix))]
    let _ = dir;
}

fn persist(mut tmp: tempfile::NamedTempFile, target: &Path, mode: Mode) -> io::Result<PathBuf> {
    let dir = target.parent().map(Path::to_path_buf).unwrap_or_default();
    match mode {
        Mode::Replace => {
            tmp.persist(target).map_err(|e| e.error)?;
            sync_dir(&dir);
            Ok(target.to_path_buf())
        }
        Mode::KeepBoth => loop {
            let to = unique_path(target);
            match tmp.persist_noclobber(&to) {
                Ok(_) => {
                    sync_dir(&dir);
                    return Ok(to);
                }
                // Someone created that name in between: try the next one.
                Err(e) if e.error.kind() == io::ErrorKind::AlreadyExists => tmp = e.file,
                Err(e) => return Err(e.error),
            }
        },
    }
}

/// Write `data` to `target`. Returns the path actually used.
pub fn write(target: &Path, data: &[u8], mode: Mode) -> io::Result<PathBuf> {
    write_from(target, &mut io::Cursor::new(data), mode)
}

pub fn write_from(target: &Path, src: &mut dyn Read, mode: Mode) -> io::Result<PathBuf> {
    let dir = target.parent().ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "no parent folder"))?;
    std::fs::create_dir_all(dir)?;
    let mut tmp = temp_in(dir)?; // removed on drop, so every early return cleans up
    io::copy(src, tmp.as_file_mut())?;
    tmp.as_file_mut().flush()?;
    tmp.as_file().sync_all()?;
    persist(tmp, target, mode)
}

/// Move a finished file into place without overwriting anything.
pub fn move_into_place(from: &Path, target: &Path, mode: Mode) -> io::Result<PathBuf> {
    if let Ok(f) = std::fs::File::open(from) {
        let _ = f.sync_all();
    }
    let to = if mode == Mode::KeepBoth { unique_path(target) } else { target.to_path_buf() };
    std::fs::rename(from, &to)?;
    if let Some(d) = to.parent() {
        sync_dir(d);
    }
    Ok(to)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Breaks(usize);
    impl Read for Breaks {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            if self.0 == 0 {
                return Err(io::Error::other("disk unplugged"));
            }
            self.0 -= 1;
            buf.fill(b'x');
            Ok(buf.len())
        }
    }

    #[test]
    fn interrupted_write_keeps_the_old_file_and_no_leftovers() {
        let t = tempfile::tempdir().unwrap();
        let f = t.path().join("config.json");
        write(&f, b"old", Mode::Replace).unwrap();
        assert!(write_from(&f, &mut Breaks(3), Mode::Replace).is_err());
        assert_eq!(std::fs::read(&f).unwrap(), b"old");
        assert_eq!(std::fs::read_dir(t.path()).unwrap().count(), 1, "no temp file left");
    }

    #[test]
    fn keep_both_never_overwrites() {
        let t = tempfile::tempdir().unwrap();
        let f = t.path().join("out.pdf");
        assert_eq!(write(&f, b"1", Mode::KeepBoth).unwrap(), f);
        assert_eq!(write(&f, b"2", Mode::KeepBoth).unwrap(), t.path().join("out (2).pdf"));
        assert_eq!(std::fs::read(&f).unwrap(), b"1");
        write(&f, b"3", Mode::Replace).unwrap();
        assert_eq!(std::fs::read(&f).unwrap(), b"3");
    }

    #[test]
    fn parallel_keep_both_writers_all_survive() {
        let t = tempfile::tempdir().unwrap();
        let f = t.path().join("a.txt");
        std::thread::scope(|s| {
            for i in 0..8u8 {
                let f = f.clone();
                s.spawn(move || write(&f, &[i], Mode::KeepBoth).unwrap());
            }
        });
        let mut seen: Vec<u8> = std::fs::read_dir(t.path()).unwrap().map(|e| std::fs::read(e.unwrap().path()).unwrap()[0]).collect();
        seen.sort();
        assert_eq!(seen, (0..8).collect::<Vec<u8>>());
    }
}
