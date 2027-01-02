use std::path::PathBuf;

use serde_json::{Value, json};

use crate::{
    exit,
    failure::{self, Failure},
    home::Home,
    launch_json::{self, Error, State},
    lock,
    record::{self, DaemonFacts, Record},
};

#[derive(Debug, PartialEq)]
pub struct Status {
    pub state: State,
    pub launcher: Option<Launcher>,
    pub exited: Option<Exited>,
}

#[derive(Debug, PartialEq)]
pub struct Launcher {
    pub pid: u32,
    pub daemon: Option<DaemonFacts>,
    pub failures: Vec<Failure>,
    pub stopping: bool,
}

#[derive(Debug, PartialEq)]
pub struct Exited {
    pub pid: u32,
    pub code: u8,
}

impl Status {
    fn json(&self) -> String {
        let launcher = self.launcher.as_ref().map_or(Value::Null, |launcher| {
            json!({
                "pid": launcher.pid,
                "daemon": launcher
                    .daemon
                    .map(|daemon| json!({"pid": daemon.pid, "ready": daemon.ready})),
                "failures": failure::list_json(&launcher.failures),
                "stopping": launcher.stopping,
            })
        });
        let exited = self.exited.as_ref().map_or(
            Value::Null,
            |exited| json!({"pid": exited.pid, "code": exited.code}),
        );
        format!(
            "{{{},\"launcher\":{launcher},\"exited\":{exited}}}",
            self.state.json_fields()
        )
    }
}

pub fn run(home: PathBuf) -> u8 {
    match status(&Home::new(home)) {
        Ok(status) => {
            println!("{}", status.json());
            exit::OK
        }
        Err(error) => {
            eprintln!("pico-launcher: {error}");
            error.exit_code()
        }
    }
}

// A launcher writes its first record while it holds launch.json's lock, so a reader holding that
// lock never pairs one launcher's lock with another launcher's record.
pub fn status(home: &Home) -> Result<Status, Error> {
    let lock = launch_json::reader_lock(home, launch_json::LOCK_WAIT)?;
    let held = held(home)?;
    if held && lock.is_none() {
        // The launcher created launch.json's lock before it took its own, so this one waits for it.
        let _lock = launch_json::reader_lock(home, launch_json::LOCK_WAIT)?;
        return snapshot(home, self::held(home)?);
    }
    snapshot(home, held)
}

fn held(home: &Home) -> Result<bool, Error> {
    lock::held(&home.lock()).map_err(launch_json::io_error(&home.lock()))
}

fn snapshot(home: &Home, held: bool) -> Result<Status, Error> {
    let mut state = launch_json::read(home)?.unwrap_or_default();
    let record = match record::read(home) {
        Err(Error::Invalid(_)) if !held => None,
        record => record?,
    };
    let (launcher, exited) = match (held, record) {
        (
            true,
            Some(Record::Running {
                pid,
                daemon,
                failures,
            }),
        ) => (
            Some(Launcher {
                pid,
                daemon,
                failures,
                stopping: false,
            }),
            None,
        ),
        (true, Some(Record::Stopping { pid } | Record::Exited { pid, .. })) => (
            Some(Launcher {
                pid,
                daemon: None,
                failures: Vec::new(),
                stopping: true,
            }),
            None,
        ),
        (true, None) => {
            return Err(Error::Invalid(format!(
                "{} is held, but {} does not exist",
                home.lock().display(),
                home.launcher_json().display()
            )));
        }
        (false, Some(Record::Exited { pid, code })) => (None, Some(Exited { pid, code })),
        (false, _) => (None, None),
    };
    if launcher.is_none() {
        state.running = None;
    }
    Ok(Status {
        state,
        launcher,
        exited,
    })
}
