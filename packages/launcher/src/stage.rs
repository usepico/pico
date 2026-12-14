use std::{
    fs::{self, File},
    io::{self, Read},
    path::{Path, PathBuf},
    process::{self, Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

use crate::{
    args::Stage,
    exit::{self, Ended},
    home::{Home, RUNTIME},
    launch_json::{self, Error, Staged, State, Version},
    lock, versions,
};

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

fn self_check(
    program: &Path,
    file: &Path,
    home: &Path,
    timeout: Duration,
) -> Result<Version, Failure> {
    let fail = |why: String| rejected(format!("{}: {why}", file.display()));
    let mut child = Command::new(program)
        .arg("--home")
        .arg(home)
        .arg("version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .map_err(|error| fail(format!("could not run the version check: {error}")))?;
    let deadline = Instant::now() + timeout;
    let timed_out = || {
        fail(format!(
            "the version check printed no version within {}; killed it",
            humantime::format_duration(timeout)
        ))
    };
    let (sender, printed) = mpsc::channel();
    if let Some(stdout) = child.stdout.take() {
        thread::spawn(move || {
            let mut out = Vec::new();
            let _ = stdout.take(VERSION_BYTES).read_to_end(&mut out);
            let _ = sender.send(out);
        });
    }
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if Instant::now() < deadline => thread::sleep(POLL),
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(timed_out());
            }
            Err(error) => return Err(fail(format!("the version check failed: {error}"))),
        }
    };
    match Ended::of(status) {
        Ended::Code(0) => {}
        ended => return Err(fail(format!("the version check {}", ended.text()))),
    }
    let out = printed
        .recv_timeout(deadline.saturating_duration_since(Instant::now()))
        .map_err(|_| timed_out())?;
    let out = String::from_utf8_lossy(&out);
    let line = out
        .strip_suffix('\n')
        .map_or(&*out, |line| line.strip_suffix('\r').unwrap_or(line));
    if line.is_empty() {
        return Err(fail("the version check printed no version".into()));
    }
    Version::parse(line).ok_or_else(|| {
        fail(format!(
            "the version check printed {line:?}, which is not a version name"
        ))
    })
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
            path: dir.join(format!(".stage-{}.{RUNTIME}", process::id())),
        };
        let copied = fs::copy(file, &temp.path).and_then(|_| File::open(&temp.path)?.sync_all());
        copied.map_err(|error| {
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
