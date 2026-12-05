use std::{
    fs::File,
    io::{self, Write},
    path::{Path, PathBuf},
};

pub const ROTATE_BYTES: u64 = 10 * 1024 * 1024;

pub struct DaemonLog {
    path: PathBuf,
    file: File,
    size: u64,
    limit: u64,
}

impl DaemonLog {
    pub fn open(path: &Path, limit: u64) -> io::Result<Self> {
        let file = File::options().create(true).append(true).open(path)?;
        let size = file.metadata()?.len();
        Ok(Self {
            path: path.to_owned(),
            file,
            size,
            limit,
        })
    }

    pub fn write_line(&mut self, line: &[u8]) {
        let len = line.len() as u64;
        if self.size > 0 && self.size + len > self.limit {
            let _ = self.rotate();
        }
        if self.file.write_all(line).is_ok() {
            self.size += len;
        }
    }

    fn rotate(&mut self) -> io::Result<()> {
        std::fs::rename(&self.path, self.path.with_extension("log.1"))?;
        self.file = File::options().create(true).append(true).open(&self.path)?;
        self.size = 0;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "pico-supervisor-daemon-log-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn read(path: &Path) -> String {
        std::fs::read_to_string(path).unwrap_or_default()
    }

    #[test]
    fn a_write_that_would_pass_the_limit_moves_the_log_to_daemon_log_1_first() {
        let dir = dir("rotate");
        let path = dir.join("daemon.log");
        let older = dir.join("daemon.log.1");
        let mut log = DaemonLog::open(&path, 20).unwrap();
        for line in [
            "one 12345\n",
            "two 12345\n",
            "three 123\n",
            "four 1234\n",
            "five\n",
        ] {
            log.write_line(line.as_bytes());
        }
        assert_eq!(read(&older), "three 123\nfour 1234\n");
        assert_eq!(read(&path), "five\n");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_log_already_at_the_limit_when_opened_rotates_on_its_first_write() {
        let dir = dir("reopen");
        let path = dir.join("daemon.log");
        std::fs::write(&path, "x".repeat(30)).unwrap();
        let mut log = DaemonLog::open(&path, 20).unwrap();
        log.write_line(b"a line longer than the whole limit\n");
        assert_eq!(read(&dir.join("daemon.log.1")), "x".repeat(30));
        assert_eq!(read(&path), "a line longer than the whole limit\n");
        log.write_line(b"next\n");
        assert_eq!(read(&path), "next\n");
        std::fs::remove_dir_all(dir).unwrap();
    }
}
