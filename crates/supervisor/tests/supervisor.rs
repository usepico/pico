use std::{
    fs,
    io::{Read, Write},
    net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener, TcpStream, UdpSocket},
    os::unix::{fs::PermissionsExt, process::CommandExt},
    path::{Path, PathBuf},
    process::{Child, Command, ExitStatus, Stdio},
    sync::atomic::{AtomicU32, Ordering},
    time::{Duration, Instant},
};

use serde_json::Value;

const SUPERVISOR: &str = env!("CARGO_BIN_EXE_pico-supervisor");

fn fake_daemon() -> PathBuf {
    Path::new(SUPERVISOR)
        .parent()
        .unwrap()
        .join("examples")
        .join("fake_daemon")
}

struct Sandbox {
    root: PathBuf,
    home: PathBuf,
}

impl Sandbox {
    fn new(name: &str) -> Self {
        static SEQ: AtomicU32 = AtomicU32::new(0);
        let root = std::env::temp_dir().join(format!(
            "pico-supervisor-test-{name}-{}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = fs::remove_dir_all(&root);
        let home = root.join("home");
        fs::create_dir_all(&home).unwrap();
        Self { root, home }
    }

    fn command(&self, behavior: &str, flags: &[&str]) -> Command {
        let mut command = Command::new(SUPERVISOR);
        command.arg("run").arg("--home").arg(&self.home).args([
            "--ready-timeout-ms",
            "1500",
            "--backoff-ms",
            "100",
            "--backoff-max-ms",
            "800",
            "--stable-ms",
            "3000",
            "--crash-window-ms",
            "60000",
            "--stop-grace-ms",
            "3000",
        ]);
        command
            .args(flags)
            .arg("--")
            .arg(fake_daemon())
            .args(["--behavior", behavior]);
        command
    }

    fn spawn(&self, behavior: &str, flags: &[&str]) -> Supervised {
        Supervised::start(
            self.command(behavior, flags),
            &self.root.join("supervisor.stderr"),
        )
    }

    fn file(&self, name: &str) -> PathBuf {
        self.home.join("state/supervisor").join(name)
    }

    fn control(&self) -> Option<(u16, String)> {
        let info: Value =
            serde_json::from_slice(&fs::read(self.file("control.json")).ok()?).ok()?;
        Some((
            u16::try_from(info["port"].as_u64()?).ok()?,
            info["token"].as_str()?.to_owned(),
        ))
    }

    fn request(&self, method: &str, path: &str) -> Option<(u16, Value)> {
        let (port, token) = self.control()?;
        let response = raw_request(
            port,
            &format!("{method} {path} HTTP/1.1\r\nAuthorization: Bearer {token}\r\n\r\n"),
        )?;
        let (head, body) = response.split_once("\r\n\r\n")?;
        let status = head.split_whitespace().nth(1)?.parse().ok()?;
        Some((status, serde_json::from_str(body).ok()?))
    }

    fn status(&self) -> Option<Value> {
        self.request("GET", "/status")
            .filter(|(status, _)| *status == 200)
            .map(|(_, body)| body)
    }

    fn restart(&self) -> u64 {
        let (status, body) = self.request("POST", "/restart").unwrap();
        assert_eq!(status, 202, "{body}");
        body["launch"].as_u64().unwrap()
    }

    fn wait_state(&self, state: &str, accept: impl Fn(&Value) -> bool) -> Value {
        wait_for(state, Duration::from_secs(30), || {
            self.status()
                .filter(|status| status["state"] == state && accept(status))
        })
    }

    fn events(&self, event: &str) -> Vec<Value> {
        fs::read_to_string(self.file("boots.log"))
            .unwrap_or_default()
            .lines()
            .map(|line| serde_json::from_str::<Value>(line).unwrap())
            .filter(|line| line["event"] == event)
            .collect()
    }
}

impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

struct Supervised {
    child: Child,
}

impl Supervised {
    fn start(mut command: Command, stderr: &Path) -> Self {
        let log = fs::File::options()
            .create(true)
            .append(true)
            .open(stderr)
            .unwrap();
        let child = command
            .process_group(0)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(log)
            .spawn()
            .unwrap();
        Self { child }
    }

    fn signal(&self, signal: libc::c_int) {
        send(self.child.id(), signal);
    }

    fn wait_exit(&mut self, within: Duration) -> ExitStatus {
        wait_for("the supervisor to exit", within, || {
            self.child.try_wait().unwrap()
        })
    }
}

impl Drop for Supervised {
    fn drop(&mut self) {
        // The supervisor leads its own process group, and its daemon is in it.
        send_group(self.child.id(), libc::SIGKILL);
        let _ = self.child.wait();
    }
}

fn send(pid: u32, signal: libc::c_int) {
    // SAFETY: kill(2) with a pid this test read from a process it started.
    unsafe {
        libc::kill(pid as libc::pid_t, signal);
    }
}

fn send_group(leader: u32, signal: libc::c_int) {
    // SAFETY: kill(2) on the process group this test's child leads.
    unsafe {
        libc::kill(-(leader as libc::pid_t), signal);
    }
}

fn alive(pid: u64) -> bool {
    // SAFETY: kill(2) with signal 0 only checks that the pid exists.
    unsafe { libc::kill(pid as libc::pid_t, 0) == 0 }
}

fn wait_for<T>(what: &str, within: Duration, mut probe: impl FnMut() -> Option<T>) -> T {
    let deadline = Instant::now() + within;
    loop {
        if let Some(value) = probe() {
            return value;
        }
        assert!(Instant::now() < deadline, "timed out waiting for {what}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn raw_request(port: u16, request: &str) -> Option<String> {
    let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(5))).ok()?;
    stream.write_all(request.as_bytes()).ok()?;
    let mut response = String::new();
    stream.read_to_string(&mut response).ok()?;
    Some(response)
}

fn ping(url: &str) -> String {
    let mut answer = String::new();
    TcpStream::connect(url.strip_prefix("tcp://").unwrap())
        .unwrap()
        .read_to_string(&mut answer)
        .unwrap();
    answer
}

fn pid_of(status: &Value) -> u64 {
    status["pid"].as_u64().unwrap()
}

#[test]
fn a_killed_daemon_is_relaunched_and_answers_again() {
    let sandbox = Sandbox::new("relaunch");
    let _supervisor = sandbox.spawn("ok", &[]);
    let first = sandbox.wait_state("up", |_| true);
    assert_eq!(ping(first["url"].as_str().unwrap()), "pong\n");
    assert_eq!(
        (first["launch"].as_u64(), first["restarts"].as_u64()),
        (Some(1), Some(0))
    );

    send(pid_of(&first) as u32, libc::SIGKILL);
    let second = sandbox.wait_state("up", |status| status["pid"] != first["pid"]);
    assert_eq!(
        (second["launch"].as_u64(), second["restarts"].as_u64()),
        (Some(2), Some(1))
    );
    assert_eq!(ping(second["url"].as_str().unwrap()), "pong\n");
    assert_eq!(second["lastExit"], "killed by signal 9 (SIGKILL)");
    let failed = sandbox.events("failed");
    assert_eq!(failed.len(), 1, "{failed:?}");
    let reason = failed[0]["reason"].as_str().unwrap();
    assert!(
        reason.starts_with("killed by signal 9 (SIGKILL) after ") && reason.ends_with(" ms up"),
        "{reason}"
    );
    let log = fs::read_to_string(sandbox.file("daemon.log")).unwrap();
    assert!(log.contains("fake-daemon argv: --behavior ok"), "{log}");
    assert!(
        log.contains(&format!("fake-daemon {} started", pid_of(&first))),
        "{log}"
    );
    assert!(log.contains("pico-daemon ready tcp://127.0.0.1:"), "{log}");
}

#[test]
fn failures_back_off_from_the_base_doubling_to_the_cap_and_three_in_the_window_are_a_crash_loop() {
    let sandbox = Sandbox::new("backoff");
    let _supervisor = sandbox.spawn("crash-after-ready:0", &[]);
    wait_for("five failures", Duration::from_secs(30), || {
        (sandbox.events("failed").len() >= 5).then_some(())
    });
    let failed = sandbox.events("failed");
    let delays: Vec<_> = failed[..5]
        .iter()
        .map(|f| f["relaunchInMs"].as_u64())
        .collect();
    assert_eq!(
        delays,
        [Some(100), Some(200), Some(400), Some(800), Some(800)]
    );
    let loops: Vec<_> = failed[..5]
        .iter()
        .map(|f| f["crashLoop"].as_bool())
        .collect();
    assert_eq!(
        loops,
        [Some(false), Some(false), Some(true), Some(true), Some(true)]
    );
    let status = sandbox.status().unwrap();
    assert_eq!(status["crashLoop"], true);
    assert!(status["crashesInWindow"].as_u64().unwrap() >= 5, "{status}");
    let last = &status["lastFailure"];
    assert!(
        last["stderr"]
            .as_str()
            .unwrap()
            .contains("fake-daemon crashed"),
        "{status}"
    );
}

#[test]
fn a_requested_restart_replies_before_it_stops_the_daemon_and_never_counts_as_a_crash() {
    let sandbox = Sandbox::new("restart");
    let _supervisor = sandbox.spawn("ignore-term", &["--stop-grace-ms", "1000"]);
    let first = sandbox.wait_state("up", |_| true);

    let asked = Instant::now();
    assert_eq!(sandbox.restart(), 2);
    assert!(
        asked.elapsed() < Duration::from_millis(500),
        "{:?}",
        asked.elapsed()
    );
    assert!(alive(pid_of(&first)), "the reply came before the stop");
    let stopping = sandbox.status().unwrap();
    assert_eq!(
        (stopping["state"].as_str(), stopping["pid"].as_u64()),
        (Some("stopping"), Some(pid_of(&first)))
    );
    assert_eq!(
        sandbox.restart(),
        2,
        "a second restart joins the pending launch"
    );

    let second = sandbox.wait_state("up", |status| status["launch"] == 2);
    assert!(!alive(pid_of(&first)), "SIGKILL after the stop grace");
    assert_eq!(
        second["lastExit"],
        "stopped for a restart: killed by signal 9 (SIGKILL)"
    );
    for launch in 3..=5 {
        assert_eq!(sandbox.restart(), launch);
        sandbox.wait_state("up", |status| status["launch"] == launch);
    }
    let status = sandbox.status().unwrap();
    assert_eq!(
        (
            status["restarts"].as_u64(),
            status["crashesInWindow"].as_u64()
        ),
        (Some(4), Some(0))
    );
    assert_eq!(status["lastFailure"], Value::Null);
    assert!(sandbox.events("failed").is_empty());
    assert_eq!(sandbox.events("restart").len(), 4);
}

#[test]
fn a_restart_the_daemon_requests_for_itself_reaches_it_before_its_sigterm() {
    let sandbox = Sandbox::new("self-restart");
    let counter = sandbox.root.join("restarts");
    let _supervisor = sandbox.spawn(&format!("restart-self:{}", counter.display()), &[]);
    sandbox.wait_state("up", |status| status["launch"] == 6);
    let log = fs::read_to_string(sandbox.file("daemon.log")).unwrap();
    assert_eq!(
        (
            log.matches("fake-daemon got HTTP/1.1 202 Accepted\n")
                .count(),
            log.matches("fake-daemon sigterm after the restart reply\n")
                .count(),
            log.matches("fake-daemon sigterm before the restart reply\n")
                .count(),
        ),
        (5, 5, 0),
        "{log}"
    );
}

#[test]
fn restart_clients_that_hold_their_connections_hold_up_neither_status_nor_shutdown() {
    let sandbox = Sandbox::new("held-restarts");
    let mut supervisor = sandbox.spawn("ok", &["--stop-grace-ms", "1000"]);
    let up = sandbox.wait_state("up", |_| true);
    let (port, token) = sandbox.control().unwrap();
    let restart = format!("POST /restart HTTP/1.1\r\nAuthorization: Bearer {token}\r\n\r\n");

    let asked = Instant::now();
    let held: Vec<TcpStream> = (0..6)
        .map(|_| {
            let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
            stream.write_all(restart.as_bytes()).unwrap();
            stream
        })
        .collect();
    for mut stream in &held {
        stream
            .set_read_timeout(Some(Duration::from_secs(10)))
            .unwrap();
        let mut answer = String::new();
        stream.read_to_string(&mut answer).unwrap();
        assert!(answer.starts_with("HTTP/1.1 202"), "{answer}");
        assert!(answer.ends_with(r#"{"launch":2}"#), "{answer}");
    }
    let replied = asked.elapsed();
    assert!(replied < Duration::from_millis(500), "{replied:?}");

    let asked = Instant::now();
    let stopping = sandbox.status().unwrap();
    assert!(
        asked.elapsed() < Duration::from_millis(500),
        "{:?}",
        asked.elapsed()
    );
    assert_eq!(
        (stopping["state"].as_str(), stopping["pid"].as_u64()),
        (Some("stopping"), Some(pid_of(&up)))
    );

    let asked = Instant::now();
    supervisor.signal(libc::SIGTERM);
    assert_eq!(supervisor.wait_exit(Duration::from_secs(5)).code(), Some(0));
    assert!(
        asked.elapsed() < Duration::from_millis(1000),
        "{:?}",
        asked.elapsed()
    );
    assert!(!alive(pid_of(&up)));
    drop(held);
}

#[test]
fn a_long_unterminated_stderr_line_keeps_daemon_log_within_its_limit_and_status_answers() {
    let sandbox = Sandbox::new("flood");
    let flood = 13 * 1024 * 1024;
    let _supervisor = sandbox.spawn(
        &format!("flood:{flood}"),
        &["--backoff-ms", "60000", "--backoff-max-ms", "60000"],
    );
    let backoff = sandbox.wait_state("backoff", |_| true);
    let size = |name: &str| fs::metadata(sandbox.file(name)).unwrap().len();
    let (log, older) = (size("daemon.log"), size("daemon.log.1"));
    let limit = 10 * 1024 * 1024;
    assert!(log <= limit && older <= limit, "{log} {older}");
    assert!(log + older > flood, "{log} {older}");
    let stderr = backoff["lastFailure"]["stderr"].as_str().unwrap();
    assert_eq!(stderr, format!("{}\n", "x".repeat(4096)));
}

#[test]
fn output_that_outlives_its_launch_shares_daemon_log_with_the_next_launch_within_its_limit() {
    let sandbox = Sandbox::new("leave-writer");
    let counter = sandbox.root.join("writers");
    let _supervisor = sandbox.spawn(&format!("leave-writer:{}", counter.display()), &[]);
    sandbox.wait_state("up", |status| status["launch"] == 3);
    let size = |name: &str| fs::metadata(sandbox.file(name)).map_or(0, |file| file.len());
    let written = 2 * 7 * 1024 * 1024;
    wait_for(
        "both writers' output in daemon.log and daemon.log.1",
        Duration::from_secs(20),
        || (size("daemon.log") + size("daemon.log.1") >= written).then_some(()),
    );
    let limit = 10 * 1024 * 1024;
    let (log, older) = (size("daemon.log"), size("daemon.log.1"));
    assert!(log <= limit && older <= limit, "{log} {older}");
}

#[test]
fn exit_78_is_not_retried_status_shows_its_stderr_and_a_restart_launches_at_once() {
    let sandbox = Sandbox::new("config");
    let config = sandbox.root.join("pico.toml");
    fs::write(&config, "bad").unwrap();
    let behavior = format!("config:{}", config.display());
    let _supervisor = sandbox.spawn(
        &behavior,
        &["--backoff-ms", "60000", "--backoff-max-ms", "60000"],
    );
    let stopped = sandbox.wait_state("stopped", |_| true);
    assert_eq!(
        (stopped["launch"].as_u64(), stopped["pid"].as_u64()),
        (Some(1), None)
    );
    assert_eq!(stopped["lastExit"], "exited with code 78");
    let failure = &stopped["lastFailure"];
    assert_eq!(failure["launch"], 1);
    assert_eq!(
        failure["reason"],
        "exited with code 78 (EX_CONFIG); not relaunched until a restart"
    );
    let line = format!(
        "pico-daemon: {} at line 1, column 1: Invalid value 'bad'\n",
        config.display()
    );
    assert!(
        failure["stderr"].as_str().unwrap().ends_with(&line),
        "{failure}"
    );
    std::thread::sleep(Duration::from_millis(500));
    assert_eq!(sandbox.status().unwrap()["launch"], 1, "not retried");
    assert!(sandbox.events("failed").is_empty());

    fs::write(&config, "good").unwrap();
    let asked = Instant::now();
    assert_eq!(sandbox.restart(), 2);
    let up = sandbox.wait_state("up", |status| status["launch"] == 2);
    assert!(
        asked.elapsed() < Duration::from_secs(5),
        "launched at once, not after the backoff"
    );
    assert_eq!(up["crashesInWindow"], 0);
}

#[test]
fn a_daemon_that_never_prints_its_ready_line_is_killed_after_the_ready_timeout() {
    let sandbox = Sandbox::new("never-ready");
    let _supervisor = sandbox.spawn(
        "never-ready",
        &[
            "--ready-timeout-ms",
            "500",
            "--backoff-ms",
            "60000",
            "--backoff-max-ms",
            "60000",
        ],
    );
    let starting = sandbox.wait_state("starting", |_| true);
    assert_eq!(starting["bootStep"], Value::Null);
    let backoff = sandbox.wait_state("backoff", |_| true);
    assert_eq!(
        backoff["lastFailure"]["reason"],
        "start timed out after 500 ms without a ready line; killed it"
    );
    assert!(
        backoff["nextLaunchInMs"].as_u64().unwrap() > 50_000,
        "{backoff}"
    );
    wait_for("the daemon to be gone", Duration::from_secs(5), || {
        (!alive(pid_of(&starting))).then_some(())
    });
}

#[test]
fn each_boot_step_gives_the_daemon_the_ready_timeout_again_so_a_boot_longer_than_it_comes_up() {
    let sandbox = Sandbox::new("boot-steps");
    let _supervisor = sandbox.spawn("steps:5:400", &["--ready-timeout-ms", "1000"]);
    let starting = sandbox.wait_state("starting", |status| !status["bootStep"].is_null());
    assert!(
        starting["bootStep"].as_str().unwrap().starts_with("step "),
        "{starting}"
    );
    let up = sandbox.wait_state("up", |_| true);
    assert_eq!(
        (up["launch"].as_u64(), up["bootStep"].clone()),
        (Some(1), Value::Null)
    );
    assert!(sandbox.events("failed").is_empty());
    let ready = sandbox.events("ready");
    assert!(ready[0]["startupMs"].as_u64().unwrap() >= 2000, "{ready:?}");
}

#[test]
fn a_daemon_that_reports_no_step_for_the_ready_timeout_is_killed_and_the_reason_names_its_last_step()
 {
    let sandbox = Sandbox::new("stalled-step");
    let _supervisor = sandbox.spawn(
        "stall:3:300",
        &[
            "--ready-timeout-ms",
            "1000",
            "--backoff-ms",
            "60000",
            "--backoff-max-ms",
            "60000",
        ],
    );
    let starting = sandbox.wait_state("starting", |status| status["bootStep"] == "step 3");
    let seen = Instant::now();
    let backoff = sandbox.wait_state("backoff", |_| true);
    assert!(
        seen.elapsed() < Duration::from_millis(3000),
        "{:?}",
        seen.elapsed()
    );
    assert_eq!(
        backoff["lastFailure"]["reason"],
        "start timed out after 1000 ms at boot step \"step 3\"; killed it"
    );
    assert_eq!(backoff["bootStep"], Value::Null);
    wait_for("the daemon to be gone", Duration::from_secs(5), || {
        (!alive(pid_of(&starting))).then_some(())
    });
}

#[test]
fn a_step_line_after_unterminated_output_extends_the_deadline_and_the_reason_keeps_its_trailing_space()
 {
    let sandbox = Sandbox::new("unterminated-step");
    let _supervisor = sandbox.spawn(
        "unterminated-stall:400",
        &[
            "--ready-timeout-ms",
            "1000",
            "--backoff-ms",
            "60000",
            "--backoff-max-ms",
            "60000",
        ],
    );
    let starting = sandbox.wait_state("starting", |status| status["bootStep"] == "step 2 ");
    let backoff = sandbox.wait_state("backoff", |_| true);
    assert_eq!(
        backoff["lastFailure"]["reason"],
        "start timed out after 1000 ms at boot step \"step 2 \"; killed it"
    );
    let log = fs::read_to_string(sandbox.file("daemon.log")).unwrap();
    assert!(
        log.contains("ordinary log without newlinepico-daemon booting step 2 \n"),
        "{log}"
    );
    wait_for("the daemon to be gone", Duration::from_secs(5), || {
        (!alive(pid_of(&starting))).then_some(())
    });
}

#[test]
fn boot_steps_from_an_earlier_launch_never_extend_the_current_one() {
    let sandbox = Sandbox::new("linger-steps");
    let counter = sandbox.root.join("launches");
    let _supervisor = sandbox.spawn(
        &format!("linger-steps:{}", counter.display()),
        &["--ready-timeout-ms", "1000"],
    );
    let failed = wait_for("launch 2 to time out", Duration::from_secs(10), || {
        let failed = sandbox.events("failed");
        (failed.len() >= 2).then_some(failed)
    });
    assert_eq!(
        (failed[1]["launch"].as_u64(), failed[1]["reason"].as_str()),
        (
            Some(2),
            Some("start timed out after 1000 ms without a ready line; killed it")
        )
    );
    let log = fs::read_to_string(sandbox.file("daemon.log")).unwrap();
    assert!(
        log.contains("pico-daemon booting chatter from an earlier launch\n"),
        "{log}"
    );
}

#[test]
fn without_timing_flags_status_reports_a_90_second_ready_timeout_and_a_10_second_stop_grace() {
    let sandbox = Sandbox::new("default-timing");
    let mut command = Command::new(SUPERVISOR);
    command
        .arg("run")
        .arg("--home")
        .arg(&sandbox.home)
        .arg("--")
        .arg(fake_daemon())
        .args(["--behavior", "ok"]);
    let _supervisor = Supervised::start(command, &sandbox.root.join("supervisor.stderr"));
    let up = sandbox.wait_state("up", |_| true);
    assert_eq!(
        (up["readyTimeoutMs"].as_u64(), up["stopGraceMs"].as_u64()),
        (Some(90_000), Some(10_000))
    );
}

#[test]
fn sigterm_or_sigint_stops_the_daemon_within_the_stop_grace_and_the_supervisor_exits_0() {
    for (behavior, signal) in [
        ("ok", libc::SIGTERM),
        ("ignore-term", libc::SIGINT),
        ("ignore-term", libc::SIGTERM),
    ] {
        let sandbox = Sandbox::new("shutdown");
        let mut supervisor = sandbox.spawn(behavior, &["--stop-grace-ms", "1000"]);
        let up = sandbox.wait_state("up", |_| true);
        let asked = Instant::now();
        supervisor.signal(signal);
        let status = supervisor.wait_exit(Duration::from_secs(5));
        assert_eq!(status.code(), Some(0), "{behavior} {signal}");
        assert!(
            asked.elapsed() < Duration::from_millis(2000),
            "{:?}",
            asked.elapsed()
        );
        assert!(
            !alive(pid_of(&up)),
            "{behavior}: the daemon outlived its supervisor"
        );
        assert!(!sandbox.file("control.json").exists());
        let stop = sandbox.events("supervisor-stop");
        let killed = stop[0]["daemon"]
            .as_str()
            .unwrap()
            .starts_with("killed after the stop grace");
        assert_eq!(killed, behavior == "ignore-term", "{stop:?}");
    }
}

#[test]
fn a_shutdown_during_a_restart_keeps_the_restart_s_kill_deadline_and_answers_503_while_it_stops() {
    let sandbox = Sandbox::new("shutdown-restarting");
    let mut supervisor = sandbox.spawn("ignore-term", &["--stop-grace-ms", "2000"]);
    let up = sandbox.wait_state("up", |_| true);
    let asked = Instant::now();
    assert_eq!(sandbox.restart(), 2);
    std::thread::sleep(Duration::from_millis(1000));

    supervisor.signal(libc::SIGTERM);
    let signalled = Instant::now();
    let (_, body) = wait_for(
        "a 503 from the stopping supervisor",
        Duration::from_millis(500),
        || {
            sandbox
                .request("GET", "/status")
                .filter(|(status, _)| *status == 503)
        },
    );
    assert!(
        signalled.elapsed() < Duration::from_millis(500),
        "{:?}",
        signalled.elapsed()
    );
    assert_eq!(
        (body["error"].as_str(), body["reason"].as_str()),
        (Some("the supervisor is stopping"), Some("stopping"))
    );
    assert_eq!(supervisor.wait_exit(Duration::from_secs(5)).code(), Some(0));
    assert!(
        asked.elapsed() < Duration::from_millis(2600),
        "the stop grace started over at the shutdown: {:?}",
        asked.elapsed()
    );
    assert!(!alive(pid_of(&up)));
    let stop = sandbox.events("supervisor-stop");
    assert!(
        stop[0]["daemon"]
            .as_str()
            .unwrap()
            .starts_with("killed after the stop grace"),
        "{stop:?}"
    );
    assert_eq!(sandbox.events("launch").len(), 1);
}

#[test]
fn help_prints_the_usage_and_exits_0_before_or_after_run() {
    for args in [
        &["--help"][..],
        &["run", "--help"],
        &["run", "--home", "/nowhere", "-h"],
    ] {
        let output = Command::new(SUPERVISOR).args(args).output().unwrap();
        let stdout = String::from_utf8(output.stdout).unwrap();
        assert_eq!(output.status.code(), Some(0), "{args:?}: {stdout}");
        assert!(
            stdout.starts_with("usage: pico-supervisor run --home DIR"),
            "{args:?}: {stdout}"
        );
    }
}

#[test]
fn a_usage_error_quotes_the_token_it_refuses_and_exits_2() {
    for (args, error) in [
        (
            &["stage"][..],
            "unknown command 'stage'; the only command is run",
        ),
        (&["run", "--frob", "x"], "unknown flag '--frob'"),
        (&["run", "--home"], "'--home' needs a value"),
        (
            &["run", "--stop-grace-ms", "1s"],
            "'--stop-grace-ms' value '1s' is not a number of milliseconds",
        ),
    ] {
        let output = Command::new(SUPERVISOR).args(args).output().unwrap();
        let stderr = String::from_utf8(output.stderr).unwrap();
        assert_eq!(output.status.code(), Some(2), "{args:?}: {stderr}");
        assert!(
            stderr.starts_with(&format!("pico-supervisor: {error}\n\nusage: ")),
            "{args:?}: {stderr}"
        );
    }
}

#[test]
fn a_second_supervisor_on_one_home_is_refused_and_leaves_the_first_alone() {
    let sandbox = Sandbox::new("single");
    let _first = sandbox.spawn("ok", &[]);
    let before = sandbox.wait_state("up", |_| true);
    let control = fs::read(sandbox.file("control.json")).unwrap();

    let stderr = sandbox.root.join("second.stderr");
    let mut second = Supervised::start(sandbox.command("ok", &[]), &stderr);
    assert_eq!(second.wait_exit(Duration::from_secs(10)).code(), Some(1));
    let stderr = fs::read_to_string(stderr).unwrap();
    let expected = format!(
        "did not start: another supervisor runs on {}; its control.json names pid {}",
        sandbox.home.display(),
        before["supervisorPid"]
    );
    assert!(stderr.contains(&expected), "{stderr}");
    let after = sandbox.status().unwrap();
    assert_eq!(
        (&after["pid"], &after["launch"]),
        (&before["pid"], &before["launch"])
    );
    assert_eq!(fs::read(sandbox.file("control.json")).unwrap(), control);
}

#[test]
fn a_file_it_cannot_create_lock_open_or_write_stops_it_at_start_naming_the_file_and_leaves_no_control_json()
 {
    for (blocked, failure) in [
        ("", "cannot create"),
        ("supervisor.lock", "cannot lock"),
        ("daemon.log", "cannot open"),
        ("control.json", "cannot write"),
    ] {
        let sandbox = Sandbox::new("unopenable");
        let path = if blocked.is_empty() {
            fs::create_dir_all(sandbox.home.join("state")).unwrap();
            let dir = sandbox.home.join("state/supervisor");
            fs::write(&dir, "").unwrap();
            dir
        } else {
            let file = sandbox.file(blocked);
            fs::create_dir_all(&file).unwrap();
            file
        };
        let stderr = sandbox.root.join("supervisor.stderr");
        let mut supervisor = Supervised::start(sandbox.command("ok", &[]), &stderr);
        assert_eq!(
            supervisor.wait_exit(Duration::from_secs(10)).code(),
            Some(1),
            "{blocked}"
        );
        let stderr = fs::read_to_string(stderr).unwrap();
        let expected = format!(
            "pico-supervisor: did not start: {failure} {}: ",
            path.display()
        );
        assert!(stderr.starts_with(&expected), "{stderr}");
        assert!(!sandbox.file("control.json").is_file(), "{blocked}");
        assert!(sandbox.events("launch").is_empty(), "{blocked}");
    }
}

#[test]
fn the_control_socket_refuses_a_missing_or_wrong_token_and_browser_requests() {
    let sandbox = Sandbox::new("control");
    let _supervisor = sandbox.spawn("ok", &[]);
    let before = sandbox.wait_state("up", |_| true);
    let (port, token) = sandbox.control().unwrap();
    let answer = |request: &str| raw_request(port, request).unwrap();

    let anonymous = answer("POST /restart HTTP/1.1\r\nContent-Length: 0\r\n\r\n");
    assert!(anonymous.starts_with("HTTP/1.1 401"), "{anonymous}");
    let wrong = answer("POST /restart HTTP/1.1\r\nAuthorization: Bearer 00\r\n\r\n");
    assert!(wrong.starts_with("HTTP/1.1 401"), "{wrong}");
    let last = if token.ends_with('0') { '1' } else { '0' };
    let off_by_one = format!("{}{last}", &token[..token.len() - 1]);
    let near = answer(&format!(
        "GET /status HTTP/1.1\r\nAuthorization: Bearer {off_by_one}\r\n\r\n"
    ));
    assert!(near.starts_with("HTTP/1.1 401"), "{near}");
    let browser = answer(&format!(
        "POST /restart HTTP/1.1\r\nOrigin: http://evil.example\r\nAuthorization: Bearer {token}\r\n\r\n"
    ));
    assert!(browser.starts_with("HTTP/1.1 403"), "{browser}");
    let unknown = answer(&format!(
        "POST /stop HTTP/1.1\r\nAuthorization: Bearer {token}\r\n\r\n"
    ));
    assert!(unknown.starts_with("HTTP/1.1 404"), "{unknown}");
    let allowed = answer(&format!(
        "GET /status HTTP/1.1\r\nAuthorization: Bearer {token}\r\n\r\n"
    ));
    assert!(allowed.starts_with("HTTP/1.1 200"), "{allowed}");
    assert!(
        !allowed.contains(&token),
        "the status never holds the token"
    );
    let after = sandbox.status().unwrap();
    assert_eq!(
        (&after["pid"], &after["launch"]),
        (&before["pid"], &before["launch"])
    );

    let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode(&sandbox.file("control.json")), 0o600);
    assert_eq!(mode(&sandbox.home.join("state/supervisor")), 0o700);
    if let Some(ip) = non_loopback_address() {
        let refused =
            TcpStream::connect_timeout(&SocketAddr::new(ip, port), Duration::from_secs(2));
        assert!(refused.is_err(), "the control port answered on {ip}");
    }
}

#[test]
fn the_control_socket_serves_eight_connections_at_once_and_drops_a_request_not_complete_within_two_seconds()
 {
    let sandbox = Sandbox::new("control-limits");
    let _supervisor = sandbox.spawn("ok", &[]);
    let (port, token) = wait_for("control.json", Duration::from_secs(10), || {
        sandbox.control()
    });
    let opened = Instant::now();
    let mut slow: Vec<TcpStream> = (0..8)
        .map(|_| {
            let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
            stream.write_all(b"GET /status HTTP/1.1\r\n").unwrap();
            stream
        })
        .collect();
    let status = format!("GET /status HTTP/1.1\r\nAuthorization: Bearer {token}\r\n\r\n");
    let over = raw_request(port, &status).unwrap_or_default();
    assert!(!over.starts_with("HTTP/1.1"), "{over}");
    assert!(opened.elapsed() < Duration::from_millis(1500));

    let senders: Vec<TcpStream> = slow.iter().map(|s| s.try_clone().unwrap()).collect();
    std::thread::spawn(move || {
        while opened.elapsed() < Duration::from_secs(5) {
            for mut stream in &senders {
                let _ = stream.write_all(b"x");
            }
            std::thread::sleep(Duration::from_millis(200));
        }
    });
    for stream in &mut slow {
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut answer = String::new();
        let _ = stream.read_to_string(&mut answer);
        assert!(answer.starts_with("HTTP/1.1 400"), "{answer}");
        assert!(
            answer.contains("the request did not arrive within 2000 ms"),
            "{answer}"
        );
    }
    let elapsed = opened.elapsed();
    assert!(
        elapsed >= Duration::from_millis(1900) && elapsed < Duration::from_millis(3500),
        "{elapsed:?}"
    );
    drop(slow);
    sandbox.wait_state("up", |_| true);
}

fn non_loopback_address() -> Option<IpAddr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).ok()?;
    let ip = socket.local_addr().ok()?.ip();
    (!ip.is_loopback() && !ip.is_unspecified()).then_some(ip)
}

#[test]
fn a_stale_control_file_whose_port_another_program_took_does_not_block_a_new_supervisor() {
    let sandbox = Sandbox::new("stale-control");
    let crashed = sandbox.spawn("ok", &[]);
    let first = sandbox.wait_state("up", |_| true);
    drop(crashed);
    wait_for(
        "the first daemon to be gone",
        Duration::from_secs(5),
        || (!alive(pid_of(&first))).then_some(()),
    );

    let squatter = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
    let port = squatter.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for mut stream in squatter.incoming().flatten() {
            let _ = stream.write_all(b"not http\r\n");
        }
    });
    let control = sandbox.file("control.json");
    let mut info: Value = serde_json::from_slice(&fs::read(&control).unwrap()).unwrap();
    info["port"] = port.into();
    fs::write(&control, info.to_string()).unwrap();
    assert_eq!(sandbox.status(), None);

    let _second = sandbox.spawn("ok", &[]);
    let up = sandbox.wait_state("up", |_| true);
    assert_ne!(up["supervisorPid"], first["supervisorPid"]);
    let (new_port, new_token) = sandbox.control().unwrap();
    assert_ne!(new_port, port);
    assert_ne!(new_token, info["token"].as_str().unwrap());
}
