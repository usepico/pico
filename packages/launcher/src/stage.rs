use std::{
    fs::{self, File},
    io::{self, Read},
    path::Path,
    process::{Child, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

use crate::{
    args::Stage,
    daemon,
    exit::{self, Ended},
    home::Home,
    launch_json::{self, Error, Staged, Version},
    lock, release, versions,
};

pub const SELF_CHECK_TIMEOUT: Duration = Duration::from_secs(30);
pub const STAGE_WAIT: Duration = SELF_CHECK_TIMEOUT.saturating_add(launch_json::LOCK_WAIT);
const VERSION_BYTES: u64 = 4096;
const POLL: Duration = Duration::from_millis(10);
// On Windows another process may hold the release's runtime open after the version check ran it. On CI
// runners, `provjobd.exe` did, for 0.2 s to over 3.4 s, and the rename failed with "Access is denied".
const IN_USE_WAIT: Duration = Duration::from_secs(30);
const IN_USE_POLL: Duration = Duration::from_millis(50);
const ACCESS_DENIED: i32 = 5;
const SHARING_VIOLATION: i32 = 32;

struct Failure {
    code: u8,
    message: String,
}

impl From<Error> for Failure {
    fn from(error: Error) -> Self {
        Self {
            code: error.exit_code(),
            message: error.to_string(),
        }
    }
}

fn rejected(message: String) -> Failure {
    Failure {
        code: exit::REJECTED,
        message,
    }
}

pub fn run(stage: Stage) -> u8 {
    match self::stage(&stage) {
        Ok(done) => {
            println!("{done}");
            exit::OK
        }
        Err(failure) => {
            eprintln!("pico-launcher: {}", failure.message);
            failure.code
        }
    }
}

// A version's name covers what is in it, so a release already in versions/ is the one being staged.
fn stage(stage: &Stage) -> Result<String, Failure> {
    let home = Home::new(stage.home.clone());
    let state_dir = home.state();
    fs::create_dir_all(&state_dir).map_err(launch_json::io_error(&state_dir))?;
    let _one_stage = one_stage(&home, stage.stage_wait)?;
    let version = self_check(&stage.release, home.root(), stage.self_check_timeout)?;
    let done = place_and_record(&home, stage, version)?;
    for error in versions::finish_removals(&home) {
        eprintln!("pico-launcher: {error}");
    }
    Ok(done)
}

fn place_and_record(home: &Home, stage: &Stage, version: Version) -> Result<String, Failure> {
    let lock = launch_json::lock(home, stage.lock_wait)?;
    let mut state = launch_json::read(home)?.unwrap_or_default();
    let launcher = lock::held(&home.lock()).map_err(launch_json::io_error(&home.lock()))?;
    if !launcher {
        state.running = None;
    }
    place(home, &stage.release, &version)?;
    if state.current.as_ref() == Some(&version) {
        return Ok(format!("{version} is already current"));
    }
    if state.staged.as_ref().map(|staged| &staged.version) == Some(&version) {
        return Ok(format!("{version} is already staged"));
    }
    if state.current.is_none() {
        state.current = Some(version.clone());
        lock.write(&state)?;
        return Ok(format!("installed {version} as current"));
    }
    state.staged = Some(Staged {
        version: version.clone(),
        attempts: 0,
    });
    lock.write(&state)?;
    for error in versions::retire(home, &state) {
        eprintln!("pico-launcher: {error}");
    }
    Ok(format!("staged {version}"))
}

// The rename puts the whole release in place at once, so versions/ never holds a part of one. It
// moves the directory a symlink leads to, since the link itself may lead nowhere from versions/.
fn place(home: &Home, release: &Path, version: &Version) -> Result<(), Failure> {
    let target = home.version(version);
    if target
        .try_exists()
        .map_err(launch_json::io_error(&target))?
    {
        return Ok(());
    }
    let versions = home.versions();
    fs::create_dir_all(&versions).map_err(launch_json::io_error(&versions))?;
    fs::canonicalize(release)
        .and_then(|dir| {
            retried(
                || fs::rename(&dir, &target),
                in_use,
                IN_USE_WAIT,
                IN_USE_POLL,
            )
        })
        .map_err(|error| {
            Error::Io(format!(
                "could not move {} to {}: {error}",
                release.display(),
                target.display()
            ))
            .into()
        })
}

fn in_use(error: &io::Error) -> bool {
    cfg!(windows)
        && matches!(
            error.raw_os_error(),
            Some(ACCESS_DENIED | SHARING_VIOLATION)
        )
}

fn retried<T>(
    mut operation: impl FnMut() -> io::Result<T>,
    retry: impl Fn(&io::Error) -> bool,
    wait: Duration,
    poll: Duration,
) -> io::Result<T> {
    let deadline = Instant::now() + wait;
    loop {
        match operation() {
            Err(error) if retry(&error) && Instant::now() < deadline => thread::sleep(poll),
            result => return result,
        }
    }
}

fn one_stage(home: &Home, wait: Duration) -> Result<File, Failure> {
    let path = home.stage_lock();
    match lock::exclusive(&path, wait) {
        Ok(Some(file)) => Ok(file),
        Ok(None) => Err(Failure {
            code: exit::LOCKED,
            message: format!(
                "another stage is running: {} is still locked after {}",
                path.display(),
                humantime::format_duration(wait)
            ),
        }),
        Err(error) => Err(launch_json::io_error(&path)(error).into()),
    }
}

fn self_check(release: &Path, home: &Path, timeout: Duration) -> Result<Version, Failure> {
    let fail = |why: String| rejected(format!("{}: {why}", release.display()));
    let mut command = release::command(release, home);
    command
        .arg("version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit());
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    let mut child = command
        .spawn()
        .map_err(|error| fail(format!("could not run the version check: {error}")))?;
    if let Err(error) = daemon::contain(&child) {
        kill_tree(&mut child);
        return Err(fail(format!("could not run the version check: {error}")));
    }
    let deadline = Instant::now() + timeout;
    let timed_out = |child: &mut Child| {
        kill_tree(child);
        fail(format!(
            "the version check printed no version within {}; killed it",
            humantime::format_duration(timeout)
        ))
    };
    let (sender, printed) = mpsc::channel();
    let stdout = child.stdout.take();
    thread::spawn(move || {
        let mut out = Vec::new();
        if let Some(stdout) = stdout {
            let _ = stdout.take(VERSION_BYTES).read_to_end(&mut out);
        }
        let _ = sender.send(out);
    });
    let Ok(out) = printed.recv_timeout(timeout) else {
        return Err(timed_out(&mut child));
    };
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => thread::sleep(POLL),
            Ok(None) => return Err(timed_out(&mut child)),
            Err(error) => return Err(fail(format!("the version check failed: {error}"))),
        }
    };
    match Ended::of(status) {
        Ended::Code(0) => {}
        ended => return Err(fail(format!("the version check {}", ended.text()))),
    }
    let out = String::from_utf8_lossy(&out);
    let line = out
        .strip_suffix('\n')
        .map_or(&*out, |line| line.strip_suffix('\r').unwrap_or(line));
    if line.is_empty() {
        return Err(fail("the version check printed no version".into()));
    }
    Version::parse(line).map_err(|why| {
        fail(format!(
            "the version check printed {line:?}, which is not a version name: {why}"
        ))
    })
}

#[cfg(unix)]
fn kill_tree(child: &mut Child) {
    if let Ok(pid) = libc::pid_t::try_from(child.id()) {
        // SAFETY: kill takes no pointers; the unreaped child keeps the group id ours.
        unsafe {
            libc::kill(-pid, libc::SIGKILL);
        }
    }
    let _ = child.wait();
}

// The job from daemon::contain kills the check's own children when this process exits.
#[cfg(windows)]
fn kill_tree(child: &mut Child) {
    let _ = child.kill();
    let _ = child.wait();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn denied() -> io::Error {
        io::Error::from_raw_os_error(ACCESS_DENIED)
    }

    #[test]
    fn an_operation_that_fails_while_the_file_is_in_use_is_tried_again() {
        let mut calls = 0;
        let result = retried(
            || {
                calls += 1;
                if calls < 3 { Err(denied()) } else { Ok(calls) }
            },
            |_| true,
            Duration::from_secs(5),
            Duration::from_millis(1),
        );
        assert_eq!(result.unwrap(), 3);
    }

    #[test]
    fn another_error_is_returned_at_once() {
        let mut calls = 0;
        let result: io::Result<()> = retried(
            || {
                calls += 1;
                Err(denied())
            },
            |_| false,
            Duration::from_secs(5),
            Duration::from_millis(1),
        );
        assert_eq!((result.is_err(), calls), (true, 1));
    }

    #[test]
    fn the_last_error_is_returned_when_the_wait_ends() {
        let started = Instant::now();
        let result: io::Result<()> = retried(
            || Err(denied()),
            |_| true,
            Duration::from_millis(100),
            Duration::from_millis(5),
        );
        assert_eq!(result.unwrap_err().raw_os_error(), Some(ACCESS_DENIED));
        assert!(started.elapsed() >= Duration::from_millis(100));
    }

    #[test]
    fn only_windows_takes_access_denied_and_sharing_violation_for_in_use() {
        let sharing = io::Error::from_raw_os_error(SHARING_VIOLATION);
        let missing = io::Error::from_raw_os_error(2);
        assert_eq!(
            (in_use(&denied()), in_use(&sharing), in_use(&missing)),
            (cfg!(windows), cfg!(windows), false)
        );
    }
}
