use std::{
    fs::{self, File},
    io::{self, Read},
    path::{Path, PathBuf},
    process::{self, Child, Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

use crate::{
    args::Stage,
    daemon,
    exit::{self, Ended},
    home::{Home, RUNTIME},
    launch_json::{self, Error, Staged, State, Version},
    lock, versions,
};

pub const SELF_CHECK_TIMEOUT: Duration = Duration::from_secs(30);
const COPY_TIME: Duration = Duration::from_secs(30);
pub const STAGE_WAIT: Duration = COPY_TIME
    .saturating_add(SELF_CHECK_TIMEOUT)
    .saturating_add(launch_json::LOCK_WAIT);
const TEMP_PREFIX: &str = ".stage-";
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

enum Decision {
    AlreadyCurrent,
    AlreadyStaged,
    Refuse(&'static str),
    Install,
}

fn decide(state: &State, version: &Version, same_bytes: bool) -> Decision {
    let is = |slot: Option<&Version>| slot == Some(version);
    if is(state.current.as_ref()) {
        return if same_bytes {
            Decision::AlreadyCurrent
        } else {
            Decision::Refuse("current")
        };
    }
    if is(state.running.as_ref()) && !same_bytes {
        return Decision::Refuse("running");
    }
    if is(state.staged.as_ref().map(|staged| &staged.version)) && same_bytes {
        return Decision::AlreadyStaged;
    }
    Decision::Install
}

fn stage(stage: &Stage) -> Result<String, Failure> {
    let home = Home::new(stage.home.clone());
    let state_dir = home.state();
    fs::create_dir_all(&state_dir).map_err(launch_json::io_error(&state_dir))?;
    let _one_stage = one_stage(&home, stage.stage_wait)?;
    remove_leftovers(&state_dir);
    let copy = Temp::copy(&stage.file, &state_dir)?;
    let version = self_check(
        &copy.path,
        &stage.file,
        home.root(),
        stage.self_check_timeout,
    )?;
    let target = home.runtime(&version);

    let lock = launch_json::lock(&home, stage.lock_wait)?;
    let mut state = launch_json::read(&home)?.unwrap_or_default();
    let launcher = lock::held(&home.lock()).map_err(launch_json::io_error(&home.lock()))?;
    if !launcher {
        state.running = None;
    }
    let same_bytes = same_bytes(&copy.path, &target).map_err(launch_json::io_error(&target))?;
    match decide(&state, &version, same_bytes) {
        Decision::AlreadyCurrent => return Ok(format!("{version} is already current")),
        Decision::AlreadyStaged => return Ok(format!("{version} is already staged")),
        Decision::Refuse(slot) => {
            return Err(rejected(format!(
                "{version} is the {slot} version and {} holds different bytes; not replacing it",
                target.display()
            )));
        }
        Decision::Install => {}
    }
    if !same_bytes {
        let mut unnamed = state.clone();
        unnamed.staged.take_if(|staged| staged.version == version);
        unnamed.previous.take_if(|previous| *previous == version);
        if unnamed != state {
            lock.write(&unnamed)?;
            state = unnamed;
        }
        copy.rename_to(&target)?;
    }
    if state.current.is_none() {
        state.current = Some(version.clone());
        lock.write(&state)?;
        return Ok(format!("installed {version} as current"));
    }
    let replaced = state.staged.replace(Staged {
        version: version.clone(),
        attempts: 0,
    });
    lock.write(&state)?;
    if let Some(replaced) = replaced
        && !state.holds(&replaced.version)
        && let Err(error) = versions::remove(&home, &replaced.version)
    {
        eprintln!("pico-launcher: {error}");
    }
    Ok(format!("staged {version}"))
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

fn remove_leftovers(state_dir: &Path) {
    let entries = match fs::read_dir(state_dir) {
        Ok(entries) => entries,
        Err(error) => {
            eprintln!("pico-launcher: {}: {error}", state_dir.display());
            return;
        }
    };
    for entry in entries.flatten() {
        if !entry
            .file_name()
            .as_encoded_bytes()
            .starts_with(TEMP_PREFIX.as_bytes())
        {
            continue;
        }
        let path = entry.path();
        match fs::remove_file(&path) {
            Err(error) if error.kind() != io::ErrorKind::NotFound => {
                eprintln!(
                    "pico-launcher: could not remove {}: {error}",
                    path.display()
                );
            }
            _ => {}
        }
    }
}

fn self_check(
    program: &Path,
    file: &Path,
    home: &Path,
    timeout: Duration,
) -> Result<Version, Failure> {
    let fail = |why: String| rejected(format!("{}: {why}", file.display()));
    let mut command = Command::new(program);
    command
        .arg("--home")
        .arg(home)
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

fn same_bytes(file: &Path, target: &Path) -> io::Result<bool> {
    let mut installed = match File::open(target) {
        Ok(installed) => installed,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error),
    };
    let mut candidate = File::open(file)?;
    let mut left = candidate.metadata()?.len();
    if installed.metadata()?.len() != left {
        return Ok(false);
    }
    let mut ours = vec![0; 1 << 16];
    let mut theirs = vec![0; 1 << 16];
    while left > 0 {
        let chunk = usize::try_from(left.min(1 << 16)).unwrap_or(1 << 16);
        candidate.read_exact(&mut ours[..chunk])?;
        installed.read_exact(&mut theirs[..chunk])?;
        if ours[..chunk] != theirs[..chunk] {
            return Ok(false);
        }
        left -= chunk as u64;
    }
    Ok(true)
}

struct Temp {
    path: PathBuf,
}

impl Temp {
    fn copy(file: &Path, dir: &Path) -> Result<Self, Failure> {
        let temp = Self {
            path: dir.join(format!("{TEMP_PREFIX}{}.{RUNTIME}", process::id())),
        };
        let copied = || -> io::Result<()> {
            let mut source = File::open(file)?;
            let mut copy = File::create(&temp.path)?;
            io::copy(&mut source, &mut copy)?;
            copy.set_permissions(source.metadata()?.permissions())?;
            copy.sync_all()
        };
        copied().map_err(|error| {
            Failure::from(Error::Io(format!(
                "could not copy {} to {}: {error}",
                file.display(),
                temp.path.display()
            )))
        })?;
        Ok(temp)
    }

    fn rename_to(self, target: &Path) -> Result<(), Failure> {
        if let Some(dir) = target.parent() {
            fs::create_dir_all(dir).map_err(launch_json::io_error(dir))?;
        }
        fs::rename(&self.path, target).map_err(|error| {
            Failure::from(Error::Io(format!(
                "could not move {} to {}: {error}",
                self.path.display(),
                target.display()
            )))
        })
    }
}

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}
