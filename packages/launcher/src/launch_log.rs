use std::{fs, io::Write, path::Path, time::SystemTime};

use crate::exit::Ended;

pub enum Entry {
    Spawn { pid: u32 },
    Exit { pid: u32, ended: Ended },
    SpawnFailed,
}

pub fn line(at: SystemTime, version: &str, entry: &Entry) -> String {
    let at = humantime::format_rfc3339_millis(at);
    match entry {
        Entry::Spawn { pid } => format!("{at} version={version} pid={pid} event=spawn\n"),
        Entry::Exit { pid, ended } => {
            format!("{at} version={version} pid={pid} event=exit {ended}\n")
        }
        Entry::SpawnFailed => format!("{at} version={version} event=spawn-failed\n"),
    }
}

pub fn append(path: &Path, version: &str, entry: &Entry) {
    let line = line(SystemTime::now(), version, entry);
    let written = fs::File::options()
        .create(true)
        .append(true)
        .open(path)
        .and_then(|mut file| file.write_all(line.as_bytes()));
    if let Err(error) = written {
        eprintln!("pico-launcher: {}: {error}", path.display());
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    #[test]
    fn each_entry_is_one_line_with_a_utc_millisecond_timestamp() {
        let at = SystemTime::UNIX_EPOCH + Duration::from_millis(1_797_238_800_123);
        let lines = [
            Entry::Spawn { pid: 41 },
            Entry::Exit {
                pid: 41,
                ended: Ended::Code(3),
            },
            Entry::Exit {
                pid: 42,
                ended: Ended::Signal(9),
            },
            Entry::SpawnFailed,
        ]
        .map(|entry| line(at, "0.3.1", &entry));
        assert_eq!(
            lines.concat(),
            "2026-12-14T09:00:00.123Z version=0.3.1 pid=41 event=spawn\n\
             2026-12-14T09:00:00.123Z version=0.3.1 pid=41 event=exit code=3\n\
             2026-12-14T09:00:00.123Z version=0.3.1 pid=42 event=exit signal=9\n\
             2026-12-14T09:00:00.123Z version=0.3.1 event=spawn-failed\n"
        );
    }
}
