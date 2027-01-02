use std::{
    fs::{File, OpenOptions},
    io::{self, Read, Write},
    path::Path,
};

use serde_json::{Value, json};

use crate::{
    failure::{self, Failure},
    home::Home,
    launch_json::{Error, io_error},
    private_file,
};

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DaemonFacts {
    pub pid: u32,
    pub ready: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Record {
    Running {
        pid: u32,
        daemon: Option<DaemonFacts>,
        failures: Vec<Failure>,
    },
    Stopping {
        pid: u32,
    },
    Exited {
        pid: u32,
        code: u8,
    },
}

impl Record {
    fn to_json(&self) -> Value {
        match self {
            Self::Running {
                pid,
                daemon,
                failures,
            } => json!({
                "pid": pid,
                "state": "running",
                "daemon": daemon.map(|daemon| json!({"pid": daemon.pid, "ready": daemon.ready})),
                "failures": failure::list_json(failures),
            }),
            Self::Stopping { pid } => json!({"pid": pid, "state": "stopping"}),
            Self::Exited { pid, code } => json!({"pid": pid, "state": "exited", "exit": code}),
        }
    }
}

// A state directory that cannot take a new file still lets the launcher rewrite its record.
pub fn write(home: &Home, record: Record) -> Result<(), Error> {
    let path = home.launcher_json();
    let text = format!("{}\n", record.to_json());
    replaced(&path, &text).or_else(|_| overwritten(&path, &text))
}

fn replaced(path: &Path, text: &str) -> Result<(), Error> {
    private_file::write(path, text).map_err(io_error(path))
}

fn overwritten(path: &Path, text: &str) -> Result<(), Error> {
    let mut file = OpenOptions::new()
        .write(true)
        .open(path)
        .map_err(io_error(path))?;
    file.lock().map_err(io_error(path))?;
    file.write_all(text.as_bytes()).map_err(io_error(path))?;
    file.set_len(text.len() as u64).map_err(io_error(path))
}

pub fn read(home: &Home) -> Result<Option<Record>, Error> {
    let path = home.launcher_json();
    let mut file = match File::open(&path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(io_error(&path)(error)),
    };
    let mut text = Vec::new();
    file.lock_shared()
        .and_then(|()| file.read_to_end(&mut text))
        .map_err(io_error(&path))?;
    parse(&text)
        .map(Some)
        .ok_or_else(|| Error::Invalid(format!("{}: not a launcher record", path.display())))
}

fn parse(text: &[u8]) -> Option<Record> {
    let value: Value = serde_json::from_slice(text).ok()?;
    let pid = |value: &Value| value.as_u64().and_then(|pid| u32::try_from(pid).ok());
    let launcher = pid(value.get("pid")?)?;
    match value.get("state")?.as_str()? {
        "running" => Some(Record::Running {
            pid: launcher,
            daemon: match value.get("daemon")? {
                Value::Null => None,
                daemon => Some(DaemonFacts {
                    pid: pid(daemon.get("pid")?)?,
                    ready: daemon.get("ready")?.as_bool()?,
                }),
            },
            failures: failure::list_from_json(value.get("failures")).ok()?,
        }),
        "stopping" => Some(Record::Stopping { pid: launcher }),
        "exited" => Some(Record::Exited {
            pid: launcher,
            code: value
                .get("exit")?
                .as_u64()
                .and_then(|code| u8::try_from(code).ok())?,
        }),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    #[test]
    fn a_record_reads_back_what_it_writes() {
        for record in [
            Record::Running {
                pid: 7,
                daemon: None,
                failures: Vec::new(),
            },
            Record::Running {
                pid: 7,
                daemon: Some(DaemonFacts {
                    pid: 8,
                    ready: false,
                }),
                failures: Vec::new(),
            },
            Record::Running {
                pid: 7,
                daemon: Some(DaemonFacts {
                    pid: 8,
                    ready: true,
                }),
                failures: vec![Failure {
                    restricted: false,
                    at: "2027-01-01T00:00:00.000Z".to_owned(),
                    ended: "exited with code 1 before it was ready".to_owned(),
                    code: Some(1),
                    detail: failure::Detail::Lines(vec!["boom".to_owned()]),
                }],
            },
            Record::Stopping { pid: 7 },
            Record::Exited { pid: 7, code: 78 },
        ] {
            let text = record.to_json().to_string();
            assert_eq!(parse(text.as_bytes()), Some(record), "{text}");
        }
        assert_eq!(
            Record::Exited { pid: 7, code: 0 }.to_json().to_string(),
            r#"{"exit":0,"pid":7,"state":"exited"}"#
        );
    }

    #[test]
    fn a_malformed_record_is_none() {
        for text in [
            "",
            "[]",
            r#"{"pid":7}"#,
            r#"{"pid":-1,"state":"stopping"}"#,
            r#"{"pid":7,"state":"paused"}"#,
            r#"{"pid":7,"state":"running"}"#,
            r#"{"pid":7,"state":"exited","exit":256}"#,
            r#"{"pid":7,"state":"running","daemon":{"pid":8}}"#,
        ] {
            assert_eq!(parse(text.as_bytes()), None, "{text}");
        }
    }

    #[test]
    fn a_reader_never_sees_a_record_rewritten_in_place_half_done() {
        let root = std::env::temp_dir().join(format!("pico-record-{}", std::process::id()));
        fs::create_dir_all(root.join("state")).unwrap();
        let home = Home::new(root.clone());
        let long = Record::Running {
            pid: 4_000_000_000,
            daemon: Some(DaemonFacts {
                pid: 4_000_000_001,
                ready: true,
            }),
            failures: Vec::new(),
        };
        let short = Record::Stopping { pid: 7 };
        write(&home, long.clone()).unwrap();
        let path = home.launcher_json();
        let writer = std::thread::spawn(move || {
            for record in [long.clone(), short.clone()]
                .into_iter()
                .cycle()
                .take(20_000)
            {
                overwritten(&path, &format!("{}\n", record.to_json())).unwrap();
            }
        });
        while !writer.is_finished() {
            read(&home).unwrap();
        }
        writer.join().unwrap();
        fs::remove_dir_all(root).unwrap();
    }
}
