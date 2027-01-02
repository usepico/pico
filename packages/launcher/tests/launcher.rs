#![cfg(unix)]

use std::{
    collections::HashMap,
    ffi::OsStr,
    fs::{self, File},
    io::{self, Read, Write},
    os::{
        fd::AsRawFd,
        unix::fs::{PermissionsExt, symlink},
    },
    path::{Path, PathBuf},
    process::{Child, Command, Output, Stdio},
    sync::atomic::{AtomicU32, Ordering},
    thread::sleep,
    time::{Duration, Instant, SystemTime},
};

use serde_json::{Value, json};

const LAUNCHER: &str = env!("CARGO_BIN_EXE_pico-launcher");
const USAGE: &str = "usage: pico-launcher --home <dir> [--log-file <file>]
   or: pico-launcher stage --home <dir> <release>
   or: pico-launcher status --home <dir>";

fn fake_daemon() -> PathBuf {
    let fake = Path::new(LAUNCHER)
        .parent()
        .unwrap()
        .join("examples/fake_daemon");
    assert!(fake.exists(), "cargo test builds {}", fake.display());
    fake
}

// The arguments a release's Bun gets from usepico and pico-launcher, up to the runtime's own.
fn release_argv(release: &Path, home: &Path) -> String {
    let release = release.display();
    format!(
        "--no-env-file --config={release}/bunfig.toml --tsconfig-override={release}/tsconfig.json \
         {release}/packages/runtime/src/main.ts --home {}",
        home.display()
    )
}

fn wait_for<T>(what: &str, timeout: Duration, mut found: impl FnMut() -> Option<T>) -> T {
    let until = Instant::now() + timeout;
    loop {
        if let Some(value) = found() {
            return value;
        }
        assert!(Instant::now() < until, "timed out waiting for {what}");
        sleep(Duration::from_millis(10));
    }
}

// Pinned to one CPU, the launcher's threads and its daemon share it fairly, so a deletion on one
// thread cannot finish while the spawn on another waits for a CPU.
#[cfg(target_os = "linux")]
fn pin_to_one_cpu(command: &mut Command) {
    use std::os::unix::process::CommandExt;
    // SAFETY: the closure calls only async-signal-safe libc functions on its own stack.
    unsafe {
        command.pre_exec(|| {
            let size = std::mem::size_of::<libc::cpu_set_t>();
            let mut allowed: libc::cpu_set_t = std::mem::zeroed();
            if libc::sched_getaffinity(0, size, &mut allowed) != 0 {
                return Err(io::Error::last_os_error());
            }
            let nth = libc::getpid() as usize % libc::CPU_COUNT(&allowed) as usize;
            let cpu = (0..libc::CPU_SETSIZE as usize)
                .filter(|cpu| libc::CPU_ISSET(*cpu, &allowed))
                .nth(nth)
                .unwrap();
            let mut one: libc::cpu_set_t = std::mem::zeroed();
            libc::CPU_SET(cpu, &mut one);
            if libc::sched_setaffinity(0, size, &one) != 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        });
    }
}

#[cfg(not(target_os = "linux"))]
fn pin_to_one_cpu(_: &mut Command) {}

const WAIT: Duration = Duration::from_secs(60);

#[derive(Debug)]
struct LogLine {
    at: SystemTime,
    version: String,
    pid: Option<u32>,
    event: String,
    ended: Option<String>,
    attempt: Option<u32>,
}

struct Sandbox {
    root: PathBuf,
    home: PathBuf,
}

impl Sandbox {
    fn new(name: &str) -> Self {
        static SEQ: AtomicU32 = AtomicU32::new(0);
        let root = std::env::temp_dir().join(format!(
            "pico-launcher-test-{name}-{}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = fs::remove_dir_all(&root);
        let home = root.join("h");
        fs::create_dir_all(&home).unwrap();
        Self {
            root: fs::canonicalize(&root).unwrap(),
            home: fs::canonicalize(&home).unwrap(),
        }
    }

    fn version_dir(&self, version: &str) -> PathBuf {
        self.home.join("versions").join(version)
    }

    fn install(&self, version: &str, plan: &[&str]) {
        let dir = self.version_dir(version);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("plan"), plan.join("\n")).unwrap();
        symlink(fake_daemon(), dir.join("pico-runtime")).unwrap();
    }

    fn write_launch_json(&self, text: &str) {
        fs::create_dir_all(self.home.join("state")).unwrap();
        fs::write(self.home.join("state/launch.json"), text).unwrap();
    }

    fn set_current(&self, version: &str) {
        self.write_launch_json(&format!(r#"{{"current":"{version}"}}"#));
    }

    fn candidate(&self, name: &str, answer: &str) -> PathBuf {
        let release = self.root.join("candidates").join(name);
        fs::create_dir_all(&release).unwrap();
        fs::write(release.join("version"), answer).unwrap();
        let runtime = release.join("pico-runtime");
        if !runtime.exists() {
            symlink(fake_daemon(), &runtime).unwrap();
        }
        release
    }

    fn script(&self, name: &str, script: &str) -> PathBuf {
        let release = self.root.join("candidates").join(name);
        fs::create_dir_all(&release).unwrap();
        let runtime = release.join("pico-runtime");
        fs::write(&runtime, format!("#!/bin/sh\n{script}\n")).unwrap();
        fs::set_permissions(&runtime, fs::Permissions::from_mode(0o755)).unwrap();
        release
    }

    fn plan(&self, version: &str, plan: &[&str]) {
        fs::write(self.version_dir(version).join("plan"), plan.join("\n")).unwrap();
    }

    fn cli_command(&self, subcommand: &str, args: &[&OsStr]) -> Command {
        let mut command = Command::new(LAUNCHER);
        command
            .arg(subcommand)
            .arg("--home")
            .arg(&self.home)
            .args(args)
            .stdin(Stdio::null());
        command
    }

    fn cli(&self, subcommand: &str, args: &[&OsStr]) -> Output {
        self.cli_command(subcommand, args).output().unwrap()
    }

    fn stage_command(&self, release: &Path, flags: &[&str]) -> Command {
        let args: Vec<&OsStr> = flags
            .iter()
            .map(OsStr::new)
            .chain([release.as_os_str()])
            .collect();
        self.cli_command("stage", &args)
    }

    fn stage(&self, release: &Path, flags: &[&str]) -> (i32, String, String) {
        let output = self.stage_command(release, flags).output().unwrap();
        (
            output.status.code().unwrap(),
            String::from_utf8(output.stdout).unwrap(),
            String::from_utf8(output.stderr).unwrap(),
        )
    }

    fn status(&self) -> Value {
        let output = self.cli("status", &[]);
        assert_eq!(output.status.code(), Some(0), "{output:?}");
        let stdout = String::from_utf8(output.stdout).unwrap();
        assert_eq!(stdout.lines().count(), 1, "{stdout}");
        serde_json::from_str(&stdout).unwrap()
    }

    // The version slots and whether a launcher runs, for tests about the slots.
    fn slots(&self) -> Value {
        let mut status = self.status();
        let fields = status.as_object_mut().unwrap();
        let runs = !fields.remove("launcher").unwrap().is_null();
        fields.remove("exited").unwrap();
        fields.insert("launcher".into(), json!(runs));
        status
    }

    fn launch_json(&self) -> String {
        fs::read_to_string(self.home.join("state/launch.json")).unwrap()
    }

    fn versions(&self) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(self.home.join("versions"))
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect();
        names.sort();
        names
    }

    // The launcher deletes a version's files while it supervises.
    fn wait_versions(&self, left: &[&str]) {
        wait_for("the deletion of the other versions", WAIT, || {
            (self.versions() == left).then_some(())
        });
    }

    // Deleting them takes many times as long as a spawn.
    fn fill(&self, version: &str) {
        let packages = self.version_dir(version).join("packages");
        fs::create_dir(&packages).unwrap();
        for n in 0..20_000 {
            File::create(packages.join(n.to_string())).unwrap();
        }
    }

    // When the last version directory came or went.
    fn versions_changed(&self) -> SystemTime {
        let versions = fs::metadata(self.home.join("versions")).unwrap();
        versions.modified().unwrap()
    }

    fn command(&self, flags: &[&str]) -> Command {
        let mut command = Command::new(LAUNCHER);
        command.arg("--home").arg(&self.home).args(flags);
        command
    }

    fn launch(&self, flags: &[&str]) -> Launcher {
        Launcher::start(self.command(flags), &self.root)
    }

    fn run(&self) -> (i32, String) {
        run(self.command(&[]), &self.root)
    }

    fn events(&self, version: &str) -> String {
        fs::read_to_string(self.version_dir(version).join("events")).unwrap_or_default()
    }

    // The launch history without its ready lines, which most tests leave aside.
    fn log(&self) -> Vec<LogLine> {
        self.full_log()
            .into_iter()
            .filter(|line| line.event != "ready")
            .collect()
    }

    fn full_log(&self) -> Vec<LogLine> {
        fs::read_to_string(self.home.join("state/launch.log"))
            .unwrap_or_default()
            .split_inclusive('\n')
            .filter_map(|line| line.strip_suffix('\n'))
            .map(|line| {
                let (at, fields) = line.split_once(' ').unwrap();
                let fields: HashMap<&str, &str> = fields
                    .split(' ')
                    .map(|field| field.split_once('=').unwrap())
                    .collect();
                LogLine {
                    at: humantime::parse_rfc3339(at).unwrap(),
                    version: fields["version"].to_owned(),
                    pid: fields.get("pid").map(|pid| pid.parse().unwrap()),
                    attempt: fields
                        .get("attempt")
                        .or(fields.get("attempts"))
                        .map(|attempt| attempt.parse().unwrap()),
                    event: fields["event"].to_owned(),
                    ended: fields
                        .get("code")
                        .map(|code| format!("code={code}"))
                        .or_else(|| {
                            fields
                                .get("signal")
                                .map(|signal| format!("signal={signal}"))
                        }),
                }
            })
            .collect()
    }

    fn wait_log(&self, what: &str, done: impl Fn(&[LogLine]) -> bool) -> Vec<LogLine> {
        wait_for(what, WAIT, || Some(self.log()).filter(|log| done(log)))
    }

    // The ready line and the spawn line come from different threads, so a test that has seen
    // one waits for the other before it reads the pid.
    fn daemon_pid(&self) -> u32 {
        self.wait_log("the spawn", |log| !log.is_empty())[0]
            .pid
            .unwrap()
    }

    fn spawns(log: &[LogLine]) -> Vec<&LogLine> {
        log.iter().filter(|line| line.event == "spawn").collect()
    }
}

impl Drop for Sandbox {
    fn drop(&mut self) {
        for entry in fs::read_dir(self.home.join("versions"))
            .into_iter()
            .flatten()
        {
            let events =
                fs::read_to_string(entry.unwrap().path().join("events")).unwrap_or_default();
            for pid in events
                .lines()
                .filter_map(|line| line.strip_prefix("grandchild pid="))
            {
                // SAFETY: the pid is a sleep that the fake daemon started for this test.
                unsafe { libc::kill(pid.parse().unwrap(), libc::SIGKILL) };
            }
        }
        let _ = fs::remove_dir_all(&self.root);
    }
}

fn millis_between(from: &LogLine, to: &LogLine) -> u128 {
    to.at.duration_since(from.at).unwrap().as_millis()
}

fn restart_delays(log: &[LogLine]) -> Vec<u128> {
    log.windows(2)
        .filter(|pair| {
            matches!(pair[0].event.as_str(), "exit" | "spawn-failed")
                && matches!(pair[1].event.as_str(), "spawn" | "spawn-failed")
        })
        .map(|pair| millis_between(&pair[0], &pair[1]))
        .collect()
}

// The delays the launcher says it waits, in the order it says them.
fn announced_delays(stderr: &str) -> Vec<u128> {
    stderr
        .lines()
        .filter_map(|line| {
            let (_, delay) = line
                .rsplit_once("; restarting in ")
                .or_else(|| line.rsplit_once("; retrying in "))?;
            Some(humantime::parse_duration(delay).unwrap().as_millis())
        })
        .collect()
}

// A delay has no upper bound a loaded machine cannot pass, so the launcher's own word for each
// delay stands for it, and the log shows that it waited at least that long.
fn assert_delays(launcher: &Launcher, delays: &[u128], expected: &[u128]) {
    let announced = wait_for("the announced delays", WAIT, || {
        Some(announced_delays(&launcher.stderr())).filter(|said| said.len() >= expected.len())
    });
    assert_eq!(announced, expected, "{}", launcher.stderr());
    assert_eq!(delays.len(), expected.len(), "{delays:?}");
    for (delay, expected) in delays.iter().zip(expected) {
        assert!(
            *delay + 2 >= *expected,
            "delays {delays:?}, expected {expected:?}"
        );
    }
}

struct Launcher {
    child: Child,
    stdout: PathBuf,
    stderr: PathBuf,
}

impl Launcher {
    fn start(mut command: Command, root: &Path) -> Self {
        static SEQ: AtomicU32 = AtomicU32::new(0);
        let n = SEQ.fetch_add(1, Ordering::SeqCst);
        let stdout = root.join(format!("launcher-{n}.stdout"));
        let stderr = root.join(format!("launcher-{n}.stderr"));
        let child = command
            .stdin(Stdio::null())
            .stdout(File::create(&stdout).unwrap())
            .stderr(File::create(&stderr).unwrap())
            .spawn()
            .unwrap();
        Self {
            child,
            stdout,
            stderr,
        }
    }

    fn stdout(&self) -> String {
        fs::read_to_string(&self.stdout).unwrap()
    }

    fn stderr(&self) -> String {
        fs::read_to_string(&self.stderr).unwrap()
    }

    fn signal(&self, signal: libc::c_int) {
        // SAFETY: the launcher is this test's unreaped child.
        assert_eq!(
            unsafe { libc::kill(self.child.id() as libc::pid_t, signal) },
            0
        );
    }

    fn running(&mut self) -> bool {
        self.child.try_wait().unwrap().is_none()
    }

    fn exit_code(&mut self) -> i32 {
        wait_for("the launcher to exit", WAIT, || {
            self.child.try_wait().unwrap()
        })
        .code()
        .unwrap()
    }
}

impl Drop for Launcher {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn alive(pid: u32) -> bool {
    // SAFETY: signal 0 only checks that the process exists.
    unsafe { libc::kill(pid as libc::pid_t, 0) == 0 }
}

fn run(command: Command, root: &Path) -> (i32, String) {
    let mut launcher = Launcher::start(command, root);
    let code = launcher.exit_code();
    (code, launcher.stderr())
}

#[test]
fn the_current_version_starts_with_the_absolute_home_and_its_output_reaches_the_launcher() {
    let sandbox = Sandbox::new("start");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let mut command = Command::new(LAUNCHER);
    command.current_dir(&sandbox.root).args(["--home", "h"]);
    let launcher = Launcher::start(command, &sandbox.root);

    let log = sandbox.wait_log("a spawn", |log| !log.is_empty());
    let spawn = &log[0];
    let pid = spawn.pid.unwrap();
    assert_eq!(
        (spawn.version.as_str(), spawn.event.as_str()),
        ("v1", "spawn")
    );
    let stdout = wait_for("the ready line", WAIT, || {
        Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready\n"))
    });
    assert!(stdout.contains(&format!("fake-daemon {pid} on stdout\n")));
    wait_for("the daemon's stderr", WAIT, || {
        Some(launcher.stderr())
            .filter(|err| err.contains(&format!("fake-daemon {pid} on stderr\n")))
    });
    assert_eq!(
        sandbox.events("v1"),
        format!(
            "start pid={pid} argv={} daemon\n",
            release_argv(&sandbox.version_dir("v1"), &sandbox.home)
        )
    );
}

#[test]
fn the_daemon_gets_the_launcher_s_pid_in_pico_launcher_pid() {
    let sandbox = Sandbox::new("launcher-pid");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let launcher = sandbox.launch(&[]);

    let pid = sandbox.wait_log("a spawn", |log| !log.is_empty())[0]
        .pid
        .unwrap();
    let told = wait_for("the daemon's start", WAIT, || {
        fs::read_to_string(
            sandbox
                .version_dir("v1")
                .join(format!("launcher-pid.{pid}")),
        )
        .ok()
    });
    assert_eq!(told, launcher.child.id().to_string());
}

#[test]
fn a_home_through_a_symlink_and_dot_dot_is_the_one_the_runtime_resolves_lexically() {
    let sandbox = Sandbox::new("dot-dot");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let elsewhere = sandbox.root.join("elsewhere/deep");
    fs::create_dir_all(&elsewhere).unwrap();
    symlink(&elsewhere, sandbox.root.join("link")).unwrap();
    let mut command = Command::new(LAUNCHER);
    command.arg("--home").arg(sandbox.root.join("link/../h"));
    let _launcher = Launcher::start(command, &sandbox.root);

    let log = sandbox.wait_log("a spawn", |log| !log.is_empty());
    let events = wait_for("the daemon's start", WAIT, || {
        Some(sandbox.events("v1")).filter(|events| !events.is_empty())
    });
    assert_eq!(
        events,
        format!(
            "start pid={} argv={} daemon\n",
            log[0].pid.unwrap(),
            release_argv(&sandbox.version_dir("v1"), &sandbox.home)
        )
    );
    assert!(!sandbox.root.join("elsewhere/h").exists());
}

// Lets the nth run end once --stable-ms 3000 has passed since its ready line.
fn run_for_the_stable_time(sandbox: &Sandbox, nth_run: usize) {
    wait_for("the stable run's ready line", WAIT, || {
        let log = sandbox.full_log();
        let spawned = log
            .iter()
            .filter(|line| line.event == "spawn")
            .nth(nth_run - 1)?;
        log.iter()
            .any(|line| line.event == "ready" && line.pid == spawned.pid)
            .then_some(())
    });
    sleep(Duration::from_millis(3100));
    fs::write(sandbox.version_dir("v1").join("stable"), "").unwrap();
}

#[test]
fn crashes_back_off_doubling_and_a_stable_run_starts_the_delays_over() {
    let sandbox = Sandbox::new("backoff");
    sandbox.install(
        "v1",
        &[
            "ready exit=1",
            "ready exit=1",
            "ready exit=1",
            "ready await=stable exit=1",
            "ready exit=1",
            "ready",
        ],
    );
    sandbox.set_current("v1");
    let launcher = sandbox.launch(&["--backoff-ms", "200", "--stable-ms", "3000"]);
    run_for_the_stable_time(&sandbox, 4);

    let log = sandbox.wait_log("six spawns", |log| Sandbox::spawns(log).len() == 6);
    assert_delays(&launcher, &restart_delays(&log), &[200, 400, 800, 200, 400]);
    assert!(
        log.iter()
            .filter(|line| line.event == "exit")
            .all(|line| line.ended.as_deref() == Some("code=1"))
    );
}

#[test]
fn exit_3_respawns_at_once_with_the_current_version_read_again() {
    let sandbox = Sandbox::new("restart");
    sandbox.install("v1", &["ready await=go exit=3"]);
    sandbox.install("v2", &["ready"]);
    sandbox.write_launch_json(r#"{"current":"v1","previous":"v2"}"#);
    let _launcher = sandbox.launch(&["--backoff-ms", "60000"]);

    sandbox.wait_log("the v1 spawn", |log| !log.is_empty());
    sandbox.set_current("v2");
    fs::write(sandbox.version_dir("v1").join("go"), "").unwrap();
    let log = sandbox.wait_log("the v2 spawn", |log| Sandbox::spawns(log).len() == 2);
    let versions: Vec<_> = log
        .iter()
        .map(|line| (line.version.as_str(), line.event.as_str()))
        .collect();
    assert_eq!(versions, [("v1", "spawn"), ("v1", "exit"), ("v2", "spawn")]);
    assert!(millis_between(&log[1], &log[2]) < 30000, "{log:?}");
    wait_for("v2 to start", WAIT, || {
        Some(sandbox.events("v2")).filter(|events| events.starts_with("start "))
    });
}

#[test]
fn exit_3_keeps_the_crash_count() {
    let sandbox = Sandbox::new("restart-keeps");
    sandbox.install("v1", &["exit=1", "exit=1", "exit=3", "exit=1", "ready"]);
    sandbox.set_current("v1");
    let launcher = sandbox.launch(&["--backoff-ms", "200"]);

    let log = sandbox.wait_log("five spawns", |log| Sandbox::spawns(log).len() == 5);
    let delays = restart_delays(&log);
    assert_delays(
        &launcher,
        &[delays[0], delays[1], delays[3]],
        &[200, 400, 800],
    );
}

#[test]
fn a_stable_run_that_ends_with_exit_3_starts_the_delays_over() {
    let sandbox = Sandbox::new("restart-stable");
    sandbox.install(
        "v1",
        &[
            "exit=1",
            "exit=1",
            "ready await=stable exit=3",
            "exit=1",
            "ready",
        ],
    );
    sandbox.set_current("v1");
    let launcher = sandbox.launch(&["--backoff-ms", "200", "--stable-ms", "3000"]);
    run_for_the_stable_time(&sandbox, 3);

    let log = sandbox.wait_log("five spawns", |log| Sandbox::spawns(log).len() == 5);
    let delays = restart_delays(&log);
    assert_delays(
        &launcher,
        &[delays[0], delays[1], delays[3]],
        &[200, 400, 200],
    );
}

#[test]
fn exit_0_64_and_78_end_the_launcher_with_the_same_code() {
    let mut lingered = Vec::new();
    for code in [0, 64, 78] {
        let sandbox = Sandbox::new("final");
        sandbox.install("v1", &[&format!("ready exit={code}")]);
        sandbox.set_current("v1");
        let mut launcher = sandbox.launch(&["--backoff-ms", "60000"]);

        assert_eq!(launcher.exit_code(), code);
        let exited = SystemTime::now();
        let log = sandbox.log();
        lingered.push(exited.duration_since(log[1].at).unwrap());
        let events: Vec<_> = log
            .iter()
            .map(|line| (line.event.clone(), line.ended.clone()))
            .collect();
        assert_eq!(
            events,
            [
                ("spawn".to_owned(), None),
                ("exit".to_owned(), Some(format!("code={code}")))
            ]
        );
    }
    // A launcher that waits out the 1 s drain lingers 1 s or more after all three exits; load must delay all three to fail a correct one.
    let least = lingered.iter().min().unwrap();
    assert!(*least < Duration::from_millis(900), "{lingered:?}");
}

#[test]
fn exit_75_is_retried_after_the_backoff() {
    let sandbox = Sandbox::new("locked");
    sandbox.install("v1", &["exit=75", "ready"]);
    sandbox.set_current("v1");
    let mut launcher = sandbox.launch(&["--backoff-ms", "300"]);

    let log = sandbox.wait_log("the retry", |log| Sandbox::spawns(log).len() == 2);
    assert_eq!(log[1].ended.as_deref(), Some("code=75"));
    assert_delays(&launcher, &restart_delays(&log), &[300]);
    let retry = log[2].pid.unwrap();
    wait_for("the retry to start", WAIT, || {
        Some(sandbox.events("v1")).filter(|events| events.contains(&format!("start pid={retry} ")))
    });
    assert!(launcher.running());
}

#[test]
fn a_daemon_without_a_ready_line_is_killed_at_the_ready_timeout_and_restarted_after_the_backoff() {
    let sandbox = Sandbox::new("no-ready");
    sandbox.install("v1", &["", "ready"]);
    sandbox.set_current("v1");
    let launcher = sandbox.launch(&["--ready-timeout-ms", "400", "--backoff-ms", "300"]);

    let log = sandbox.wait_log("the restart", |log| Sandbox::spawns(log).len() == 2);
    assert_eq!(log[1].ended.as_deref(), Some("signal=9"));
    let up = millis_between(&log[0], &log[1]);
    assert!((400..30000).contains(&up), "killed after {up} ms");
    assert_delays(&launcher, &restart_delays(&log), &[300]);
    assert!(!alive(log[0].pid.unwrap()));
    assert!(
        launcher
            .stderr()
            .contains("printed no ready line within 400ms; killing it")
    );
}

#[test]
fn a_ready_line_counts_only_at_the_start_of_a_line() {
    let sandbox = Sandbox::new("long-line");
    sandbox.install("v1", &["long-ready=65536", "ready"]);
    sandbox.set_current("v1");
    let _launcher = sandbox.launch(&["--ready-timeout-ms", "500", "--backoff-ms", "100"]);

    let log = sandbox.wait_log("the restart", |log| Sandbox::spawns(log).len() == 2);
    assert_eq!(log[1].ended.as_deref(), Some("signal=9"));
}

#[test]
fn output_written_just_before_an_exit_reaches_the_launcher() {
    let sandbox = Sandbox::new("drain");
    sandbox.install("v1", &["ready spew=20000 exit=0"]);
    sandbox.set_current("v1");
    let mut launcher = sandbox.launch(&[]);

    assert_eq!(launcher.exit_code(), 0);
    let stdout = launcher.stdout();
    let lines: Vec<_> = stdout
        .lines()
        .filter(|line| line.starts_with("line "))
        .collect();
    assert_eq!(lines.len(), 20000);
    assert_eq!(lines.last(), Some(&"line 19999"));
}

#[test]
fn a_grandchild_holding_the_daemon_s_output_does_not_hold_the_launcher() {
    let sandbox = Sandbox::new("grandchild");
    sandbox.install("v1", &["ready orphan exit=0"]);
    sandbox.set_current("v1");
    let started = Instant::now();
    let mut launcher = sandbox.launch(&[]);

    assert_eq!(launcher.exit_code(), 0);
    let took = started.elapsed();
    assert!(sandbox.events("v1").contains("grandchild pid="));
    assert!(took < Duration::from_secs(5), "{took:?}");
}

#[test]
fn exit_3_respawns_at_once_while_a_grandchild_holds_the_old_output() {
    let sandbox = Sandbox::new("restart-grandchild");
    sandbox.install("v1", &["ready heartbeat exit=3", "ready"]);
    sandbox.set_current("v1");
    let _launcher = sandbox.launch(&["--backoff-ms", "60000", "--stop-grace-ms", "60000"]);

    let log = sandbox.wait_log("the respawn", |log| Sandbox::spawns(log).len() == 2);
    assert!(sandbox.events("v1").contains("grandchild pid="));
    assert!(millis_between(&log[0], &log[2]) < 30000, "{log:?}");
}

#[test]
fn a_grandchild_holding_the_old_output_adds_nothing_to_the_uptime() {
    let sandbox = Sandbox::new("uptime-grandchild");
    sandbox.install(
        "v1",
        &[
            "exit=1",
            "exit=1",
            "ready sleep=100 heartbeat exit=1",
            "ready",
        ],
    );
    sandbox.set_current("v1");
    let launcher = sandbox.launch(&[
        "--backoff-ms",
        "200",
        "--stable-ms",
        "5000",
        "--stop-grace-ms",
        "8000",
    ]);

    let log = sandbox.wait_log("four spawns", |log| Sandbox::spawns(log).len() == 4);
    assert!(sandbox.events("v1").contains("grandchild pid="));
    assert_delays(&launcher, &restart_delays(&log), &[200, 400, 800]);
}

#[test]
fn a_slow_reader_of_the_launcher_s_output_gets_all_of_it() {
    let sandbox = Sandbox::new("slow-reader");
    sandbox.install("v1", &["ready bytes=120000 exit=0"]);
    sandbox.set_current("v1");
    let stderr = sandbox.root.join("launcher.stderr");
    let mut launcher = Launcher {
        child: sandbox
            .command(&[])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(File::create(&stderr).unwrap())
            .spawn()
            .unwrap(),
        stdout: PathBuf::new(),
        stderr,
    };
    let mut stdout = launcher.child.stdout.take().unwrap();

    let mut received = 0;
    let mut buffer = [0; 4096];
    let mut longest_gap = Duration::ZERO;
    let mut last_read = None::<Instant>;
    loop {
        let read = stdout.read(&mut buffer).unwrap();
        if let Some(last) = last_read {
            longest_gap = longest_gap.max(last.elapsed());
        }
        last_read = Some(Instant::now());
        if read == 0 {
            break;
        }
        received += buffer[..read].iter().filter(|byte| **byte == b'x').count();
        sleep(Duration::from_millis(150));
    }
    assert_eq!(launcher.exit_code(), 0);
    // The launcher times its 1 s limit on its own side, so its wait for a CPU adds to the reader's gap.
    assert!(
        received == 120_000 || longest_gap >= Duration::from_millis(500),
        "received {received} of 120000 bytes with at most {longest_gap:?} between reads: {}",
        launcher.stderr()
    );
}

#[test]
fn a_stop_that_arrives_with_the_daemon_s_exit_wins() {
    for _ in 0..3 {
        let sandbox = Sandbox::new("stop-race");
        sandbox.install("v1", &["ready await=go exit=78"]);
        sandbox.set_current("v1");
        let mut launcher = sandbox.launch(&[]);
        wait_for("the ready line", WAIT, || {
            Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready"))
        });

        launcher.signal(libc::SIGSTOP);
        fs::write(sandbox.version_dir("v1").join("go"), "").unwrap();
        wait_for("the daemon to exit", WAIT, || {
            Some(sandbox.events("v1")).filter(|events| events.contains("exit pid="))
        });
        sleep(Duration::from_millis(200));
        launcher.signal(libc::SIGTERM);
        launcher.signal(libc::SIGCONT);
        assert_eq!(launcher.exit_code(), 0);
    }
}

fn stop_and_continue(pid: u32) {
    for signal in [libc::SIGSTOP, libc::SIGCONT] {
        // SAFETY: the pid is a fake daemon this test started.
        assert_eq!(unsafe { libc::kill(pid as libc::pid_t, signal) }, 0);
        sleep(Duration::from_millis(300));
    }
}

#[test]
fn a_daemon_that_was_stopped_and_continued_still_stops_on_sigterm() {
    let sandbox = Sandbox::new("stop-continue");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let mut launcher = sandbox.launch(&[]);
    wait_for("the ready line", WAIT, || {
        Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready"))
    });
    let pid = sandbox.daemon_pid();

    stop_and_continue(pid);
    launcher.signal(libc::SIGTERM);

    assert_eq!(launcher.exit_code(), 0);
    assert!(
        sandbox
            .events("v1")
            .contains(&format!("sigterm pid={pid}\n"))
    );
}

#[test]
fn a_daemon_that_was_stopped_and_continued_is_restarted_after_it_is_killed() {
    let sandbox = Sandbox::new("kill-continue");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let launcher = sandbox.launch(&[]);
    wait_for("the ready line", WAIT, || {
        Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready"))
    });
    let pid = sandbox.daemon_pid();

    stop_and_continue(pid);
    // SAFETY: the pid is the fake daemon this test started.
    unsafe { libc::kill(pid as libc::pid_t, libc::SIGKILL) };

    let log = sandbox.wait_log("a second spawn", |log| Sandbox::spawns(log).len() == 2);
    assert_eq!(log[1].ended.as_deref(), Some("signal=9"));
}

#[test]
fn a_daemon_that_exits_at_once_is_noticed_on_every_launch() {
    let sandbox = Sandbox::new("exit-at-once");
    sandbox.install("v1", &["exit=3"]);
    sandbox.set_current("v1");
    let _launcher = sandbox.launch(&[]);

    for exits in 1..=100 {
        sandbox.wait_log("the next exit", |log| {
            log.iter().filter(|line| line.event == "exit").count() >= exits
        });
    }
}

#[test]
fn a_second_launcher_on_the_home_is_refused_and_the_first_keeps_running() {
    let sandbox = Sandbox::new("second");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let mut first = sandbox.launch(&[]);
    let log = sandbox.wait_log("the spawn", |log| !log.is_empty());

    let (code, stderr) = sandbox.run();
    assert_eq!(code, 75);
    assert_eq!(
        stderr,
        format!(
            "pico-launcher: another launcher holds {}\n",
            sandbox.home.display()
        )
    );
    sleep(Duration::from_millis(300));
    assert!(first.running());
    assert!(alive(log[0].pid.unwrap()));
    assert_eq!(sandbox.log().len(), 1);
}

#[test]
fn the_lock_is_taken_before_any_version_is_read() {
    let sandbox = Sandbox::new("lock-first");
    fs::create_dir_all(sandbox.home.join("state")).unwrap();
    let lock = File::create(sandbox.home.join("state/launcher.lock")).unwrap();
    lock.try_lock().unwrap();

    assert_eq!(sandbox.run().0, 75);
}

#[test]
fn without_a_usable_launch_json_the_launcher_exits_78_and_says_why() {
    let sandbox = Sandbox::new("no-version");
    let home = sandbox.home.display().to_string();
    let file = format!("{home}/state/launch.json");
    let (code, stderr) = sandbox.run();
    assert_eq!(
        (code, stderr),
        (
            78,
            format!("pico-launcher: no version is installed in {home}: {file} does not exist\n")
        )
    );
    let cases = [
        (
            "{}",
            format!("no version is installed in {home}: {file} names no current version"),
        ),
        (
            r#"{"current":null}"#,
            format!("no version is installed in {home}: {file} names no current version"),
        ),
        (
            "{",
            format!("{file}: EOF while parsing an object at line 1 column 1"),
        ),
        (
            r#"{"current":"../v1"}"#,
            format!(
                r#"{file}: current "../v1" is not a version name: it may use only a-z, 0-9, '.', '_', '+' and '-'"#
            ),
        ),
        (
            r#"{"current":""}"#,
            format!(r#"{file}: current "" is not a version name: it is empty"#),
        ),
        (
            r#"{"current":"C:evil"}"#,
            format!(
                r#"{file}: current "C:evil" is not a version name: it may use only a-z, 0-9, '.', '_', '+' and '-'"#
            ),
        ),
        (
            r#"{"current":"v1\nevent=exit code=0"}"#,
            format!(
                r#"{file}: current "v1\nevent=exit code=0" is not a version name: it may use only a-z, 0-9, '.', '_', '+' and '-'"#
            ),
        ),
        (
            r#"{"current":1}"#,
            format!("{file}: current 1 is not a version name"),
        ),
    ];
    for (json, message) in cases {
        sandbox.write_launch_json(json);
        assert_eq!(
            sandbox.run(),
            (78, format!("pico-launcher: {message}\n")),
            "{json}"
        );
    }
}

#[test]
fn usage_errors_exit_64() {
    let sandbox = Sandbox::new("usage");
    for args in [
        &[][..],
        &["--home"],
        &["--home", "/h", "extra"],
        &["--home", "--verbose"],
        &["--version"],
        &["stage", "--home", "/h"],
        &["status", "--home", "/h", "extra"],
    ] {
        let mut command = Command::new(LAUNCHER);
        command.current_dir(&sandbox.root).args(args);
        let (code, stderr) = run(command, &sandbox.root);
        assert_eq!(code, 64, "{args:?}");
        assert!(stderr.ends_with(&format!("\n{USAGE}\n")), "{stderr}");
    }
}

#[test]
fn sigterm_and_sigint_stop_the_daemon_and_the_launcher_exits_0() {
    for signal in [libc::SIGTERM, libc::SIGINT] {
        let sandbox = Sandbox::new("stop");
        sandbox.install("v1", &["ready"]);
        sandbox.set_current("v1");
        let mut launcher = sandbox.launch(&[]);
        wait_for("the ready line", WAIT, || {
            Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready"))
        });
        let pid = sandbox.daemon_pid();

        launcher.signal(signal);
        assert_eq!(launcher.exit_code(), 0);
        assert!(
            sandbox
                .events("v1")
                .contains(&format!("sigterm pid={pid}\n"))
        );
        assert_eq!(sandbox.log()[1].ended.as_deref(), Some("code=0"));
    }
}

#[test]
fn with_a_log_file_the_launcher_appends_its_own_and_its_daemon_s_output_there() {
    let sandbox = Sandbox::new("log-file");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let file = sandbox.root.join("launcher.log");
    fs::write(&file, "earlier\n").unwrap();
    let mut launcher = sandbox.launch(&["--log-file", file.to_str().unwrap()]);
    let log = wait_for("the daemon's output in the log file", WAIT, || {
        Some(fs::read_to_string(&file).unwrap())
            .filter(|log| log.contains("on stderr\n") && log.contains("pico-daemon ready\n"))
    });
    let pid = sandbox.daemon_pid();
    assert!(log.starts_with("earlier\n"), "{log}");
    assert!(log.contains("pico-daemon ready\n"), "{log}");
    assert!(
        log.contains(&format!("fake-daemon {pid} on stdout\n")),
        "{log}"
    );
    launcher.signal(libc::SIGTERM);
    assert_eq!(launcher.exit_code(), 0);
    assert_eq!(
        (launcher.stdout(), launcher.stderr()),
        (String::new(), String::new())
    );

    sandbox.write_launch_json("[]");
    let (code, stderr) = run(
        sandbox.command(&["--log-file", file.to_str().unwrap()]),
        &sandbox.root,
    );
    assert_eq!((code, stderr), (78, String::new()));
    assert!(
        fs::read_to_string(&file)
            .unwrap()
            .ends_with(" is not an object\n"),
        "the launcher's own errors go to the log file too"
    );
}

#[test]
fn a_log_file_that_cannot_be_opened_ends_the_launcher_with_1_before_it_starts_a_daemon() {
    let sandbox = Sandbox::new("log-file-missing");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let file = sandbox.root.join("missing/launcher.log");
    let (code, stderr) = run(
        sandbox.command(&["--log-file", file.to_str().unwrap()]),
        &sandbox.root,
    );
    assert_eq!(code, 1);
    assert_eq!(
        stderr,
        format!(
            "pico-launcher: {}: No such file or directory (os error 2)\n",
            file.display()
        )
    );
    assert!(sandbox.log().is_empty());
}

#[test]
fn a_daemon_that_ignores_sigterm_is_killed_after_the_stop_grace() {
    let sandbox = Sandbox::new("grace");
    sandbox.install("v1", &["ready ignore-term"]);
    sandbox.set_current("v1");
    let mut launcher = sandbox.launch(&["--stop-grace-ms", "5000"]);
    wait_for("the ready line", WAIT, || {
        Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready"))
    });
    let pid = sandbox.daemon_pid();

    let stopped = Instant::now();
    launcher.signal(libc::SIGTERM);
    assert_eq!(launcher.exit_code(), 0);
    let took = stopped.elapsed();
    assert!(took >= Duration::from_millis(5000), "{took:?}");
    assert!(
        sandbox
            .events("v1")
            .contains(&format!("sigterm pid={pid}\n"))
    );
    assert_eq!(sandbox.log()[1].ended.as_deref(), Some("signal=9"));
}

#[test]
fn a_grandchild_that_keeps_writing_holds_the_launcher_no_longer_than_the_stop_grace() {
    let sandbox = Sandbox::new("heartbeat");
    sandbox.install("v1", &["ready heartbeat"]);
    sandbox.set_current("v1");
    let mut launcher = sandbox.launch(&["--stop-grace-ms", "5000"]);
    wait_for("the grandchild's output", WAIT, || {
        Some(launcher.stdout()).filter(|out| out.contains("beat\n"))
    });

    let stopped = Instant::now();
    launcher.signal(libc::SIGTERM);
    assert_eq!(launcher.exit_code(), 0);
    let took = stopped.elapsed();
    assert!(took < Duration::from_secs(30), "{took:?}");
    assert_eq!(sandbox.log()[1].ended.as_deref(), Some("code=0"));
}

#[test]
fn a_launcher_whose_stderr_nobody_reads_still_kills_a_silent_daemon_and_stops() {
    let sandbox = Sandbox::new("stalled-stderr");
    sandbox.install("v1", &["errbytes=1000000 ready"]);
    sandbox.set_current("v1");
    let (unread, stderr) = std::io::pipe().unwrap();
    let mut launcher = Launcher {
        child: sandbox
            .command(&["--ready-timeout-ms", "500", "--stop-grace-ms", "500"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(stderr)
            .spawn()
            .unwrap(),
        stdout: PathBuf::new(),
        stderr: PathBuf::new(),
    };

    let log = sandbox.wait_log("the silent daemon's exit", |log| log.len() >= 2);
    assert_eq!(log[1].ended.as_deref(), Some("signal=9"));
    launcher.signal(libc::SIGTERM);
    assert_eq!(launcher.exit_code(), 0);
    drop(unread);
}

#[test]
fn a_launch_log_that_cannot_be_written_is_reported_on_stderr() {
    let sandbox = Sandbox::new("no-log");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    fs::create_dir(sandbox.home.join("state/launch.log")).unwrap();
    let launcher = sandbox.launch(&[]);

    let failed = format!(
        "pico-launcher: {}: ",
        sandbox.home.join("state/launch.log").display()
    );
    wait_for("the failed launch.log write", WAIT, || {
        Some(launcher.stderr()).filter(|err| err.contains(&failed))
    });
}

#[test]
fn a_launch_log_that_cannot_be_written_does_not_stop_supervision_while_nobody_reads_stderr() {
    let sandbox = Sandbox::new("stalled-stderr-no-log");
    sandbox.install("v1", &["errbytes=1000000 ready"]);
    sandbox.set_current("v1");
    fs::create_dir(sandbox.home.join("state/launch.log")).unwrap();
    let (unread, stderr) = std::io::pipe().unwrap();
    let mut launcher = Launcher {
        child: sandbox
            .command(&["--ready-timeout-ms", "500", "--backoff-ms", "200"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(stderr)
            .spawn()
            .unwrap(),
        stdout: PathBuf::new(),
        stderr: PathBuf::new(),
    };

    wait_for("the silent daemon's restart", WAIT, || {
        Some(sandbox.events("v1")).filter(|events| events.matches("start pid=").count() >= 2)
    });
    launcher.signal(libc::SIGTERM);
    assert_eq!(launcher.exit_code(), 0);
    drop(unread);
}

#[test]
fn a_stop_during_the_backoff_exits_at_once() {
    let sandbox = Sandbox::new("stop-backoff");
    sandbox.install("v1", &["exit=1"]);
    sandbox.set_current("v1");
    let mut launcher = sandbox.launch(&["--backoff-ms", "60000"]);
    sandbox.wait_log("the exit", |log| log.len() == 2);

    let stopped = Instant::now();
    launcher.signal(libc::SIGTERM);
    assert_eq!(launcher.exit_code(), 0);
    assert!(stopped.elapsed() < Duration::from_millis(30000));
    assert_eq!(sandbox.log().len(), 2);
}

#[test]
fn a_killed_launcher_closes_the_daemon_s_stdin() {
    let sandbox = Sandbox::new("orphan");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let launcher = sandbox.launch(&[]);
    let pid = sandbox.wait_log("the spawn", |log| !log.is_empty())[0]
        .pid
        .unwrap();

    launcher.signal(libc::SIGKILL);
    wait_for("the daemon to see its stdin end", WAIT, || {
        Some(sandbox.events("v1"))
            .filter(|events| events.contains(&format!("stdin-eof pid={pid}\n")))
    });
}

#[test]
fn a_runtime_that_cannot_start_is_logged_and_retried_after_the_backoff() {
    let sandbox = Sandbox::new("missing");
    sandbox.set_current("v1");
    let launcher = sandbox.launch(&["--backoff-ms", "300"]);

    let log = sandbox.wait_log("a failed spawn", |log| !log.is_empty());
    assert_eq!(
        (log[0].version.as_str(), log[0].event.as_str(), log[0].pid),
        ("v1", "spawn-failed", None)
    );
    assert_eq!(
        launcher_status(&sandbox),
        (
            json!({"pid": launcher.child.id(), "daemon": null, "failures": [], "stopping": false}),
            Value::Null
        )
    );
    let runtime = sandbox.version_dir("v1").join("pico-runtime");
    wait_for("the error on stderr", WAIT, || {
        Some(launcher.stderr()).filter(|err| {
            err.contains(&format!(
                "pico-launcher: could not start {}: ",
                runtime.display()
            ))
        })
    });
    sandbox.install("v1", &["ready"]);
    let log = sandbox.wait_log("the spawn", |log| Sandbox::spawns(log).len() == 1);
    assert_eq!(log.last().unwrap().event, "spawn");
}

fn trail(log: &[LogLine]) -> Vec<(&str, &str, Option<u32>)> {
    log.iter()
        .map(|line| (line.version.as_str(), line.event.as_str(), line.attempt))
        .collect()
}

#[test]
fn stage_on_an_empty_home_moves_the_release_in_as_current_and_the_launcher_runs_it() {
    let sandbox = Sandbox::new("first-stage");
    let candidate = sandbox.candidate("v1", "print=v1");
    fs::create_dir(candidate.join("packages")).unwrap();
    fs::write(candidate.join("packages/source.ts"), "whole").unwrap();

    let (code, stdout, stderr) = sandbox.stage(&candidate, &[]);
    assert_eq!(
        (code, stdout.as_str()),
        (0, "installed v1 as current\n"),
        "{stderr}"
    );
    let installed = sandbox.version_dir("v1");
    assert_eq!(
        fs::read_to_string(installed.join("packages/source.ts")).unwrap(),
        "whole"
    );
    assert!(!candidate.exists());
    assert_eq!(
        sandbox.launch_json(),
        "{\"current\":\"v1\",\"previous\":null,\"staged\":null,\"running\":null}\n"
    );
    assert_eq!(sandbox.versions(), ["v1"]);
    let checked = sandbox.events("v1");
    assert!(
        checked.ends_with(&format!(
            " argv={} version\n",
            release_argv(&candidate, &sandbox.home)
        )),
        "{checked}"
    );

    sandbox.plan("v1", &["ready"]);
    let launcher = sandbox.launch(&[]);
    wait_for("the ready line", WAIT, || {
        Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready\n"))
    });
    assert_eq!(
        sandbox.slots(),
        json!({"current": "v1", "previous": null, "staged": null, "running": "v1", "launcher": true})
    );
}

#[test]
fn a_staged_version_starts_at_the_next_spawn_and_is_promoted_after_a_stable_run() {
    let sandbox = Sandbox::new("promote");
    sandbox.install("v0", &["ready"]);
    sandbox.install("v1", &["ready await=go exit=3", "ready"]);
    sandbox.install("stray", &["ready"]);
    sandbox.write_launch_json(r#"{"current":"v1","previous":"v0"}"#);
    let mut launcher = sandbox.launch(&["--stable-ms", "3000"]);
    wait_for("the ready line", WAIT, || {
        Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready\n"))
    });

    let (code, stdout, _) = sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    assert_eq!((code, stdout.as_str()), (0, "staged v2\n"));
    sandbox.plan("v2", &["await=up ready"]);
    assert_eq!(
        sandbox.slots(),
        json!({"current": "v1", "previous": "v0", "staged": {"version": "v2", "failures": []}, "running": "v1", "launcher": true})
    );
    sleep(Duration::from_millis(200));
    assert_eq!(trail(&sandbox.log()), [("v1", "spawn", None)]);

    fs::write(sandbox.version_dir("v1").join("go"), "").unwrap();
    let log = sandbox.wait_log("the v2 spawn", |log| log.len() == 3);
    assert_eq!(
        trail(&log)[1..],
        [("v1", "exit", None), ("v2", "spawn", Some(1))]
    );
    assert_eq!(
        sandbox.slots(),
        json!({"current": "v1", "previous": "v0", "staged": {"version": "v2", "failures": []}, "running": "v2", "launcher": true})
    );

    let released = SystemTime::now();
    fs::write(sandbox.version_dir("v2").join("up"), "").unwrap();

    let log = sandbox.wait_log("the promotion", |log| log.len() == 4);
    assert_eq!(trail(&log)[3], ("v2", "promoted", None));
    let trial = log[3].at.duration_since(released).unwrap_or_default();
    assert!(
        trial + Duration::from_millis(2) >= Duration::from_millis(3000),
        "promoted after {trial:?}"
    );
    assert_eq!(
        sandbox.slots(),
        json!({"current": "v2", "previous": "v1", "staged": null, "running": "v2", "launcher": true})
    );
    sandbox.wait_versions(&["v1", "v2"]);
    assert!(launcher.running());
    assert_eq!(sandbox.log().len(), 4);
}

#[test]
fn a_version_staged_during_a_trial_stops_its_promotion_and_gets_the_next_spawn() {
    let sandbox = Sandbox::new("newer-stage");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["await=up ready await=go exit=3"]);
    let launcher = sandbox.launch(&["--stable-ms", "3000"]);
    sandbox.wait_log("the v2 spawn", |log| !log.is_empty());

    sandbox.stage(&sandbox.candidate("v3", "print=v3"), &[]);
    sandbox.plan("v3", &["ready"]);
    fs::write(sandbox.version_dir("v2").join("up"), "").unwrap();
    wait_for("the ready line", WAIT, || {
        Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready\n"))
    });
    sleep(Duration::from_millis(3500));
    assert_eq!(trail(&sandbox.log()), [("v2", "spawn", Some(1))]);
    assert_eq!(
        sandbox.slots(),
        json!({"current": "v1", "previous": null, "staged": {"version": "v3", "failures": []}, "running": "v2", "launcher": true})
    );
    assert_eq!(sandbox.versions(), ["v1", "v2", "v3"]);

    fs::write(sandbox.version_dir("v2").join("go"), "").unwrap();
    let log = sandbox.wait_log("the v3 spawn", |log| log.len() == 3);
    assert_eq!(trail(&log)[2], ("v3", "spawn", Some(1)));
}

#[test]
fn a_superseded_trial_that_exits_78_backs_off_and_the_newer_version_gets_its_trial() {
    let sandbox = Sandbox::new("superseded-78");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["await=up ready await=go exit=78"]);
    let mut launcher = sandbox.launch(&["--stable-ms", "3000", "--backoff-ms", "100"]);
    sandbox.wait_log("the v2 spawn", |log| !log.is_empty());
    sandbox.stage(&sandbox.candidate("v3", "print=v3"), &[]);
    sandbox.plan("v3", &["ready"]);
    fs::write(sandbox.version_dir("v2").join("up"), "").unwrap();
    wait_for("the ready line", WAIT, || {
        Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready\n"))
    });
    sleep(Duration::from_millis(3500));

    fs::write(sandbox.version_dir("v2").join("go"), "").unwrap();
    let log = sandbox.wait_log("the v3 spawn", |log| log.len() == 3);
    assert_eq!(trail(&log)[2], ("v3", "spawn", Some(1)));
    assert_eq!(launcher.child.try_wait().unwrap(), None);
}

#[test]
fn a_staged_version_that_fails_every_start_is_started_normally_twice_then_restricted_and_rolled_back()
 {
    let sandbox = Sandbox::new("roll-back");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v3", "print=v3"), &[]);
    sandbox.plan("v3", &["exit=1"]);
    let mut launcher = sandbox.launch(&["--backoff-ms", "50"]);

    let log = sandbox.wait_log("the v1 spawn", |log| log.len() == 8);
    assert_eq!(
        trail(&log),
        [
            ("v3", "spawn", Some(1)),
            ("v3", "exit", None),
            ("v3", "spawn", Some(2)),
            ("v3", "exit", None),
            ("v3", "spawn", Some(3)),
            ("v3", "exit", None),
            ("v3", "rolled-back", Some(3)),
            ("v1", "spawn", None),
        ]
    );
    assert!(
        log.iter()
            .filter(|line| line.event == "exit")
            .all(|line| line.ended.as_deref() == Some("code=1"))
    );
    assert_eq!(restricted_spawns(&sandbox, "v3"), [false, false, true]);
    sandbox.wait_versions(&["v1"]);
    assert_eq!(
        sandbox.slots(),
        json!({"current": "v1", "previous": null, "staged": null, "running": "v1", "launcher": true})
    );
    wait_for("the ready line", WAIT, || {
        Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready\n"))
    });
    assert!(launcher.running());
}

#[test]
fn a_rollback_whose_record_cannot_be_written_still_happens_and_does_not_point_at_the_record() {
    let sandbox = Sandbox::new("rollback-no-record");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v3", "print=v3"), &[]);
    sandbox.plan("v3", &["exit=1"]);
    fs::create_dir_all(sandbox.home.join("state/rolled-back.json")).unwrap();
    let launcher = sandbox.launch(&["--backoff-ms", "50"]);

    sandbox.wait_log("the v1 spawn", |log| log.len() == 8);
    let out = wait_for("the rollback note", WAIT, || {
        Some(launcher.stderr()).filter(|err| err.contains("was rolled back to v1"))
    });
    assert!(!out.contains("what each start printed"), "{out}");
    assert!(
        out.contains("rolled-back.json"),
        "the write error is named: {out}"
    );
}

#[test]
fn a_rollback_leaves_a_record_with_each_start_and_what_it_printed_that_only_its_owner_reads() {
    let sandbox = Sandbox::new("rollback-record");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v3", "print=v3"), &[]);
    sandbox.plan("v3", &["exit=1"]);
    let _launcher = sandbox.launch(&["--backoff-ms", "50"]);
    sandbox.wait_log("the v1 spawn", |log| log.len() == 8);

    let path = sandbox.home.join("state/rolled-back.json");
    let record: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
    assert_eq!(
        (&record["version"], &record["rolledBackTo"]),
        (&json!("v3"), &json!("v1"))
    );
    let starts: Vec<_> = record["failures"]
        .as_array()
        .unwrap()
        .iter()
        .map(|start| {
            (
                start["restricted"].clone(),
                start["ended"].clone(),
                start["code"].clone(),
            )
        })
        .collect();
    let ended = json!("exited with code 1 before it was ready");
    assert_eq!(
        starts,
        [
            (json!(false), ended.clone(), json!(1)),
            (json!(false), ended.clone(), json!(1)),
            (json!(true), ended, json!(1)),
        ]
    );
    let lines = record["failures"][0]["lines"].as_array().unwrap();
    assert!(
        lines
            .iter()
            .any(|line| line.as_str().unwrap().starts_with("fake-daemon ")),
        "{lines:?}"
    );
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o600
    );
    assert_eq!(
        fs::metadata(sandbox.home.join("state/launch.json"))
            .unwrap()
            .permissions()
            .mode()
            & 0o777,
        0o600
    );
}

#[test]
fn a_later_rollback_replaces_the_record() {
    let sandbox = Sandbox::new("rollback-replaced");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    for name in ["v2", "v3"] {
        sandbox.stage(&sandbox.candidate(name, &format!("print={name}")), &[]);
        sandbox.plan(name, &["exit=1"]);
        let mut launcher = sandbox.launch(&["--backoff-ms", "50"]);
        wait_for("the rollback", WAIT, || {
            let text = fs::read_to_string(sandbox.home.join("state/rolled-back.json")).ok()?;
            let record: Value = serde_json::from_str(&text).ok()?;
            (record["version"] == name).then_some(())
        });
        wait_for("the ready line", WAIT, || {
            Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready\n"))
        });
        launcher.signal(libc::SIGTERM);
        assert_eq!(launcher.exit_code(), 0);
    }
}

#[test]
fn a_record_is_written_before_launch_json_drops_the_staged_version() {
    let sandbox = Sandbox::new("record-first");
    sandbox.install("v1", &["ready"]);
    sandbox.install("v3", &["ready"]);
    let state = sandbox.home.join("state");
    fs::create_dir_all(&state).unwrap();
    let exited = |restricted: bool| json!({"restricted": restricted, "at": "2027-01-01T00:00:00.000Z", "ended": "exited with code 1 before it was ready", "code": 1, "lines": ["boom"]});
    let failures = json!([exited(false), exited(false), exited(true)]);
    sandbox.write_launch_json(
        &json!({"current": "v1", "staged": {"version": "v3", "failures": failures}, "running": "v3"}).to_string(),
    );
    fs::write(state.join("rolled-back.json"), "stale").unwrap();
    let _launcher = sandbox.launch(&[]);
    sandbox.wait_log("the v1 spawn", |log| log.len() == 2);

    let record: Value =
        serde_json::from_str(&fs::read_to_string(state.join("rolled-back.json")).unwrap()).unwrap();
    assert_eq!(record["failures"], failures);
    assert_eq!(record["version"], "v3");
}

#[test]
fn on_trial_exit_3_respawns_at_once_and_costs_no_try_while_exit_0_and_64_are_failures() {
    let sandbox = Sandbox::new("trial-exits");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v3", "print=v3"), &[]);
    sandbox.plan("v3", &["exit=3", "ready exit=0", "exit=64"]);
    let mut launcher = sandbox.launch(&["--backoff-ms", "300"]);

    let log = sandbox.wait_log("the v1 spawn", |log| log.len() == 10);
    let ended: Vec<_> = log
        .iter()
        .filter_map(|line| line.ended.as_deref())
        .collect();
    assert_eq!(ended, ["code=3", "code=0", "code=64", "code=64"]);
    assert_eq!(
        trail(&log)[8..],
        [("v3", "rolled-back", Some(3)), ("v1", "spawn", None)]
    );
    assert_eq!(
        restricted_spawns(&sandbox, "v3"),
        [false, false, false, true]
    );
    assert!(launcher.running());
}

fn daemon_args(sandbox: &Sandbox, version: &str) -> Vec<String> {
    sandbox
        .events(version)
        .lines()
        .filter(|line| line.starts_with("start "))
        .map(|line| line.split_once(" daemon").unwrap().1.trim().to_owned())
        .collect()
}

fn failed_json(restricted: bool) -> String {
    json!({"restricted": restricted, "at": "2027-01-01T00:00:00.000Z", "ended": "exited with code 1 before it was ready", "code": 1, "lines": ["boom"]}).to_string()
}

// Whether each spawn of a version was restricted, read from the launch log since a rolled back
// version's directory is gone.
fn restricted_spawns(sandbox: &Sandbox, version: &str) -> Vec<bool> {
    launch_log_text(sandbox)
        .lines()
        .filter(|line| {
            line.contains(&format!("version={version} ")) && line.contains("event=spawn")
        })
        .map(|line| line.contains("restricted=true"))
        .collect()
}

fn launch_log_text(sandbox: &Sandbox) -> String {
    fs::read_to_string(sandbox.home.join("state/launch.log")).unwrap_or_default()
}

#[test]
fn exit_79_starts_the_same_version_again_at_once_with_daemon_restricted_and_a_second_79_ends_the_launcher()
 {
    let sandbox = Sandbox::new("refused-twice");
    sandbox.install("v1", &["exit=79", "exit=79"]);
    sandbox.set_current("v1");
    let mut launcher = sandbox.launch(&["--backoff-ms", "60000"]);

    let log = sandbox.wait_log("two exits", |log| log.len() == 4);
    assert_eq!(
        trail(&log),
        [
            ("v1", "spawn", None),
            ("v1", "exit", None),
            ("v1", "spawn", None),
            ("v1", "exit", None),
        ]
    );
    assert!(millis_between(&log[1], &log[2]) < 30000, "{log:?}");
    assert_eq!(daemon_args(&sandbox, "v1"), ["", "--restricted"]);
    assert_eq!(launcher.exit_code(), 79);
    let text = launch_log_text(&sandbox);
    let spawns: Vec<_> = text
        .lines()
        .filter(|line| line.contains("event=spawn"))
        .collect();
    assert!(!spawns[0].contains("restricted"), "{text}");
    assert!(spawns[1].ends_with(" restricted=true"), "{text}");
}

#[test]
fn only_the_spawn_right_after_a_refusal_is_restricted() {
    let sandbox = Sandbox::new("refused-once");
    sandbox.install("v1", &["exit=79", "exit=1", "ready"]);
    sandbox.set_current("v1");
    let launcher = sandbox.launch(&["--backoff-ms", "300"]);

    let log = sandbox.wait_log("three spawns", |log| Sandbox::spawns(log).len() == 3);
    let args = wait_for("the third daemon to start", WAIT, || {
        Some(daemon_args(&sandbox, "v1")).filter(|args| args.len() == 3)
    });
    assert_eq!(args, ["", "--restricted", ""]);
    assert_delays(&launcher, &restart_delays(&log)[1..], &[300]);
}

#[test]
fn a_version_on_trial_that_exits_79_is_started_restricted_at_once_and_rolled_back_when_that_fails()
{
    let sandbox = Sandbox::new("trial-refused");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v3", "print=v3"), &[]);
    sandbox.plan("v3", &["exit=79"]);
    let launcher = sandbox.launch(&["--backoff-ms", "60000"]);

    let log = sandbox.wait_log("the v1 spawn", |log| log.len() == 6);
    assert_eq!(
        trail(&log)[4..],
        [("v3", "rolled-back", Some(2)), ("v1", "spawn", None)]
    );
    assert_eq!(restricted_spawns(&sandbox, "v3"), [false, true]);
    assert!(launch_log_text(&sandbox).contains("attempt=2 restricted=true"));
    assert!(announced_delays(&launcher.stderr()).is_empty());
}

#[test]
fn a_version_staged_while_the_refused_one_ran_starts_normally_on_trial_not_restricted() {
    let sandbox = Sandbox::new("refused-then-staged");
    sandbox.install("v1", &["ready await=go exit=79"]);
    sandbox.set_current("v1");
    let launcher = sandbox.launch(&["--backoff-ms", "60000"]);
    wait_for("the ready line", WAIT, || {
        Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready\n"))
    });
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["ready"]);

    fs::write(sandbox.version_dir("v1").join("go"), "").unwrap();
    let log = sandbox.wait_log("the v2 spawn", |log| Sandbox::spawns(log).len() == 2);
    assert_eq!(trail(&log)[2], ("v2", "spawn", Some(1)));
    wait_for("v2 to start", WAIT, || {
        Some(daemon_args(&sandbox, "v2")).filter(|args| !args.is_empty())
    });
    assert_eq!(daemon_args(&sandbox, "v2"), [""]);
}

#[test]
fn a_trial_whose_restricted_start_failed_is_rolled_back_when_the_launcher_starts() {
    let sandbox = Sandbox::new("roll-back-at-start");
    sandbox.install("v1", &["ready"]);
    sandbox.install("v3", &["ready"]);
    sandbox.write_launch_json(
        &format!(
            r#"{{"current":"v1","previous":null,"staged":{{"version":"v3","failures":[{},{},{}]}},"running":"v3"}}"#,
            failed_json(false),
            failed_json(false),
            failed_json(true)
        ),
    );
    let _launcher = sandbox.launch(&[]);

    let log = sandbox.wait_log("the v1 spawn", |log| log.len() == 2);
    assert_eq!(
        trail(&log),
        [("v3", "rolled-back", Some(3)), ("v1", "spawn", None)]
    );
    sandbox.wait_versions(&["v1"]);
}

#[test]
fn a_killed_launcher_shows_no_running_version_and_costs_the_trial_no_try() {
    let sandbox = Sandbox::new("killed-trial");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["ready"]);
    let mut first = sandbox.launch(&[]);
    sandbox.wait_log("the v2 spawn", |log| !log.is_empty());
    assert_eq!(sandbox.status()["running"], "v2");

    first.signal(libc::SIGKILL);
    wait_for("the launcher to die", WAIT, || {
        first.child.try_wait().unwrap()
    });
    assert!(sandbox.launch_json().contains(r#""running":"v2""#));
    assert_eq!(
        sandbox.slots(),
        json!({"current": "v1", "previous": null, "staged": {"version": "v2", "failures": []}, "running": null, "launcher": false})
    );

    let _second = sandbox.launch(&[]);
    let log = sandbox.wait_log("the second v2 spawn", |log| Sandbox::spawns(log).len() == 2);
    let spawns: Vec<_> = trail(&log)
        .into_iter()
        .filter(|(_, event, _)| *event == "spawn")
        .collect();
    assert_eq!(spawns, [("v2", "spawn", Some(1)), ("v2", "spawn", Some(1))]);
}

#[test]
fn a_stopped_launcher_clears_the_running_version() {
    let sandbox = Sandbox::new("stop-clears");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let mut launcher = sandbox.launch(&[]);
    wait_for("the ready line", WAIT, || {
        Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready\n"))
    });
    assert!(sandbox.launch_json().contains(r#""running":"v1""#));

    launcher.signal(libc::SIGTERM);
    assert_eq!(launcher.exit_code(), 0);
    assert_eq!(
        sandbox.launch_json(),
        "{\"current\":\"v1\",\"previous\":null,\"staged\":null,\"running\":null}\n"
    );
}

#[test]
fn a_failed_self_check_leaves_the_home_untouched_and_says_why() {
    let sandbox = Sandbox::new("self-check");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let before = (sandbox.launch_json(), sandbox.versions());
    let cases = [
        ("exit=1", "the version check exited with code 1"),
        ("", "the version check printed no version"),
        (
            "print=../x",
            r#"the version check printed "../x", which is not a version name: it may use only a-z, 0-9, '.', '_', '+' and '-'"#,
        ),
        (
            "print=v2 print=v3",
            r#"the version check printed "v2\nv3", which is not a version name: it may use only a-z, 0-9, '.', '_', '+' and '-'"#,
        ),
        (
            "print=v2 sleep=60000",
            "the version check printed no version within 2s; killed it",
        ),
    ];
    for (answer, why) in cases {
        let candidate = sandbox.candidate("bad", answer);
        let started = Instant::now();
        let (code, stdout, stderr) =
            sandbox.stage(&candidate, &["--self-check-timeout-ms", "2000"]);
        assert!(started.elapsed() < Duration::from_secs(10), "{answer}");
        assert_eq!(
            (code, stdout.as_str(), stderr),
            (
                65,
                "",
                format!("pico-launcher: {}: {why}\n", candidate.display())
            ),
            "{answer}"
        );
        assert_eq!((sandbox.launch_json(), sandbox.versions()), before);
    }
    let events = fs::read_to_string(sandbox.root.join("candidates/bad/events")).unwrap();
    let hung: u32 = events
        .lines()
        .last()
        .unwrap()
        .strip_prefix("version pid=")
        .unwrap()
        .split(' ')
        .next()
        .unwrap()
        .parse()
        .unwrap();
    assert!(!alive(hung));
    assert!(sandbox.home.join("state").read_dir().unwrap().all(|entry| {
        !entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with('.')
    }));
}

#[test]
fn stage_of_the_current_version_changes_nothing_and_puts_its_release_back_if_that_is_gone() {
    let sandbox = Sandbox::new("stage-current");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let before = sandbox.launch_json();

    let candidate = sandbox.candidate("v1", "print=v1");
    let (code, stdout, _) = sandbox.stage(&candidate, &[]);
    assert_eq!((code, stdout.as_str()), (0, "v1 is already current\n"));
    assert_eq!(sandbox.launch_json(), before);
    assert!(candidate.exists());
    assert!(sandbox.version_dir("v1").join("plan").exists());

    fs::remove_dir_all(sandbox.version_dir("v1")).unwrap();
    let (code, stdout, _) = sandbox.stage(&candidate, &[]);
    assert_eq!((code, stdout.as_str()), (0, "v1 is already current\n"));
    assert_eq!(sandbox.launch_json(), before);
    assert!(sandbox.version_dir("v1").join("version").exists());
}

#[test]
fn staging_the_staged_version_again_keeps_its_failed_starts() {
    let sandbox = Sandbox::new("restage");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.write_launch_json(
        &format!(
            r#"{{"current":"v1","previous":null,"staged":{{"version":"v2","failures":[{}]}},"running":"v1"}}"#,
            failed_json(false)
        ),
    );

    let (code, stdout, _) = sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    assert_eq!((code, stdout.as_str()), (0, "v2 is already staged\n"));
    assert_eq!(
        sandbox.status()["staged"],
        json!({"version": "v2", "failures": [serde_json::from_str::<Value>(&failed_json(false)).unwrap()]})
    );
}

// scripts/release/install.sh reads the staged version out of this text with sed, so the order of
// the keys is part of what status prints.
#[test]
fn status_prints_the_staged_version_before_its_failed_starts_for_install_sh_to_read() {
    let sandbox = Sandbox::new("install-sh-reads");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.write_launch_json(&format!(
        r#"{{"current":"v1","previous":null,"staged":{{"version":"v2","failures":[{}]}},"running":null}}"#,
        failed_json(false)
    ));
    let output = sandbox.cli("status", &[]);
    let status = String::from_utf8(output.stdout).unwrap();

    let script = fs::read_to_string(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../scripts/release/install.sh"),
    )
    .unwrap();
    let key = r#""staged":{"version":""#;
    assert!(
        script.contains(&format!("'{key}'")),
        "install.sh no longer reads {key}"
    );
    let sed = Command::new("sh")
        .arg("-c")
        .arg(r#"printf '%s' "$1" | sed -n "s/.*$2\([^\"]*\)\".*/\1/p""#)
        .arg("sh")
        .arg(&status)
        .arg(key)
        .output()
        .unwrap();
    assert_eq!(
        String::from_utf8(sed.stdout).unwrap().trim(),
        "v2",
        "{status}"
    );
}

#[test]
fn after_exit_3_the_record_shows_no_daemon_even_while_launch_json_is_held() {
    let sandbox = Sandbox::new("exit-3-record");
    sandbox.install("v1", &["ready await=go exit=3", "ready"]);
    sandbox.set_current("v1");
    let launcher = sandbox.launch(&[]);
    wait_for("the ready line", WAIT, || {
        Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready\n"))
    });

    let held = File::create(sandbox.home.join("state/launch.json.lock")).unwrap();
    held.lock().unwrap();
    fs::write(sandbox.version_dir("v1").join("go"), "").unwrap();
    wait_for(
        "a record without the ended daemon",
        Duration::from_secs(3),
        || {
            let text = fs::read_to_string(sandbox.home.join("state/launcher.json")).ok()?;
            let record: Value = serde_json::from_str(&text).ok()?;
            record["daemon"].is_null().then_some(())
        },
    );
    drop(held);
}

#[test]
fn a_promoted_version_does_not_show_the_failed_starts_of_the_version_before_it() {
    let sandbox = Sandbox::new("promote-forgets");
    sandbox.install("v1", &["exit=1", "ready"]);
    sandbox.set_current("v1");
    let launcher = sandbox.launch(&["--backoff-ms", "1500", "--stable-ms", "300"]);
    sandbox.wait_log("the first v1 exit", |log| log.len() == 2);
    let (between, _) = launcher_status(&sandbox);
    assert_eq!(
        between["failures"].as_array().unwrap().len(),
        1,
        "{between}"
    );

    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["ready"]);
    sandbox.wait_log("the promotion", |log| {
        trail(log).contains(&("v2", "promoted", None))
    });
    let after = wait_for("the cleared failures", Duration::from_secs(10), || {
        let (status, _) = launcher_status(&sandbox);
        (status["failures"] == json!([])).then_some(status)
    });
    assert_eq!(after["failures"], json!([]), "{after}");
    drop(launcher);
}

#[test]
fn a_release_a_killed_stage_put_in_place_and_did_not_record_is_staged_as_it_is() {
    let sandbox = Sandbox::new("unrecorded");
    sandbox.install("v1", &["ready"]);
    sandbox.install("v2", &["ready"]);
    sandbox.set_current("v1");

    let (code, stdout, _) = sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    assert_eq!((code, stdout.as_str()), (0, "staged v2\n"));
    assert!(sandbox.version_dir("v2").join("plan").exists());
    assert_eq!(
        sandbox.status()["staged"],
        json!({"version": "v2", "failures": []})
    );
}

#[test]
fn a_new_stage_replaces_the_staged_version_and_removes_its_directory_unless_a_slot_holds_it() {
    let sandbox = Sandbox::new("replace-staged");
    sandbox.install("v0", &["ready"]);
    sandbox.install("v1", &["ready"]);
    sandbox.write_launch_json(r#"{"current":"v1","previous":"v0"}"#);
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);

    let (code, stdout, _) = sandbox.stage(&sandbox.candidate("v3", "print=v3"), &[]);
    assert_eq!((code, stdout.as_str()), (0, "staged v3\n"));
    assert_eq!(
        sandbox.status()["staged"],
        json!({"version": "v3", "failures": []})
    );
    assert_eq!(sandbox.versions(), ["v0", "v1", "v3"]);

    sandbox.stage(&sandbox.candidate("v0", "print=v0"), &[]);
    assert_eq!(
        sandbox.status()["staged"],
        json!({"version": "v0", "failures": []})
    );
    sandbox.stage(&sandbox.candidate("v4", "print=v4"), &[]);
    assert_eq!(sandbox.versions(), ["v0", "v1", "v4"]);
}

#[test]
fn a_version_a_dead_launcher_ran_is_removed_when_a_new_stage_replaces_it() {
    let sandbox = Sandbox::new("dead-running");
    sandbox.install("v1", &["ready"]);
    sandbox.install("v2", &["ready"]);
    sandbox.write_launch_json(
        &format!(
            r#"{{"current":"v1","previous":null,"staged":{{"version":"v2","failures":[{}]}},"running":"v2"}}"#,
            failed_json(false)
        ),
    );

    let (code, stdout, stderr) = sandbox.stage(&sandbox.candidate("v3", "print=v3"), &[]);
    assert_eq!((code, stdout.as_str()), (0, "staged v3\n"), "{stderr}");
    assert_eq!(sandbox.versions(), ["v1", "v3"]);
}

#[test]
fn status_of_a_home_with_nothing_installed_prints_empty_slots_and_creates_nothing() {
    let sandbox = Sandbox::new("status-empty");
    assert_eq!(
        sandbox.slots(),
        json!({"current": null, "previous": null, "staged": null, "running": null, "launcher": false})
    );
    assert_eq!(fs::read_dir(&sandbox.home).unwrap().count(), 0);
    fs::create_dir(sandbox.home.join("state")).unwrap();
    assert_eq!(
        sandbox.slots(),
        json!({"current": null, "previous": null, "staged": null, "running": null, "launcher": false})
    );
    assert_eq!(fs::read_dir(sandbox.home.join("state")).unwrap().count(), 0);

    sandbox.write_launch_json(r#"{"current":"../v1"}"#);
    let output = sandbox.cli("status", &[]);
    assert_eq!(output.status.code(), Some(78));
    assert_eq!(
        String::from_utf8(output.stderr).unwrap(),
        format!(
            "pico-launcher: {}: current \"../v1\" is not a version name: it may use only a-z, 0-9, '.', '_', '+' and '-'\n",
            sandbox.home.join("state/launch.json").display()
        )
    );
    assert!(output.stdout.is_empty());
}

#[test]
fn status_without_launch_json_reports_the_record_of_the_launcher_holding_the_lock_and_creates_nothing()
 {
    let sandbox = Sandbox::new("status-held");
    let state = sandbox.home.join("state");
    fs::create_dir(&state).unwrap();
    let launcher = File::create(state.join("launcher.lock")).unwrap();
    launcher.lock().unwrap();
    let output = sandbox.cli("status", &[]);
    assert_eq!(output.status.code(), Some(78));
    assert_eq!(
        String::from_utf8(output.stderr).unwrap(),
        format!(
            "pico-launcher: {}/launcher.lock is held, but {}/launcher.json does not exist\n",
            state.display(),
            state.display()
        )
    );

    fs::write(
        state.join("launcher.json"),
        r#"{"pid":41,"state":"running","daemon":{"pid":42,"ready":true},"failures":[]}"#,
    )
    .unwrap();
    assert_eq!(
        sandbox.status(),
        json!({"current": null, "previous": null, "staged": null, "running": null, "launcher": {"pid": 41, "daemon": {"pid": 42, "ready": true}, "failures": [], "stopping": false}, "exited": null})
    );
    assert_eq!(
        fs::read_dir(&state)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().into_string().unwrap())
            .collect::<std::collections::BTreeSet<_>>(),
        ["launcher.json", "launcher.lock"].map(String::from).into()
    );
    drop(launcher);
    // A test thread that is between fork and exec holds a copy of the descriptor, and with it the lock.
    wait_for("the lock to be free", WAIT, || {
        Some(launcher_status(&sandbox)).filter(|status| *status == (Value::Null, Value::Null))
    });
}

fn launcher_status(sandbox: &Sandbox) -> (Value, Value) {
    let status = sandbox.status();
    (status["launcher"].clone(), status["exited"].clone())
}

#[test]
fn status_follows_the_launcher_s_daemon_from_spawn_to_ready_to_exit_and_the_launcher_s_own_exit() {
    let sandbox = Sandbox::new("record");
    sandbox.install("v1", &["await=go ready await=crash exit=1", "ready"]);
    sandbox.set_current("v1");
    let mut launcher = sandbox.launch(&["--backoff-ms", "20000"]);
    let pid = launcher.child.id();

    let booting = wait_for("the daemon in the record", WAIT, || {
        Some(launcher_status(&sandbox)).filter(|(launcher, _)| !launcher["daemon"].is_null())
    });
    let first = sandbox.daemon_pid();
    assert_eq!(
        booting,
        (
            json!({"pid": pid, "daemon": {"pid": first, "ready": false}, "failures": [], "stopping": false}),
            Value::Null
        )
    );

    fs::write(sandbox.version_dir("v1").join("go"), "").unwrap();
    let ready = wait_for("the ready daemon in the record", WAIT, || {
        Some(launcher_status(&sandbox)).filter(|(launcher, _)| launcher["daemon"]["ready"] == true)
    });
    assert_eq!(
        ready,
        (
            json!({"pid": pid, "daemon": {"pid": first, "ready": true}, "failures": [], "stopping": false}),
            Value::Null
        )
    );
    fs::write(sandbox.version_dir("v1").join("crash"), "").unwrap();
    wait_for("the daemon between launches", WAIT, || {
        Some(launcher_status(&sandbox)).filter(|(launcher, _)| launcher["daemon"].is_null())
    });
    let ready = sandbox
        .full_log()
        .into_iter()
        .map(|line| (line.event, line.pid))
        .collect::<Vec<_>>();
    assert_eq!(
        ready,
        [
            ("spawn".to_owned(), Some(first)),
            ("ready".to_owned(), Some(first)),
            ("exit".to_owned(), Some(first))
        ]
    );
    let (between, exited) = launcher_status(&sandbox);
    assert_eq!(exited, Value::Null);
    assert_eq!(
        (&between["pid"], &between["daemon"], &between["stopping"]),
        (&json!(pid), &Value::Null, &json!(false))
    );
    assert_eq!(
        between["failures"].as_array().unwrap().len(),
        1,
        "{between}"
    );
    assert!(
        between["failures"][0]["ended"]
            .as_str()
            .unwrap()
            .contains("after it was ready"),
        "{between}"
    );

    let second = wait_for("the second daemon to be ready", WAIT, || {
        let (launcher, _) = launcher_status(&sandbox);
        (launcher["daemon"]["ready"] == true).then(|| launcher["daemon"]["pid"].clone())
    });
    assert_ne!(second, json!(first));

    launcher.signal(libc::SIGTERM);
    assert_eq!(launcher.exit_code(), 0);
    assert_eq!(
        launcher_status(&sandbox),
        (Value::Null, json!({"pid": pid, "code": 0}))
    );
}

#[test]
fn a_launcher_reports_it_is_stopping_with_no_daemon_from_its_stop_signal_until_it_exits() {
    let sandbox = Sandbox::new("record-stopping");
    sandbox.install("v1", &["ready heartbeat"]);
    sandbox.set_current("v1");
    let mut launcher = sandbox.launch(&["--stop-grace-ms", "60000"]);
    let pid = launcher.child.id();
    wait_for("the ready daemon in the record", WAIT, || {
        Some(launcher_status(&sandbox)).filter(|(launcher, _)| launcher["daemon"]["ready"] == true)
    });
    let grandchild = wait_for("the daemon's grandchild", WAIT, || {
        let events = sandbox.events("v1");
        let (_, pid) = events.split_once("grandchild pid=")?;
        pid.lines().next()?.parse::<libc::pid_t>().ok()
    });

    launcher.signal(libc::SIGTERM);
    wait_for("the stopping launcher in the record", WAIT, || {
        Some(launcher_status(&sandbox)).filter(|(launcher, _)| launcher["stopping"] == true)
    });
    // The daemon's grandchild holds its output open, so the launcher outlives the daemon.
    sandbox.wait_log("the daemon's exit", |log| log.len() >= 2);
    assert_eq!(
        launcher_status(&sandbox),
        (
            json!({"pid": pid, "daemon": null, "failures": [], "stopping": true}),
            Value::Null
        )
    );
    assert!(launcher.running());
    // SAFETY: the pid is the grandchild that this test's fake daemon started.
    unsafe { libc::kill(grandchild, libc::SIGKILL) };
    assert_eq!(launcher.exit_code(), 0);
    assert_eq!(
        launcher_status(&sandbox),
        (Value::Null, json!({"pid": pid, "code": 0}))
    );
}

#[test]
fn a_half_written_record_left_by_a_killed_launcher_reads_as_none_and_a_new_launcher_starts() {
    let sandbox = Sandbox::new("record-torn");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    fs::create_dir_all(sandbox.home.join("state")).unwrap();
    fs::write(sandbox.home.join("state/launcher.json"), r#"{"pid":7,"sta"#).unwrap();
    assert_eq!(launcher_status(&sandbox), (Value::Null, Value::Null));

    let launcher = sandbox.launch(&[]);
    let pid = launcher.child.id();
    let (running, _) = wait_for("the ready daemon in the record", WAIT, || {
        Some(launcher_status(&sandbox)).filter(|(launcher, _)| launcher["daemon"]["ready"] == true)
    });
    assert_eq!(running["pid"], pid);
}

#[test]
fn a_launcher_whose_state_directory_is_read_only_updates_its_record_in_place() {
    let sandbox = Sandbox::new("record-in-place");
    sandbox.install("v1", &["ready await=crash exit=1", "ready"]);
    sandbox.set_current("v1");
    let mut launcher = sandbox.launch(&["--backoff-ms", "100"]);
    let pid = launcher.child.id();
    let first = wait_for("the ready daemon in the record", WAIT, || {
        Some(launcher_status(&sandbox).0).filter(|launcher| launcher["daemon"]["ready"] == true)
    });
    let state = sandbox.home.join("state");
    fs::set_permissions(&state, fs::Permissions::from_mode(0o555)).unwrap();
    fs::write(sandbox.version_dir("v1").join("crash"), "").unwrap();
    let second = wait_for("the next ready daemon in the record", WAIT, || {
        Some(launcher_status(&sandbox).0).filter(|launcher| {
            launcher["daemon"]["ready"] == true
                && launcher["daemon"]["pid"] != first["daemon"]["pid"]
        })
    });
    launcher.signal(libc::SIGTERM);
    let code = launcher.exit_code();
    let after = launcher_status(&sandbox);
    fs::set_permissions(&state, fs::Permissions::from_mode(0o755)).unwrap();

    assert_eq!(code, 0, "{}", launcher.stderr());
    assert_eq!(second["pid"], pid);
    assert_eq!(after, (Value::Null, json!({"pid": pid, "code": 0})));
}

#[test]
fn a_launcher_that_cannot_update_its_record_stops_and_exits_1_instead_of_reporting_a_daemon_that_is_gone()
 {
    let sandbox = Sandbox::new("record-unwritable");
    sandbox.install("v1", &["ready await=crash exit=1", "ready"]);
    sandbox.set_current("v1");
    let mut launcher = sandbox.launch(&["--backoff-ms", "100"]);
    wait_for("the ready daemon in the record", WAIT, || {
        Some(launcher_status(&sandbox)).filter(|(launcher, _)| launcher["daemon"]["ready"] == true)
    });
    let state = sandbox.home.join("state");
    let record = state.join("launcher.json");
    fs::set_permissions(&record, fs::Permissions::from_mode(0o444)).unwrap();
    fs::set_permissions(&state, fs::Permissions::from_mode(0o555)).unwrap();
    fs::write(sandbox.version_dir("v1").join("crash"), "").unwrap();
    let code = launcher.exit_code();
    fs::set_permissions(&state, fs::Permissions::from_mode(0o755)).unwrap();
    fs::set_permissions(&record, fs::Permissions::from_mode(0o644)).unwrap();

    assert_eq!(code, 1);
    assert!(
        launcher.stderr().contains(
            "; stopping, since pico-launcher status would report a daemon that is gone\n"
        ),
        "{}",
        launcher.stderr()
    );
    assert_eq!(launcher_status(&sandbox).0, Value::Null);
    assert_eq!(
        sandbox
            .full_log()
            .into_iter()
            .map(|line| line.event)
            .collect::<Vec<_>>(),
        ["spawn", "ready", "exit"]
    );
}

#[test]
fn a_launcher_that_cannot_update_its_record_when_the_daemon_exits_0_exits_1_not_0() {
    let sandbox = Sandbox::new("record-unwritable-0");
    sandbox.install("v1", &["ready await=quit exit=0"]);
    sandbox.set_current("v1");
    let mut launcher = sandbox.launch(&["--backoff-ms", "100"]);
    wait_for("the ready daemon in the record", WAIT, || {
        Some(launcher_status(&sandbox)).filter(|(launcher, _)| launcher["daemon"]["ready"] == true)
    });
    let state = sandbox.home.join("state");
    let record = state.join("launcher.json");
    fs::set_permissions(&record, fs::Permissions::from_mode(0o444)).unwrap();
    fs::set_permissions(&state, fs::Permissions::from_mode(0o555)).unwrap();
    fs::write(sandbox.version_dir("v1").join("quit"), "").unwrap();
    let code = launcher.exit_code();
    fs::set_permissions(&state, fs::Permissions::from_mode(0o755)).unwrap();
    fs::set_permissions(&record, fs::Permissions::from_mode(0o644)).unwrap();

    assert_eq!(code, 1, "{}", launcher.stderr());
}

#[test]
fn status_reports_the_code_a_launcher_quit_with_until_the_next_launcher_takes_the_lock() {
    let sandbox = Sandbox::new("record-78");
    sandbox.install("v1", &["exit=78", "ready"]);
    sandbox.set_current("v1");
    let mut quitting = sandbox.launch(&[]);
    let pid = quitting.child.id();
    assert_eq!(quitting.exit_code(), 78);
    assert_eq!(
        launcher_status(&sandbox),
        (Value::Null, json!({"pid": pid, "code": 78}))
    );

    let mut killed = sandbox.launch(&[]);
    let next = killed.child.id();
    wait_for("the next launcher's record", WAIT, || {
        Some(launcher_status(&sandbox)).filter(|(launcher, _)| launcher["pid"] == next)
    });
    let (code, _) = sandbox.run();
    assert_eq!(code, 75);
    assert_eq!(launcher_status(&sandbox).0["pid"], next);

    killed.signal(libc::SIGKILL);
    wait_for("the launcher to die", WAIT, || {
        killed.child.try_wait().unwrap()
    });
    wait_for("the lock to be free", WAIT, || {
        Some(launcher_status(&sandbox)).filter(|status| *status == (Value::Null, Value::Null))
    });
}

#[test]
fn a_launcher_that_starts_while_status_probes_the_lock_still_starts() {
    let sandbox = Sandbox::new("probe");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let state = sandbox.home.join("state");
    let json = File::create(state.join("launch.json.lock")).unwrap();
    json.lock().unwrap();
    let probe = File::create(state.join("launcher.lock")).unwrap();
    probe.try_lock_shared().unwrap();
    let mut launcher = sandbox.launch(&[]);
    sleep(Duration::from_millis(1500));
    assert!(launcher.running(), "{}", launcher.stderr());
    drop(probe);
    drop(json);

    sandbox.wait_log("the spawn", |log| !log.is_empty());
    assert!(launcher.running());
}

#[test]
fn stage_gives_up_with_75_while_another_process_holds_launch_json() {
    let sandbox = Sandbox::new("stage-locked");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let lock_path = sandbox.home.join("state/launch.json.lock");
    let held = File::create(&lock_path).unwrap();
    held.lock().unwrap();

    let started = Instant::now();
    let (code, _, stderr) = sandbox.stage(
        &sandbox.candidate("v2", "print=v2"),
        &["--lock-timeout-ms", "300"],
    );
    assert!(started.elapsed() >= Duration::from_millis(300));
    assert_eq!(
        (code, stderr),
        (
            75,
            format!(
                "pico-launcher: {} is still locked after 300ms\n",
                lock_path.display()
            )
        )
    );
    assert_eq!(sandbox.versions(), ["v1"]);
    assert_eq!(sandbox.launch_json(), r#"{"current":"v1"}"#);
}

#[test]
fn the_launcher_starts_a_trial_only_once_it_holds_launch_json() {
    let sandbox = Sandbox::new("launcher-locked");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["ready"]);
    let held = File::create(sandbox.home.join("state/launch.json.lock")).unwrap();
    held.lock().unwrap();
    let _launcher = sandbox.launch(&[]);
    sleep(Duration::from_millis(300));
    assert!(sandbox.log().is_empty());
    assert!(sandbox.launch_json().contains(r#""failures":[]"#));

    let released = SystemTime::now();
    drop(held);
    let log = sandbox.wait_log("the spawn", |log| !log.is_empty());
    assert!(log[0].at >= released - Duration::from_millis(5), "{log:?}");
    assert_eq!(sandbox.status()["running"], "v2");
}

#[test]
fn stage_racing_a_launcher_that_records_failed_starts_loses_no_write() {
    let sandbox = Sandbox::new("race");
    sandbox.install("v1", &["exit=3"]);
    sandbox.set_current("v1");
    let mut command = sandbox.command(&["--backoff-ms", "5", "--backoff-max-ms", "5"]);
    command.env("FAKE_DAEMON_PLAN", "exit=1");
    let _launcher = Launcher::start(command, &sandbox.root);
    let reading = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(true));
    let reader = std::thread::spawn({
        let reading = reading.clone();
        let file = sandbox.home.join("state/launch.json");
        move || {
            let mut reads = 0;
            while reading.load(Ordering::SeqCst) {
                let text = fs::read(&file).unwrap();
                serde_json::from_slice::<Value>(&text)
                    .unwrap_or_else(|error| panic!("{error}: {text:?}"));
                reads += 1;
            }
            reads
        }
    });

    let names: Vec<String> = (0..50).map(|n| format!("s{n}")).collect();
    for name in &names {
        let (code, stdout, stderr) =
            sandbox.stage(&sandbox.candidate("race", &format!("print={name}")), &[]);
        assert_eq!((code, stdout), (0, format!("staged {name}\n")), "{stderr}");
        sandbox.wait_log("the staged version's first attempt", |log| {
            log.iter().any(|line| {
                line.version == *name && line.event == "spawn" && line.attempt == Some(1)
            })
        });
    }
    reading.store(false, Ordering::SeqCst);
    assert!(reader.join().unwrap() > 0);

    let last = names.last().unwrap();
    let log = sandbox.wait_log("the last rollback", |log| {
        log.iter()
            .any(|line| line.version == *last && line.event == "rolled-back")
    });
    for name in &names {
        let attempts: Vec<_> = log
            .iter()
            .filter(|line| line.version == *name && line.event == "spawn")
            .map(|line| line.attempt.unwrap())
            .collect();
        let rolled_back = log
            .iter()
            .any(|line| line.version == *name && line.event == "rolled-back");
        let expected: Vec<u32> = (1..=u32::try_from(attempts.len()).unwrap()).collect();
        assert_eq!(attempts, expected, "{name}");
        assert!(attempts.len() <= 3, "{name}");
        assert!(!rolled_back || attempts.len() == 3, "{name}: {attempts:?}");
    }
    assert_eq!(sandbox.status()["staged"], Value::Null);
}

#[test]
fn a_version_name_that_could_alias_another_directory_is_rejected_by_the_self_check() {
    let sandbox = Sandbox::new("alias");
    let (code, stdout, _) = sandbox.stage(&sandbox.candidate("v1", "print=v1"), &[]);
    assert_eq!((code, stdout.as_str()), (0, "installed v1 as current\n"));
    let before = (sandbox.launch_json(), sandbox.versions());

    for (name, why) in [
        ("V1", "it may use only a-z, 0-9, '.', '_', '+' and '-'"),
        ("v1.", "it may not end with '.'"),
        ("nul.v1", "nul is a Windows device name"),
    ] {
        let script = sandbox.script("alias", &format!("echo {name}"));
        let (code, stdout, stderr) = sandbox.stage(&script, &[]);
        assert_eq!(
            (code, stdout.as_str(), stderr),
            (
                65,
                "",
                format!(
                    "pico-launcher: {}: the version check printed {name:?}, which is not a version name: {why}\n",
                    script.display()
                )
            )
        );
        assert_eq!((sandbox.launch_json(), sandbox.versions()), before);
    }
}

#[test]
fn a_stage_that_cannot_write_launch_json_keeps_the_slots_and_can_run_again() {
    let sandbox = Sandbox::new("stage-write-fails");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let temp = sandbox.home.join("state/launch.json.tmp");
    fs::create_dir(&temp).unwrap();

    let (code, _, stderr) = sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    assert_eq!(code, 1, "{stderr}");
    assert_eq!(sandbox.launch_json(), r#"{"current":"v1"}"#);

    fs::remove_dir(&temp).unwrap();
    let (code, stdout, _) = sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    assert_eq!((code, stdout.as_str()), (0, "staged v2\n"));
    assert_eq!(
        sandbox.status()["staged"],
        json!({"version": "v2", "failures": []})
    );
}

#[test]
fn stage_moves_the_release_in_only_while_it_holds_launch_json() {
    let sandbox = Sandbox::new("move-locked");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let candidate = sandbox.candidate("v2", "print=v2");
    let held = File::create(sandbox.home.join("state/launch.json.lock")).unwrap();
    held.lock().unwrap();
    let stage = sandbox
        .stage_command(&candidate, &[])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    wait_for("the version check", WAIT, || version_check_pid(&candidate));
    sleep(Duration::from_millis(200));
    assert_eq!(sandbox.versions(), ["v1"]);

    drop(held);
    let output = stage.wait_with_output().unwrap();
    assert_eq!(
        (
            output.status.code(),
            String::from_utf8(output.stdout).unwrap()
        ),
        (Some(0), "staged v2\n".to_owned()),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    assert_eq!(sandbox.versions(), ["v1", "v2"]);
}

#[test]
fn a_trial_whose_version_was_staged_again_meanwhile_is_promoted_as_the_same_release() {
    let sandbox = Sandbox::new("restaged-trial");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["await=up ready"]);
    let launcher = sandbox.launch(&["--stable-ms", "3000"]);
    sandbox.wait_log("the v2 spawn", |log| !log.is_empty());

    sandbox.stage(&sandbox.candidate("v3", "print=v3"), &[]);
    let (code, stdout, _) = sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    assert_eq!((code, stdout.as_str()), (0, "staged v2\n"));
    fs::write(sandbox.version_dir("v2").join("up"), "").unwrap();
    wait_for("the ready line", WAIT, || {
        Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready\n"))
    });
    let log = sandbox.wait_log("the promotion", |log| log.len() == 2);
    assert_eq!(
        trail(&log),
        [("v2", "spawn", Some(1)), ("v2", "promoted", None)]
    );
}

#[test]
fn a_promotion_that_cannot_be_written_is_retried() {
    let sandbox = Sandbox::new("promote-retry");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["await=up ready"]);
    let launcher = sandbox.launch(&["--stable-ms", "500", "--backoff-ms", "200"]);
    sandbox.wait_log("the v2 spawn", |log| !log.is_empty());
    let temp = sandbox.home.join("state/launch.json.tmp");
    fs::create_dir(&temp).unwrap();
    fs::write(sandbox.version_dir("v2").join("up"), "").unwrap();

    wait_for("the failed promotion", WAIT, || {
        Some(launcher.stderr()).filter(|err| err.contains("could not promote v2: "))
    });
    assert!(
        launcher.stderr().contains("; retrying in 200ms\n"),
        "{}",
        launcher.stderr()
    );
    fs::remove_dir(&temp).unwrap();
    let log = sandbox.wait_log("the promotion", |log| {
        log.iter().any(|line| line.event == "promoted")
    });
    assert_eq!(
        trail(&log),
        [("v2", "spawn", Some(1)), ("v2", "promoted", None)]
    );
    assert_eq!(
        sandbox.slots(),
        json!({"current": "v2", "previous": "v1", "staged": null, "running": "v2", "launcher": true})
    );
}

#[test]
fn status_never_shows_a_killed_launcher_s_running_version_as_the_new_launcher_s() {
    let sandbox = Sandbox::new("status-coherent");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["ready"]);
    let mut first = sandbox.launch(&[]);
    sandbox.wait_log("the v2 spawn", |log| !log.is_empty());
    first.signal(libc::SIGKILL);
    wait_for("the launcher to die", WAIT, || {
        first.child.try_wait().unwrap()
    });

    let held = File::create(sandbox.home.join("state/launch.json.lock")).unwrap();
    held.lock().unwrap();
    let _second = sandbox.launch(&[]);
    sleep(Duration::from_millis(300));
    let status = sandbox
        .cli_command("status", &[])
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    sleep(Duration::from_millis(300));
    drop(held);
    let output = status.wait_with_output().unwrap();
    assert_eq!(output.status.code(), Some(0));
    let status: Value = serde_json::from_slice(&output.stdout).unwrap();
    if !status["launcher"].is_null() {
        assert_eq!(status["running"], "v2", "{status}");
        assert_eq!(status["staged"]["failures"], json!([]), "{status}");
    } else {
        assert_eq!(status["running"], Value::Null, "{status}");
    }
    sandbox.wait_log("the second v2 spawn", |log| Sandbox::spawns(log).len() == 2);
}

#[test]
fn version_directories_no_slot_names_are_removed_when_the_launcher_starts() {
    let sandbox = Sandbox::new("sweep-at-start");
    for version in ["v0", "v1", "v2", "v3"] {
        sandbox.install(version, &["ready"]);
    }
    sandbox.write_launch_json(r#"{"current":"v2","previous":"v1"}"#);
    let _launcher = sandbox.launch(&[]);

    sandbox.wait_log("the spawn", |log| !log.is_empty());
    sandbox.wait_versions(&["v1", "v2"]);
}

#[test]
fn after_the_restricted_start_failed_current_starts_at_once_with_a_fresh_backoff() {
    let sandbox = Sandbox::new("roll-back-now");
    sandbox.install("v1", &["exit=1", "ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v3", "print=v3"), &[]);
    sandbox.plan("v3", &["exit=1"]);
    let launcher = sandbox.launch(&["--backoff-ms", "200"]);

    let log = sandbox.wait_log("the second v1 spawn", |log| log.len() == 10);
    assert_eq!(
        trail(&log)[5..],
        [
            ("v3", "exit", None),
            ("v3", "rolled-back", Some(3)),
            ("v1", "spawn", None),
            ("v1", "exit", None),
            ("v1", "spawn", None),
        ]
    );
    assert_delays(&launcher, &restart_delays(&log), &[200, 400, 200]);
}

#[test]
fn status_waits_while_another_process_holds_launch_json() {
    let sandbox = Sandbox::new("status-locked");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let held = File::create(sandbox.home.join("state/launch.json.lock")).unwrap();
    held.lock().unwrap();
    let mut status = sandbox
        .cli_command("status", &[])
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    sleep(Duration::from_millis(300));
    assert!(status.try_wait().unwrap().is_none());

    drop(held);
    let output = status.wait_with_output().unwrap();
    assert_eq!(output.status.code(), Some(0));
    assert_eq!(
        serde_json::from_slice::<Value>(&output.stdout).unwrap()["current"],
        "v1"
    );
}

#[test]
fn a_trial_stopped_before_its_stable_time_is_not_promoted_during_the_stop_grace() {
    let sandbox = Sandbox::new("stop-trial");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["ready ignore-term"]);
    let mut launcher = sandbox.launch(&["--stable-ms", "5000", "--stop-grace-ms", "7000"]);
    wait_for("the ready line", WAIT, || {
        Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready\n"))
    });

    launcher.signal(libc::SIGTERM);
    assert_eq!(launcher.exit_code(), 0);
    assert_eq!(
        trail(&sandbox.log()),
        [("v2", "spawn", Some(1)), ("v2", "exit", None)]
    );
    assert_eq!(
        sandbox.launch_json(),
        "{\"current\":\"v1\",\"previous\":null,\"staged\":{\"version\":\"v2\",\"failures\":[]},\"running\":null}\n"
    );
}

#[test]
fn a_sweep_cut_short_by_a_crash_is_finished_when_the_next_launcher_starts() {
    let sandbox = Sandbox::new("sweep-after-crash");
    for version in ["v1", "v2", "orphan"] {
        sandbox.install(version, &["ready"]);
    }
    sandbox.write_launch_json(r#"{"current":"v2","previous":"v1","staged":null,"running":"v2"}"#);
    let _launcher = sandbox.launch(&[]);

    sandbox.wait_log("the spawn", |log| !log.is_empty());
    sandbox.wait_versions(&["v1", "v2"]);
}

#[test]
fn a_restricted_start_that_cannot_start_rolls_back_at_once_with_a_fresh_backoff() {
    let sandbox = Sandbox::new("spawn-fail-roll-back");
    sandbox.install("v1", &["exit=1", "ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v3", "print=v3"), &[]);
    let runtime = sandbox.version_dir("v3").join("pico-runtime");
    fs::remove_file(&runtime).unwrap();
    fs::write(&runtime, "not executable").unwrap();
    let launcher = sandbox.launch(&["--backoff-ms", "200"]);

    let log = sandbox.wait_log("the second v1 spawn", |log| Sandbox::spawns(log).len() == 2);
    assert_eq!(
        trail(&log),
        [
            ("v3", "spawn-failed", Some(1)),
            ("v3", "spawn-failed", Some(2)),
            ("v3", "spawn-failed", Some(3)),
            ("v3", "rolled-back", Some(3)),
            ("v1", "spawn", None),
            ("v1", "exit", None),
            ("v1", "spawn", None),
        ]
    );
    assert_delays(&launcher, &restart_delays(&log), &[200, 400, 200]);
}

#[test]
fn a_version_check_past_its_timeout_is_killed_with_the_processes_it_started() {
    let sandbox = Sandbox::new("self-check-tree");
    let pid_file = sandbox.root.join("grandchild");
    let script = sandbox.script(
        "hangs",
        &format!(
            "exec 2>/dev/null\nsleep 60 &\necho $! > {}\nexec sleep 30",
            pid_file.display()
        ),
    );

    let started = Instant::now();
    let (code, _, stderr) = sandbox.stage(&script, &["--self-check-timeout-ms", "2000"]);
    assert_eq!(code, 65, "{stderr}");
    assert!(started.elapsed() < Duration::from_secs(10));
    let grandchild: u32 = fs::read_to_string(&pid_file)
        .unwrap()
        .trim()
        .parse()
        .unwrap();
    let until = Instant::now() + Duration::from_secs(2);
    while alive(grandchild) && Instant::now() < until {
        sleep(Duration::from_millis(10));
    }
    let survived = alive(grandchild);
    if survived {
        // SAFETY: the pid is the sleep that this test's script started.
        unsafe { libc::kill(grandchild as libc::pid_t, libc::SIGKILL) };
    }
    assert!(
        !survived,
        "the version check's child {grandchild} outlived stage"
    );
}

fn version_check_pid(candidate: &Path) -> Option<u32> {
    let events = fs::read_to_string(candidate.join("events")).ok()?;
    events.lines().find_map(|line| {
        line.strip_prefix("version pid=")?
            .split(' ')
            .next()?
            .parse()
            .ok()
    })
}

#[test]
fn stage_finishes_the_removal_a_killed_process_left_and_leaves_other_names_alone() {
    let sandbox = Sandbox::new("stage-leftovers");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    fs::create_dir_all(sandbox.home.join("versions/v0~1/packages")).unwrap();
    fs::create_dir_all(sandbox.home.join("versions/My Notes~1")).unwrap();

    let (code, stdout, stderr) = sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    assert_eq!((code, stdout.as_str()), (0, "staged v2\n"), "{stderr}");
    assert_eq!(sandbox.versions(), ["My Notes~1", "v1", "v2"]);
}

#[test]
fn a_version_is_renamed_to_what_no_version_is_called_before_its_files_go() {
    let sandbox = Sandbox::new("remove-renames");
    for version in ["v0", "v1"] {
        sandbox.install(version, &["ready"]);
    }
    let kept = sandbox.version_dir("v0").join("packages");
    fs::create_dir(&kept).unwrap();
    fs::write(kept.join("source.ts"), "").unwrap();
    // A directory whose entries cannot be removed stops the delete halfway, as a kill would.
    fs::set_permissions(&kept, fs::Permissions::from_mode(0o555)).unwrap();
    sandbox.set_current("v1");
    let launcher = sandbox.launch(&[]);
    sandbox.wait_log("the spawn", |log| !log.is_empty());

    assert_eq!(sandbox.versions(), ["v0~1", "v1"]);
    drop(launcher);

    // Installed and dropped again before those files are gone.
    sandbox.install("v0", &["ready"]);
    let launcher = sandbox.launch(&[]);
    sandbox.wait_log("the second spawn", |log| Sandbox::spawns(log).len() == 2);
    sandbox.wait_versions(&["v0~1", "v1"]);
    drop(launcher);

    let kept = sandbox.home.join("versions/v0~1/packages");
    fs::set_permissions(&kept, fs::Permissions::from_mode(0o755)).unwrap();
    let _launcher = sandbox.launch(&[]);
    sandbox.wait_versions(&["v1"]);
}

#[test]
fn the_daemon_starts_before_the_files_of_a_removed_version_are_gone() {
    let sandbox = Sandbox::new("spawn-before-delete");
    sandbox.install("v0", &["ready"]);
    sandbox.fill("v0");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let mut command = sandbox.command(&[]);
    pin_to_one_cpu(&mut command);
    let _launcher = Launcher::start(command, &sandbox.root);

    let spawned = sandbox.wait_log("the spawn", |log| !log.is_empty())[0].at;
    sandbox.wait_versions(&["v1"]);
    let changed = sandbox.versions_changed();
    assert!(
        spawned < changed,
        "the daemon was spawned at {spawned:?}, the last file went at {changed:?}"
    );
}

// A pipe with no room left, so that a process writing to it blocks until the test reads.
// std's pipe is close-on-exec, so no other test's child holds it open, and a test that panics
// closes the read end, which ends a stage blocked on a write.
fn full_pipe() -> (io::PipeReader, io::PipeWriter, usize) {
    let (reader, mut writer) = io::pipe().unwrap();
    // SAFETY: the descriptor is open; fcntl takes and returns integers.
    let flags = unsafe { libc::fcntl(writer.as_raw_fd(), libc::F_GETFL) };
    // SAFETY: as above.
    unsafe { libc::fcntl(writer.as_raw_fd(), libc::F_SETFL, flags | libc::O_NONBLOCK) };
    let mut filled = 0;
    while writer.write(b".").is_ok() {
        filled += 1;
    }
    // SAFETY: as above. The flag belongs to the open file, so a child's copy blocks again.
    unsafe { libc::fcntl(writer.as_raw_fd(), libc::F_SETFL, flags) };
    (reader, writer, filled)
}

// Makes the directory removable again when the test ends, also when it panics.
struct Unprotect(Vec<PathBuf>);

impl Drop for Unprotect {
    fn drop(&mut self) {
        for path in &self.0 {
            let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o755));
        }
    }
}

#[test]
fn stage_lets_go_of_launch_json_before_it_reports_what_it_could_not_delete() {
    let sandbox = Sandbox::new("unlock-before-delete");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    let kept = sandbox.version_dir("v2").join("packages");
    fs::create_dir(&kept).unwrap();
    fs::write(kept.join("source.ts"), "").unwrap();
    // The delete of v2 stops at this directory, so stage has something to report.
    fs::set_permissions(&kept, fs::Permissions::from_mode(0o555)).unwrap();
    let _unprotect = Unprotect(vec![kept, sandbox.version_dir("v2~1").join("packages")]);
    // Stage blocks in the write of its report until the test reads the pipe.
    let (mut reader, writer, filled) = full_pipe();
    let mut command = sandbox.stage_command(&sandbox.candidate("v3", "print=v3"), &[]);
    let mut stage = command
        .stdout(Stdio::null())
        .stderr(writer.try_clone().unwrap())
        .spawn()
        .unwrap();
    drop((command, writer));
    wait_for("the recorded stage", WAIT, || {
        sandbox.launch_json().contains("v3").then_some(())
    });
    let json = File::open(sandbox.home.join("state/launch.json.lock")).unwrap();
    wait_for("launch.json to be let go", Duration::from_secs(5), || {
        json.try_lock().ok()
    });
    drop(json);

    let mut stderr = Vec::new();
    reader.read_to_end(&mut stderr).unwrap();
    assert!(stage.wait().unwrap().success());
    assert_eq!(sandbox.versions(), ["v1", "v2~1", "v3"]);
    let (filler, report) = stderr.split_at(filled);
    assert!(filler.iter().all(|byte| *byte == b'.'));
    let report = String::from_utf8_lossy(report);
    assert!(
        report.starts_with("pico-launcher: could not remove ") && report.lines().count() == 1,
        "{report}"
    );
}

#[test]
fn stage_moves_the_directory_a_symlink_to_a_release_leads_to() {
    let sandbox = Sandbox::new("stage-symlink");
    sandbox.candidate("v1", "print=v1");
    let link = sandbox.root.join("candidates/latest");
    symlink("v1", &link).unwrap();

    let (code, stdout, stderr) = sandbox.stage(&link, &[]);
    assert_eq!(
        (code, stdout.as_str()),
        (0, "installed v1 as current\n"),
        "{stderr}"
    );
    let installed = sandbox.version_dir("v1");
    assert!(fs::symlink_metadata(&installed).unwrap().is_dir());
    assert!(installed.join("version").exists());
}

#[test]
fn a_stage_killed_during_its_check_leaves_versions_as_they_were_and_the_next_stage_works() {
    let sandbox = Sandbox::new("stage-killed");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let slow = sandbox.candidate("slow", "sleep=5000 print=v3");
    let mut killed = sandbox
        .stage_command(&slow, &[])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    let check = wait_for("the version check", WAIT, || version_check_pid(&slow));
    killed.kill().unwrap();
    killed.wait().unwrap();
    // SAFETY: the pid is the fake's version check that the killed stage started for this test.
    unsafe { libc::kill(check as libc::pid_t, libc::SIGKILL) };
    assert_eq!(sandbox.versions(), ["v1"]);

    let (code, stdout, stderr) = sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    assert_eq!((code, stdout.as_str()), (0, "staged v2\n"), "{stderr}");
    assert_eq!(sandbox.versions(), ["v1", "v2"]);
}

#[test]
fn a_second_stage_waits_for_the_first() {
    let sandbox = Sandbox::new("stage-twice");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let first = sandbox.candidate("v2", "await=go print=v2");
    let running = sandbox
        .stage_command(&first, &[])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    wait_for("the first version check", WAIT, || {
        version_check_pid(&first)
    });
    let second = sandbox.candidate("v3", "print=v3");
    let (code, _, stderr) = sandbox.stage(&second, &["--stage-lock-timeout-ms", "100"]);
    assert_eq!(
        (code, stderr),
        (
            75,
            format!(
                "pico-launcher: another stage is running: {} is still locked after 100ms\n",
                sandbox.home.join("state/stage.lock").display()
            )
        )
    );
    assert_eq!(version_check_pid(&second), None);

    let waiting = sandbox
        .stage_command(&second, &[])
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    sleep(Duration::from_millis(500));
    assert_eq!(version_check_pid(&second), None);
    fs::write(first.join("go"), "").unwrap();
    let first_out = running.wait_with_output().unwrap();
    assert_eq!(
        (
            first_out.status.code(),
            String::from_utf8(first_out.stdout).unwrap()
        ),
        (Some(0), "staged v2\n".to_owned()),
        "{}",
        String::from_utf8_lossy(&first_out.stderr)
    );
    let second_out = waiting.wait_with_output().unwrap();
    assert_eq!(
        (
            second_out.status.code(),
            String::from_utf8(second_out.stdout).unwrap()
        ),
        (Some(0), "staged v3\n".to_owned()),
        "{}",
        String::from_utf8_lossy(&second_out.stderr)
    );
    assert!(
        sandbox
            .launch_json()
            .contains(r#""staged":{"version":"v3","failures":[]}"#)
    );
}

const FAST: [&str; 4] = ["--backoff-ms", "30", "--backoff-max-ms", "30"];

#[test]
fn the_current_version_that_exits_before_ready_is_started_normally_twice_then_restricted_then_normally_again()
 {
    let sandbox = Sandbox::new("current-crashes");
    sandbox.install("v1", &["exit=1"]);
    sandbox.set_current("v1");
    let _launcher = sandbox.launch(&FAST);

    wait_for("four spawns", WAIT, || {
        Some(restricted_spawns(&sandbox, "v1")).filter(|spawns| spawns.len() >= 4)
    });
    assert_eq!(
        restricted_spawns(&sandbox, "v1")[..4],
        [false, false, true, false]
    );
}

#[test]
fn the_current_version_that_exits_after_ready_before_the_stable_time_fails_like_one_that_never_was_ready()
 {
    let sandbox = Sandbox::new("current-early-exits");
    sandbox.install("v1", &["ready sleep=200 exit=1"]);
    sandbox.set_current("v1");
    let _launcher = sandbox.launch(&[FAST.as_slice(), &["--stable-ms", "5000"]].concat());

    wait_for("three spawns", WAIT, || {
        Some(restricted_spawns(&sandbox, "v1")).filter(|spawns| spawns.len() >= 3)
    });
    assert_eq!(restricted_spawns(&sandbox, "v1")[..3], [false, false, true]);
}

#[test]
fn one_exit_of_the_current_version_is_followed_by_a_normal_start_and_a_good_run_forgets_it() {
    let sandbox = Sandbox::new("current-one-crash");
    sandbox.install(
        "v1",
        &[
            "exit=1",
            "ready sleep=400 exit=1",
            "exit=1",
            "exit=1",
            "exit=1",
        ],
    );
    sandbox.set_current("v1");
    let _launcher = sandbox.launch(&[FAST.as_slice(), &["--stable-ms", "200"]].concat());

    wait_for("five spawns", WAIT, || {
        Some(restricted_spawns(&sandbox, "v1")).filter(|spawns| spawns.len() >= 5)
    });
    assert_eq!(
        restricted_spawns(&sandbox, "v1")[..5],
        [false, false, false, false, true]
    );
}

#[test]
fn a_restricted_start_of_the_current_version_that_is_refused_ends_the_launcher_with_79() {
    let sandbox = Sandbox::new("current-refused-restricted");
    sandbox.install("v1", &["exit=1", "exit=1", "exit=79"]);
    sandbox.set_current("v1");
    let mut launcher = sandbox.launch(&FAST);
    assert_eq!(launcher.exit_code(), 79);
    assert_eq!(restricted_spawns(&sandbox, "v1"), [false, false, true]);
}

#[test]
fn a_held_home_costs_the_trial_no_try_and_repeats_the_same_kind_of_start() {
    let sandbox = Sandbox::new("trial-75");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["exit=79", "exit=75", "exit=75", "ready"]);
    let _launcher = sandbox.launch(&FAST);

    let log = sandbox.wait_log("four v2 spawns", |log| Sandbox::spawns(log).len() == 4);
    assert_eq!(restricted_spawns(&sandbox, "v2"), [false, true, true, true]);
    assert!(log.iter().all(|line| line.event != "rolled-back"));
}

#[test]
fn a_trial_that_prints_no_ready_line_is_killed_and_failed_like_any_other_end() {
    let sandbox = Sandbox::new("trial-no-ready");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["sleep=60000"]);
    let _launcher = sandbox.launch(&[FAST.as_slice(), &["--ready-timeout-ms", "300"]].concat());
    sandbox.wait_log("the rollback", |log| {
        log.iter().any(|line| line.event == "rolled-back")
    });

    let record: Value = serde_json::from_str(
        &fs::read_to_string(sandbox.home.join("state/rolled-back.json")).unwrap(),
    )
    .unwrap();
    let ended: Vec<_> = record["failures"]
        .as_array()
        .unwrap()
        .iter()
        .map(|start| start["ended"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(
        ended,
        ["printed no ready line within 300ms; pico-launcher killed it"; 3]
    );
}

#[test]
fn a_refused_start_records_its_problems_and_a_crash_records_its_last_lines() {
    let sandbox = Sandbox::new("record-details");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["refuse=tool_x_is_in_both exit=79", "exit=1"]);
    let _launcher = sandbox.launch(&FAST);
    sandbox.wait_log("the rollback", |log| {
        log.iter().any(|line| line.event == "rolled-back")
    });

    let record: Value = serde_json::from_str(
        &fs::read_to_string(sandbox.home.join("state/rolled-back.json")).unwrap(),
    )
    .unwrap();
    assert_eq!(
        record["failures"][0]["problems"],
        json!(["tool x is in both"])
    );
    assert_eq!(record["failures"][0]["code"], 79);
    assert!(record["failures"][0].get("lines").is_none());
    assert!(record["failures"][1].get("problems").is_none());
    let lines = record["failures"][1]["lines"].as_array().unwrap();
    assert!(
        lines
            .iter()
            .any(|line| line.as_str().unwrap().ends_with("on stdout"))
    );
    assert!(
        lines
            .iter()
            .any(|line| line.as_str().unwrap().ends_with("on stderr"))
    );
    assert!(
        record["failures"][1]["lines"][0]
            .as_str()
            .unwrap()
            .starts_with("fake-daemon ")
    );
}

#[test]
fn a_restricted_daemon_is_handed_how_the_normal_starts_ended_and_a_normal_one_is_not() {
    let sandbox = Sandbox::new("hand-over");
    sandbox.install("v1", &["exit=1", "exit=1", "ready", "await=never"]);
    sandbox.set_current("v1");
    let _launcher = sandbox.launch(&FAST);
    let file = sandbox.home.join("state/failed-starts.json");
    let handed: Value = wait_for("the hand-over", WAIT, || {
        serde_json::from_str(&fs::read_to_string(&file).ok()?).ok()
    });
    let ended: Vec<_> = handed["failures"]
        .as_array()
        .unwrap()
        .iter()
        .map(|start| start["ended"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(ended, ["exited with code 1 before it was ready"; 2]);
    assert_eq!(
        fs::metadata(&file).unwrap().permissions().mode() & 0o777,
        0o600
    );
}

#[test]
fn a_stop_on_trial_starts_the_count_over_and_the_next_start_is_normal() {
    let sandbox = Sandbox::new("trial-stop-resets");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["exit=1", "exit=1", "ready"]);
    let mut first = sandbox.launch(&FAST);
    wait_for("the restricted start to be ready", WAIT, || {
        Some(first.stdout()).filter(|out| out.contains("pico-daemon ready\n"))
    });
    assert_eq!(
        sandbox.status()["staged"]["failures"]
            .as_array()
            .unwrap()
            .len(),
        2
    );

    first.signal(libc::SIGTERM);
    assert_eq!(first.exit_code(), 0);
    assert_eq!(sandbox.status()["staged"]["failures"], json!([]));
    sandbox.plan("v2", &["ready"]);
    let _second = sandbox.launch(&FAST);
    wait_for("the second launcher's start", WAIT, || {
        Some(restricted_spawns(&sandbox, "v2")).filter(|spawns| spawns.len() == 4)
    });
    assert_eq!(
        restricted_spawns(&sandbox, "v2"),
        [false, false, true, false]
    );
}

#[test]
fn a_trial_is_promoted_after_a_stable_restricted_run_and_the_next_start_is_normal() {
    let sandbox = Sandbox::new("trial-restricted-promoted");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["exit=1", "exit=1", "ready"]);
    let mut first = sandbox.launch(&[FAST.as_slice(), &["--stable-ms", "300"]].concat());
    sandbox.wait_log("the promotion", |log| {
        log.iter().any(|line| line.event == "promoted")
    });
    assert_eq!(
        sandbox.slots(),
        json!({"current": "v2", "previous": "v1", "staged": null, "running": "v2", "launcher": true})
    );

    first.signal(libc::SIGTERM);
    assert_eq!(first.exit_code(), 0);
    sandbox.plan("v2", &["ready"]);
    let _second = sandbox.launch(&FAST);
    wait_for("the next start", WAIT, || {
        Some(restricted_spawns(&sandbox, "v2")).filter(|spawns| spawns.len() == 4)
    });
    assert_eq!(
        restricted_spawns(&sandbox, "v2"),
        [false, false, true, false]
    );
}

#[test]
fn a_launcher_killed_in_the_middle_of_a_failing_trial_goes_on_from_the_failed_starts_it_had_recorded()
 {
    let sandbox = Sandbox::new("trial-sigkill");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["exit=1", "ready", "exit=1"]);
    let mut first = sandbox.launch(&FAST);
    wait_for("the second start to be ready", WAIT, || {
        Some(first.stdout()).filter(|out| out.contains("pico-daemon ready\n"))
    });
    first.signal(libc::SIGKILL);
    wait_for("the launcher to die", WAIT, || {
        first.child.try_wait().unwrap()
    });
    assert_eq!(
        sandbox.status()["staged"]["failures"]
            .as_array()
            .unwrap()
            .len(),
        1
    );

    let _second = sandbox.launch(&FAST);
    sandbox.wait_log("the end of the trial", |log| {
        log.iter().any(|line| line.event == "rolled-back")
    });
    assert_eq!(sandbox.status()["staged"], Value::Null);
}

#[test]
fn exit_3_on_trial_starts_the_count_over() {
    let sandbox = Sandbox::new("trial-exit-3-resets");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["exit=1", "exit=3", "exit=1", "ready"]);
    let _launcher = sandbox.launch(&FAST);

    wait_for("four spawns", WAIT, || {
        Some(restricted_spawns(&sandbox, "v2")).filter(|spawns| spawns.len() == 4)
    });
    assert_eq!(restricted_spawns(&sandbox, "v2"), [false; 4]);
}

#[test]
fn a_crash_records_no_problems_from_an_older_refusal() {
    let sandbox = Sandbox::new("stale-refusal");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["exit=1"]);
    fs::write(
        sandbox.home.join("state/start-refused.json"),
        r#"{"problems":[{"plugins":[],"message":"an older refusal"}]}"#,
    )
    .unwrap();
    let _launcher = sandbox.launch(&FAST);
    sandbox.wait_log("the rollback", |log| {
        log.iter().any(|line| line.event == "rolled-back")
    });

    let text = fs::read_to_string(sandbox.home.join("state/rolled-back.json")).unwrap();
    assert!(!text.contains("an older refusal"), "{text}");
    assert!(!sandbox.home.join("state/start-refused.json").exists());
}

#[test]
fn a_failed_start_of_a_superseded_trial_is_not_charged_to_the_newer_version() {
    let sandbox = Sandbox::new("superseded-failure");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["await=go exit=1"]);
    let _launcher = sandbox.launch(&FAST);
    sandbox.wait_log("the v2 spawn", |log| !log.is_empty());
    sandbox.stage(&sandbox.candidate("v3", "print=v3"), &[]);
    sandbox.plan("v3", &["ready"]);
    fs::write(sandbox.version_dir("v2").join("go"), "").unwrap();

    let log = sandbox.wait_log("the v3 spawn", |log| Sandbox::spawns(log).len() == 2);
    assert_eq!(trail(&log)[2], ("v3", "spawn", Some(1)));
    assert_eq!(sandbox.status()["staged"]["failures"], json!([]));
}

#[test]
fn a_refusal_keeps_every_problem_whole_in_the_record() {
    let sandbox = Sandbox::new("refusal-whole");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["refuse-many=12x40 exit=79", "exit=1"]);
    let _launcher = sandbox.launch(&FAST);
    sandbox.wait_log("the rollback", |log| {
        log.iter().any(|line| line.event == "rolled-back")
    });

    let record: Value = serde_json::from_str(
        &fs::read_to_string(sandbox.home.join("state/rolled-back.json")).unwrap(),
    )
    .unwrap();
    let problems = record["failures"][0]["problems"].as_array().unwrap();
    assert_eq!(problems.len(), 12);
    assert!(
        problems
            .iter()
            .enumerate()
            .all(|(n, problem)| problem.as_str().unwrap() == format!("problem {n} ").repeat(40)),
        "{problems:?}"
    );
}

#[test]
fn a_refusal_left_behind_by_a_start_that_did_not_exit_79_explains_nothing() {
    let sandbox = Sandbox::new("refusal-left");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    sandbox.stage(&sandbox.candidate("v2", "print=v2"), &[]);
    sandbox.plan("v2", &["refuse=left_over exit=1"]);
    let _launcher = sandbox.launch(&FAST);
    sandbox.wait_log("the rollback", |log| {
        log.iter().any(|line| line.event == "rolled-back")
    });

    let text = fs::read_to_string(sandbox.home.join("state/rolled-back.json")).unwrap();
    assert!(!text.contains("left over"), "{text}");
    assert!(text.contains(r#""lines""#), "{text}");
}

#[test]
fn the_launcher_log_is_private_from_the_moment_it_is_created() {
    let sandbox = Sandbox::new("log-private");
    sandbox.install("v1", &["ready"]);
    sandbox.set_current("v1");
    let file = sandbox.root.join("launcher.log");
    let _launcher = sandbox.launch(&["--log-file", file.to_str().unwrap()]);
    wait_for("the daemon's output in the log file", WAIT, || {
        fs::read_to_string(&file)
            .is_ok_and(|log| log.contains("pico-daemon ready\n"))
            .then_some(())
    });

    assert_eq!(
        fs::metadata(&file).unwrap().permissions().mode() & 0o777,
        0o600
    );
}

#[test]
fn a_stop_while_the_launcher_waits_for_a_dead_daemon_s_output_keeps_the_trial_and_shows_no_daemon()
{
    let sandbox = Sandbox::new("stop-in-settle");
    sandbox.install("v1", &["ready"]);
    sandbox.install("v3", &["ready heartbeat exit=1"]);
    sandbox.write_launch_json(
        &json!({"current": "v1", "staged": {"version": "v3", "failures": [json!({"restricted": false, "at": "2027-01-01T00:00:00.000Z", "ended": "exited with code 1 before it was ready", "code": 1, "lines": ["boom"]}), json!({"restricted": false, "at": "2027-01-01T00:00:00.000Z", "ended": "exited with code 1 before it was ready", "code": 1, "lines": ["boom"]})]}})
            .to_string(),
    );
    let mut launcher = sandbox.launch(&["--stop-grace-ms", "6000"]);

    let log = sandbox.wait_log("the exit", |log| {
        log.iter().any(|line| line.event == "exit")
    });
    assert_eq!(log[0].attempt, Some(3));
    wait_for("the record to drop the daemon", WAIT, || {
        sandbox.status()["launcher"]["daemon"]
            .is_null()
            .then_some(())
    });
    launcher.signal(libc::SIGTERM);

    assert_eq!(launcher.exit_code(), 0);
    assert_eq!(
        sandbox.slots(),
        json!({"current": "v1", "previous": null, "staged": {"version": "v3", "failures": []}, "running": null, "launcher": false})
    );
    assert!(!sandbox.home.join("state/rolled-back.json").exists());
}
