use std::{
    fs::{self, File},
    io::{self, Write},
    path::Path,
};

// Output of a daemon may be private, so the file is owner-only from the moment it exists.
// The rename puts the whole text in place at once.
pub fn write(path: &Path, text: &str) -> io::Result<()> {
    let temp = path.with_extension("json.tmp");
    let mut file = create(&temp)?;
    file.write_all(text.as_bytes())?;
    file.sync_all()?;
    drop(file);
    fs::rename(&temp, path)
}

#[cfg(unix)]
pub fn create(path: &Path) -> io::Result<File> {
    use std::os::unix::fs::OpenOptionsExt;
    File::options()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(path)
}

#[cfg(not(unix))]
pub fn create(path: &Path) -> io::Result<File> {
    File::create(path)
}
