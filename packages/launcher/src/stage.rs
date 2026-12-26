use std::{
    fs::{self, File},
    io::Read,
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
        .and_then(|dir| fs::rename(dir, &target))
        .map_err(|error| {
            Error::Io(format!(
                "could not move {} to {}: {error}",
                release.display(),
                target.display()
            ))
            .into()
        })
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
