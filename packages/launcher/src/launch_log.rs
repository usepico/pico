use std::{
    fs,
    io::{self, Write},
    path::Path,
    time::SystemTime,
};

use crate::{exit::Ended, launch_json::Version};

pub enum Entry {
    Spawn {
        pid: u32,
        attempt: Option<u32>,
        restricted: bool,
    },
    Ready {
        pid: u32,
    },
    Exit {
        pid: u32,
        ended: Ended,
    },
    SpawnFailed {
        attempt: Option<u32>,
    },
    Promoted,
    RolledBack {
        attempts: usize,
    },
}

pub fn line(at: SystemTime, version: &Version, entry: &Entry) -> String {
    let at = humantime::format_rfc3339_millis(at);
    let attempt = |attempt: &Option<u32>| {
        attempt
            .map(|attempt| format!(" attempt={attempt}"))
            .unwrap_or_default()
    };
    match entry {
        Entry::Spawn {
            pid,
            attempt: n,
            restricted,
        } => {
            let restricted = if *restricted { " restricted=true" } else { "" };
            format!(
                "{at} version={version} pid={pid} event=spawn{}{restricted}\n",
                attempt(n)
            )
        }
        Entry::Ready { pid } => format!("{at} version={version} pid={pid} event=ready\n"),
        Entry::Exit { pid, ended } => {
            format!("{at} version={version} pid={pid} event=exit {ended}\n")
        }
        Entry::SpawnFailed { attempt: n } => {
            format!("{at} version={version} event=spawn-failed{}\n", attempt(n))
        }
        Entry::Promoted => format!("{at} version={version} event=promoted\n"),
        Entry::RolledBack { attempts } => {
            format!("{at} version={version} event=rolled-back attempts={attempts}\n")
        }
    }
}

pub fn append(path: &Path, version: &Version, entry: &Entry) -> io::Result<()> {
    let line = line(SystemTime::now(), version, entry);
    fs::File::options()
        .create(true)
        .append(true)
        .open(path)
        .and_then(|mut file| file.write_all(line.as_bytes()))
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    #[test]
    fn each_entry_is_one_line_with_a_utc_millisecond_timestamp() {
        let at = SystemTime::UNIX_EPOCH + Duration::from_millis(1_797_238_800_123);
        let lines = [
            Entry::Spawn {
                pid: 41,
                attempt: None,
                restricted: false,
            },
            Entry::Ready { pid: 41 },
            Entry::Exit {
                pid: 41,
                ended: Ended::Code(3),
            },
            Entry::Exit {
                pid: 42,
                ended: Ended::Signal(9),
            },
            Entry::SpawnFailed { attempt: None },
            Entry::Spawn {
                pid: 43,
                attempt: Some(2),
                restricted: false,
            },
            Entry::Spawn {
                pid: 44,
                attempt: None,
                restricted: true,
            },
            Entry::SpawnFailed { attempt: Some(3) },
            Entry::RolledBack { attempts: 3 },
            Entry::Promoted,
        ]
        .map(|entry| line(at, &Version::parse("0.3.1").unwrap(), &entry));
        assert_eq!(
            lines.concat(),
            "2026-12-14T09:00:00.123Z version=0.3.1 pid=41 event=spawn\n\
             2026-12-14T09:00:00.123Z version=0.3.1 pid=41 event=ready\n\
             2026-12-14T09:00:00.123Z version=0.3.1 pid=41 event=exit code=3\n\
             2026-12-14T09:00:00.123Z version=0.3.1 pid=42 event=exit signal=9\n\
             2026-12-14T09:00:00.123Z version=0.3.1 event=spawn-failed\n\
             2026-12-14T09:00:00.123Z version=0.3.1 pid=43 event=spawn attempt=2\n\
             2026-12-14T09:00:00.123Z version=0.3.1 pid=44 event=spawn restricted=true\n\
             2026-12-14T09:00:00.123Z version=0.3.1 event=spawn-failed attempt=3\n\
             2026-12-14T09:00:00.123Z version=0.3.1 event=rolled-back attempts=3\n\
             2026-12-14T09:00:00.123Z version=0.3.1 event=promoted\n"
        );
    }
}
