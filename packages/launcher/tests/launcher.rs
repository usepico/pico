#![cfg(unix)]

use std::{
    collections::HashMap,
    fs::{self, File},
    io::Read,
    os::unix::fs::symlink,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::atomic::{AtomicU32, Ordering},
    thread::sleep,
    time::{Duration, Instant, SystemTime},
};

const LAUNCHER: &str = env!("CARGO_BIN_EXE_pico-launcher");

fn fake_daemon() -> PathBuf {
    let fake = Path::new(LAUNCHER)
        .parent()
        .unwrap()
        .join("examples/fake_daemon");
    assert!(fake.exists(), "cargo test builds {}", fake.display());
    fake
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

const WAIT: Duration = Duration::from_secs(10);

#[derive(Debug)]
struct LogLine {
    at: SystemTime,
    version: String,
    pid: Option<u32>,
    event: String,
    ended: Option<String>,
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

    fn log(&self) -> Vec<LogLine> {
        fs::read_to_string(self.home.join("state/launch.log"))
            .unwrap_or_default()
            .lines()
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
        .filter(|pair| pair[0].event == "exit" && pair[1].event == "spawn")
        .map(|pair| millis_between(&pair[0], &pair[1]))
        .collect()
}

fn assert_delays(delays: &[u128], expected: &[u128]) {
    assert_eq!(delays.len(), expected.len(), "{delays:?}");
    for (delay, expected) in delays.iter().zip(expected) {
        assert!(
            *delay + 2 >= *expected && *delay < expected + 300,
            "delays {delays:?}, expected about {expected:?}"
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
            "start pid={pid} argv=--home {} daemon\n",
            sandbox.home.display()
        )
    );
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
            "start pid={} argv=--home {} daemon\n",
            log[0].pid.unwrap(),
            sandbox.home.display()
        )
    );
    assert!(!sandbox.root.join("elsewhere/h").exists());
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
            "ready sleep=1300 exit=1",
            "ready exit=1",
            "ready",
        ],
    );
    sandbox.set_current("v1");
    let _launcher = sandbox.launch(&["--backoff-ms", "200", "--stable-ms", "1000"]);

    let log = sandbox.wait_log("six spawns", |log| Sandbox::spawns(log).len() == 6);
    assert_delays(&restart_delays(&log), &[200, 400, 800, 200, 400]);
    assert!(
        log.iter()
            .filter(|line| line.event == "exit")
            .all(|line| line.ended.as_deref() == Some("code=1"))
    );
}

#[test]
fn exit_3_respawns_at_once_with_the_current_version_read_again() {
    let sandbox = Sandbox::new("restart");
    sandbox.install("v1", &["ready sleep=700 exit=3"]);
    sandbox.install("v2", &["ready"]);
    sandbox.set_current("v1");
    let _launcher = sandbox.launch(&[]);

    sandbox.wait_log("the v1 spawn", |log| !log.is_empty());
    sandbox.set_current("v2");
    let log = sandbox.wait_log("the v2 spawn", |log| Sandbox::spawns(log).len() == 2);
    let versions: Vec<_> = log
        .iter()
        .map(|line| (line.version.as_str(), line.event.as_str()))
        .collect();
    assert_eq!(versions, [("v1", "spawn"), ("v1", "exit"), ("v2", "spawn")]);
    assert!(millis_between(&log[1], &log[2]) < 200, "{log:?}");
    wait_for("v2 to start", WAIT, || {
        Some(sandbox.events("v2")).filter(|events| events.starts_with("start "))
    });
}

#[test]
fn exit_3_keeps_the_crash_count() {
    let sandbox = Sandbox::new("restart-keeps");
    sandbox.install("v1", &["exit=1", "exit=1", "exit=3", "exit=1", "ready"]);
    sandbox.set_current("v1");
    let _launcher = sandbox.launch(&["--backoff-ms", "200"]);

    let log = sandbox.wait_log("five spawns", |log| Sandbox::spawns(log).len() == 5);
    let delays = restart_delays(&log);
    assert!(delays[2] < 100, "{delays:?}");
    assert_delays(&[delays[0], delays[1], delays[3]], &[200, 400, 800]);
}

#[test]
fn a_stable_run_that_ends_with_exit_3_starts_the_delays_over() {
    let sandbox = Sandbox::new("restart-stable");
    sandbox.install(
        "v1",
        &[
            "exit=1",
            "exit=1",
            "ready sleep=1300 exit=3",
            "exit=1",
            "ready",
        ],
    );
    sandbox.set_current("v1");
    let _launcher = sandbox.launch(&["--backoff-ms", "200", "--stable-ms", "1000"]);

    let log = sandbox.wait_log("five spawns", |log| Sandbox::spawns(log).len() == 5);
    let delays = restart_delays(&log);
    assert!(delays[2] < 100, "{delays:?}");
    assert_delays(&[delays[0], delays[1], delays[3]], &[200, 400, 200]);
}

#[test]
fn exit_0_64_and_78_end_the_launcher_with_the_same_code() {
    for code in [0, 64, 78] {
        let sandbox = Sandbox::new("final");
        sandbox.install("v1", &[&format!("ready exit={code}")]);
        sandbox.set_current("v1");
        let mut launcher = sandbox.launch(&["--backoff-ms", "50"]);

        assert_eq!(launcher.exit_code(), code);
        let exited = SystemTime::now();
        let log = sandbox.log();
        let lingered = exited.duration_since(log[1].at).unwrap();
        assert!(lingered < Duration::from_millis(700), "{lingered:?}");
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
}

#[test]
fn exit_75_is_retried_after_the_backoff() {
    let sandbox = Sandbox::new("locked");
    sandbox.install("v1", &["exit=75", "ready"]);
    sandbox.set_current("v1");
    let mut launcher = sandbox.launch(&["--backoff-ms", "300"]);

    let log = sandbox.wait_log("the retry", |log| Sandbox::spawns(log).len() == 2);
    assert_eq!(log[1].ended.as_deref(), Some("code=75"));
    assert_delays(&restart_delays(&log), &[300]);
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
    assert!((400..700).contains(&up), "killed after {up} ms");
    assert_delays(&restart_delays(&log), &[300]);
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
    sandbox.install("v1", &["ready orphan exit=3", "ready"]);
    sandbox.set_current("v1");
    let _launcher = sandbox.launch(&[]);

    let log = sandbox.wait_log("the respawn", |log| Sandbox::spawns(log).len() == 2);
    assert!(sandbox.events("v1").contains("grandchild pid="));
    assert!(millis_between(&log[0], &log[2]) < 300, "{log:?}");
}

#[test]
fn a_grandchild_holding_the_old_output_adds_nothing_to_the_uptime() {
    let sandbox = Sandbox::new("uptime-grandchild");
    sandbox.install(
        "v1",
        &["exit=1", "exit=1", "ready sleep=100 orphan exit=1", "ready"],
    );
    sandbox.set_current("v1");
    let _launcher = sandbox.launch(&["--backoff-ms", "200", "--stable-ms", "500"]);

    let log = sandbox.wait_log("four spawns", |log| Sandbox::spawns(log).len() == 4);
    assert!(sandbox.events("v1").contains("grandchild pid="));
    assert_delays(&restart_delays(&log), &[200, 400, 800]);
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
    loop {
        let read = stdout.read(&mut buffer).unwrap();
        if read == 0 {
            break;
        }
        received += buffer[..read].iter().filter(|byte| **byte == b'x').count();
        sleep(Duration::from_millis(150));
    }
    assert_eq!(launcher.exit_code(), 0);
    assert_eq!(received, 120_000, "{}", launcher.stderr());
}

#[test]
fn a_stop_that_arrives_with_the_daemon_s_exit_wins() {
    for _ in 0..3 {
        let sandbox = Sandbox::new("stop-race");
        sandbox.install("v1", &["ready sleep=300 exit=78"]);
        sandbox.set_current("v1");
        let mut launcher = sandbox.launch(&[]);
        wait_for("the ready line", WAIT, || {
            Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready"))
        });

        launcher.signal(libc::SIGSTOP);
        wait_for("the daemon to exit", WAIT, || {
            Some(sandbox.events("v1")).filter(|events| events.contains("exit pid="))
        });
        sleep(Duration::from_millis(200));
        launcher.signal(libc::SIGTERM);
        launcher.signal(libc::SIGCONT);
        assert_eq!(launcher.exit_code(), 0);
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
            format!(r#"{file}: current "../v1" is not a version name"#),
        ),
        (
            r#"{"current":""}"#,
            format!(r#"{file}: current "" is not a version name"#),
        ),
        (
            r#"{"current":"C:evil"}"#,
            format!(r#"{file}: current "C:evil" is not a version name"#),
        ),
        (
            r#"{"current":"v1\nevent=exit code=0"}"#,
            format!(r#"{file}: current "v1\nevent=exit code=0" is not a version name"#),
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
    ] {
        let mut command = Command::new(LAUNCHER);
        command.current_dir(&sandbox.root).args(args);
        let (code, stderr) = run(command, &sandbox.root);
        assert_eq!(code, 64, "{args:?}");
        assert!(
            stderr.ends_with("\nusage: pico-launcher --home <dir>\n"),
            "{stderr}"
        );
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
        let pid = sandbox.log()[0].pid.unwrap();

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
fn a_daemon_that_ignores_sigterm_is_killed_after_the_stop_grace() {
    let sandbox = Sandbox::new("grace");
    sandbox.install("v1", &["ready ignore-term"]);
    sandbox.set_current("v1");
    let mut launcher = sandbox.launch(&["--stop-grace-ms", "500"]);
    wait_for("the ready line", WAIT, || {
        Some(launcher.stdout()).filter(|out| out.contains("pico-daemon ready"))
    });
    let pid = sandbox.log()[0].pid.unwrap();

    let stopped = Instant::now();
    launcher.signal(libc::SIGTERM);
    assert_eq!(launcher.exit_code(), 0);
    let took = stopped.elapsed();
    assert!(took >= Duration::from_millis(500), "{took:?}");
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
    let mut launcher = sandbox.launch(&["--stop-grace-ms", "800"]);
    wait_for("the grandchild's output", WAIT, || {
        Some(launcher.stdout()).filter(|out| out.contains("beat\n"))
    });

    let stopped = Instant::now();
    launcher.signal(libc::SIGTERM);
    assert_eq!(launcher.exit_code(), 0);
    let took = stopped.elapsed();
    assert!(took < Duration::from_millis(1500), "{took:?}");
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
    let mut launcher = sandbox.launch(&["--backoff-ms", "5000"]);
    sandbox.wait_log("the exit", |log| log.len() == 2);

    let stopped = Instant::now();
    launcher.signal(libc::SIGTERM);
    assert_eq!(launcher.exit_code(), 0);
    assert!(stopped.elapsed() < Duration::from_secs(1));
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
