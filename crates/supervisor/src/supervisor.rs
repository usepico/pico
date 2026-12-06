use std::{
    ffi::OsString,
    process::ExitCode,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use serde_json::{Value, json};

use crate::{
    bootlog::BootLog,
    control::{self, Command, Handoff, Reply, Responder},
    daemon::{self, CONFIG_EXIT_CODE, Daemon, Notice},
    daemon_log::{self, DaemonLog},
    files::PathContext,
    home::Home,
    inbox::{Inbox, Outbox},
    lock,
    policy::{CRASH_LIMIT, Failures, Timing},
    shutdown,
};

const TICK: Duration = Duration::from_millis(50);

pub struct Options {
    pub home: Home,
    pub timing: Timing,
    pub daemon_argv: Vec<OsString>,
}

enum Event {
    Notice {
        launch: u64,
        notice: Notice,
        at: Instant,
    },
    Control {
        command: Command,
        responder: Responder,
    },
}

struct BootStep {
    text: String,
    at: Instant,
}

enum Phase {
    Starting {
        daemon: Daemon,
        started: Instant,
        step: Option<BootStep>,
    },
    Up {
        daemon: Daemon,
        ready_at: Instant,
        url: String,
    },
    Stopping {
        daemon: Daemon,
        stop: Stop,
    },
    Backoff {
        until: Instant,
    },
    Stopped,
}

enum Stop {
    AwaitingHandoff { until: Instant, reply: Handoff },
    Terminated { kill_at: Instant },
    Killed,
}

impl Stop {
    fn advance(&mut self, daemon: &mut Daemon, now: Instant, grace: Duration) {
        match self {
            Stop::AwaitingHandoff { until, reply } => {
                if reply.done() || now >= *until {
                    daemon.terminate();
                    *self = Stop::Terminated {
                        kill_at: now + grace,
                    };
                }
            }
            Stop::Terminated { kill_at } if now >= *kill_at => {
                daemon.kill();
                *self = Stop::Killed;
            }
            Stop::Terminated { .. } | Stop::Killed => {}
        }
    }
}

struct Failure {
    launch: u64,
    reason: String,
    stderr: String,
}

struct Supervisor {
    options: Options,
    boots: BootLog,
    log: Arc<Mutex<DaemonLog>>,
    events: Outbox<Event>,
    phase: Phase,
    failures: Failures,
    launch: u64,
    restarts: u64,
    last_exit: Option<String>,
    last_failure: Option<Failure>,
}

pub fn run(options: Options) -> ExitCode {
    match supervise(options) {
        Ok(code) => code,
        Err(error) => {
            eprintln!("pico-supervisor: did not start: {error}");
            ExitCode::FAILURE
        }
    }
}

fn supervise(options: Options) -> std::io::Result<ExitCode> {
    let home = &options.home;
    home.create_supervisor_dir()
        .context("create", &home.supervisor_dir())?;
    let Some(_lock) = lock::acquire(&home.lock_file()).context("lock", &home.lock_file())? else {
        let holder = std::fs::read(home.control_file())
            .ok()
            .and_then(|text| serde_json::from_slice::<Value>(&text).ok())
            .and_then(|info| info["pid"].as_u64())
            .map(|pid| format!("; its control.json names pid {pid}"))
            .unwrap_or_default();
        eprintln!(
            "pico-supervisor: did not start: another supervisor runs on {}{holder}",
            home.root().display()
        );
        return Ok(ExitCode::FAILURE);
    };
    let log = DaemonLog::open(&home.daemon_log(), daemon_log::ROTATE_BYTES)
        .context("open", &home.daemon_log())?;
    shutdown::install()?;
    let inbox = Inbox::new();
    let deliver_to = inbox.outbox();
    let deliver: control::Deliver = Arc::new(move |command, responder| {
        deliver_to.send(|_| Event::Control { command, responder });
    });
    let control = control::serve(home, deliver)?;
    let mut supervisor = Supervisor {
        boots: BootLog::new(home.boots_log()),
        log: Arc::new(Mutex::new(log)),
        options,
        events: inbox.outbox(),
        phase: Phase::Stopped,
        failures: Failures::default(),
        launch: 0,
        restarts: 0,
        last_exit: None,
        last_failure: None,
    };
    supervisor.boots.record(
        "supervisor-start",
        json!({
            "pid": std::process::id(),
            "control": control.port,
            "daemonArgv": supervisor.daemon_argv(),
        }),
    );
    supervisor.launch_now();
    while !shutdown::requested() {
        let (now, events) = inbox.next(TICK);
        supervisor.round(events, now);
    }
    drop(inbox);
    let stopped = supervisor.stop_for_shutdown();
    control.remove_file();
    supervisor
        .boots
        .record("supervisor-stop", json!({ "daemon": stopped }));
    Ok(ExitCode::SUCCESS)
}

impl Supervisor {
    fn round(&mut self, events: Vec<Event>, read_by: Instant) {
        for event in events {
            self.dispatch(event);
        }
        if !shutdown::requested() {
            self.tick(read_by);
        }
    }

    fn dispatch(&mut self, event: Event) {
        match event {
            Event::Notice {
                launch,
                notice: Notice::Ready(url),
                at,
            } => self.on_ready(launch, url, at),
            Event::Notice {
                launch,
                notice: Notice::Booting(text),
                at,
            } => self.on_boot_step(launch, text, at),
            Event::Control {
                command: Command::Status,
                responder,
            } => responder.send(Reply::ok(self.status())),
            Event::Control {
                command: Command::Restart,
                responder,
            } => self.restart(responder),
        }
    }

    fn tick(&mut self, read_by: Instant) {
        let now = Instant::now();
        let timing = self.options.timing.clone();
        match &mut self.phase {
            Phase::Backoff { until } if now >= *until => self.launch_now(),
            Phase::Backoff { .. } | Phase::Stopped => {}
            Phase::Starting {
                daemon,
                started,
                step,
            } => {
                if let Some(status) = daemon.exited() {
                    let stderr = daemon.stderr_tail();
                    self.exited(status, None, stderr);
                } else if read_by >= ready_deadline(*started, step.as_ref(), timing.ready_timeout) {
                    self.last_exit = Some(exit_reason(daemon.kill_and_reap()));
                    let stderr = daemon.stderr_tail();
                    let waited = timing.ready_timeout.as_millis();
                    let reason = match step {
                        Some(step) => format!(
                            "start timed out after {waited} ms at boot step \"{}\"; killed it",
                            step.text
                        ),
                        None => format!(
                            "start timed out after {waited} ms without a ready line; killed it"
                        ),
                    };
                    self.failed(None, reason, stderr);
                }
            }
            Phase::Up {
                daemon, ready_at, ..
            } => {
                let up_for = now.duration_since(*ready_at);
                if let Some(status) = daemon.exited() {
                    let stderr = daemon.stderr_tail();
                    self.exited(status, Some(up_for), stderr);
                }
            }
            Phase::Stopping { daemon, stop } => {
                if let Some(status) = daemon.exited() {
                    self.last_exit =
                        Some(format!("stopped for a restart: {}", exit_reason(status)));
                    self.launch_now();
                } else {
                    stop.advance(daemon, now, timing.stop_grace);
                }
            }
        }
    }

    fn exited(
        &mut self,
        status: std::io::Result<std::process::ExitStatus>,
        up_for: Option<Duration>,
        stderr: String,
    ) {
        let config_error = status
            .as_ref()
            .is_ok_and(|status| status.code() == Some(CONFIG_EXIT_CODE));
        let exit = exit_reason(status);
        self.last_exit = Some(exit.clone());
        if config_error {
            let reason = format!("{exit} (EX_CONFIG); not relaunched until a restart");
            self.boots.record(
                "stopped",
                json!({ "launch": self.launch, "reason": reason }),
            );
            self.last_failure = Some(Failure {
                launch: self.launch,
                reason,
                stderr,
            });
            self.phase = Phase::Stopped;
            return;
        }
        let reason = match up_for {
            None => format!("{exit} before it was ready"),
            Some(up) => format!("{exit} after {} ms up", up.as_millis()),
        };
        self.failed(up_for, reason, stderr);
    }

    fn failed(&mut self, up_for: Option<Duration>, reason: String, stderr: String) {
        let now = Instant::now();
        let timing = &self.options.timing;
        let delay = self.failures.record(now, up_for, timing);
        let crashes = self.failures.in_window(now, timing);
        self.boots.record(
            "failed",
            json!({
                "launch": self.launch,
                "reason": reason,
                "upMs": up_for.map(millis),
                "relaunchInMs": millis(delay),
                "crashesInWindow": crashes,
                "crashLoop": crashes >= CRASH_LIMIT,
            }),
        );
        self.last_failure = Some(Failure {
            launch: self.launch,
            reason,
            stderr,
        });
        self.phase = Phase::Backoff { until: now + delay };
    }

    fn launch_now(&mut self) {
        if self.launch > 0 {
            self.restarts += 1;
        }
        self.launch += 1;
        let launch = self.launch;
        let events = self.events.clone();
        let spawned = Daemon::spawn(
            &self.options.daemon_argv,
            self.options.home.root(),
            &self.log,
            move |notice| events.send(|at| Event::Notice { launch, notice, at }),
        );
        match spawned {
            Ok(daemon) => {
                self.boots
                    .record("launch", json!({ "launch": launch, "pid": daemon.pid() }));
                self.phase = Phase::Starting {
                    daemon,
                    started: Instant::now(),
                    step: None,
                };
            }
            Err(error) => {
                let program = self.options.daemon_argv[0].to_string_lossy().into_owned();
                self.failed(
                    None,
                    format!("could not start {program}: {error}"),
                    String::new(),
                );
            }
        }
    }

    fn on_boot_step(&mut self, launch: u64, text: String, at: Instant) {
        let ready_timeout = self.options.timing.ready_timeout;
        let Phase::Starting { started, step, .. } = &mut self.phase else {
            return;
        };
        if launch == self.launch && at < ready_deadline(*started, step.as_ref(), ready_timeout) {
            *step = Some(BootStep { text, at });
        }
    }

    fn on_ready(&mut self, launch: u64, url: String, at: Instant) {
        let ready_timeout = self.options.timing.ready_timeout;
        let Phase::Starting { started, step, .. } = &self.phase else {
            return;
        };
        if launch != self.launch || at >= ready_deadline(*started, step.as_ref(), ready_timeout) {
            return;
        }
        let Phase::Starting {
            daemon, started, ..
        } = std::mem::replace(&mut self.phase, Phase::Stopped)
        else {
            unreachable!()
        };
        self.boots.record(
            "ready",
            json!({
                "launch": launch,
                "pid": daemon.pid(),
                "url": url,
                "startupMs": millis(at.duration_since(started)),
            }),
        );
        self.phase = Phase::Up {
            daemon,
            ready_at: at,
            url,
        };
    }

    fn restart(&mut self, responder: Responder) {
        let next = self.launch + 1;
        let reply = Reply::accepted(json!({ "launch": next }));
        self.failures.reset();
        match std::mem::replace(&mut self.phase, Phase::Stopped) {
            Phase::Starting { daemon, .. } | Phase::Up { daemon, .. } => {
                self.boots.record(
                    "restart",
                    json!({ "launch": next, "stopping": daemon.pid() }),
                );
                self.phase = Phase::Stopping {
                    daemon,
                    stop: Stop::AwaitingHandoff {
                        until: Instant::now() + control::HANDOFF_WAIT,
                        reply: responder.send_watched(reply),
                    },
                };
            }
            stopping @ Phase::Stopping { .. } => {
                responder.send(reply);
                self.phase = stopping;
            }
            Phase::Backoff { .. } | Phase::Stopped => {
                responder.send(reply);
                self.boots.record("restart", json!({ "launch": next }));
                self.launch_now();
            }
        }
    }

    fn stop_for_shutdown(&mut self) -> String {
        let now = Instant::now();
        let grace = self.options.timing.stop_grace;
        match std::mem::replace(&mut self.phase, Phase::Stopped) {
            Phase::Stopping {
                daemon,
                stop: Stop::Terminated { kill_at },
            } => daemon.stop_by(kill_at),
            Phase::Stopping {
                daemon,
                stop: Stop::Killed,
            } => daemon.stop_by(now),
            Phase::Starting { daemon, .. }
            | Phase::Up { daemon, .. }
            | Phase::Stopping {
                daemon,
                stop: Stop::AwaitingHandoff { .. },
            } => {
                daemon.terminate();
                daemon.stop_by(now + grace)
            }
            Phase::Backoff { .. } | Phase::Stopped => "no daemon ran".into(),
        }
    }

    fn daemon_argv(&self) -> Vec<String> {
        self.options
            .daemon_argv
            .iter()
            .map(|arg| arg.to_string_lossy().into_owned())
            .collect()
    }

    fn status(&self) -> Value {
        let now = Instant::now();
        let timing = &self.options.timing;
        let boot_step = match &self.phase {
            Phase::Starting { step, .. } => step.as_ref().map(|step| step.text.clone()),
            _ => None,
        };
        let (state, pid, url, uptime, next_launch) = match &self.phase {
            Phase::Starting { daemon, .. } => ("starting", Some(daemon.pid()), None, None, None),
            Phase::Up {
                daemon,
                ready_at,
                url,
            } => (
                "up",
                Some(daemon.pid()),
                Some(url.clone()),
                Some(millis(now.duration_since(*ready_at))),
                None,
            ),
            Phase::Stopping { daemon, .. } => ("stopping", Some(daemon.pid()), None, None, None),
            Phase::Backoff { until } => (
                "backoff",
                None,
                None,
                None,
                Some(millis(until.saturating_duration_since(now))),
            ),
            Phase::Stopped => ("stopped", None, None, None, None),
        };
        let crashes = self.failures.in_window(now, timing);
        json!({
            "supervisorPid": std::process::id(),
            "home": self.options.home.root().display().to_string(),
            "daemonArgv": self.daemon_argv(),
            "state": state,
            "launch": self.launch,
            "pid": pid,
            "bootStep": boot_step,
            "url": url,
            "uptimeMs": uptime,
            "nextLaunchInMs": next_launch,
            "restarts": self.restarts,
            "lastExit": self.last_exit,
            "crashesInWindow": crashes,
            "crashLoop": crashes >= CRASH_LIMIT,
            "lastFailure": self.last_failure.as_ref().map(|failure| json!({
                "launch": failure.launch,
                "reason": failure.reason,
                "stderr": failure.stderr,
            })),
            "readyTimeoutMs": millis(timing.ready_timeout),
            "stopGraceMs": millis(timing.stop_grace),
        })
    }
}

fn ready_deadline(started: Instant, step: Option<&BootStep>, ready_timeout: Duration) -> Instant {
    step.map_or(started, |step| step.at.max(started)) + ready_timeout
}

fn millis(duration: Duration) -> u64 {
    u64::try_from(duration.as_millis()).unwrap_or(u64::MAX)
}

fn exit_reason(status: std::io::Result<std::process::ExitStatus>) -> String {
    match status {
        Ok(status) => daemon::describe(&status),
        Err(error) => format!("wait failed: {error}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const READY_TIMEOUT: Duration = Duration::from_secs(5);

    fn starting(name: &str) -> (Supervisor, Inbox<Event>, Instant) {
        starting_with(name, &["/bin/sleep", "30"])
    }

    fn starting_with(name: &str, argv: &[&str]) -> (Supervisor, Inbox<Event>, Instant) {
        let root = std::env::temp_dir().join(format!(
            "pico-supervisor-unit-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        let home = Home::new(root).unwrap();
        home.create_supervisor_dir().unwrap();
        let log = DaemonLog::open(&home.daemon_log(), daemon_log::ROTATE_BYTES).unwrap();
        let inbox = Inbox::new();
        let mut supervisor = Supervisor {
            boots: BootLog::new(home.boots_log()),
            log: Arc::new(Mutex::new(log)),
            options: Options {
                home,
                timing: Timing {
                    ready_timeout: READY_TIMEOUT,
                    ..Timing::default()
                },
                daemon_argv: argv.iter().map(|arg| (*arg).into()).collect(),
            },
            events: inbox.outbox(),
            phase: Phase::Stopped,
            failures: Failures::default(),
            launch: 0,
            restarts: 0,
            last_exit: None,
            last_failure: None,
        };
        supervisor.launch_now();
        let Phase::Starting { started, .. } = &supervisor.phase else {
            panic!("the launch did not start: {}", supervisor.status());
        };
        let started = *started;
        (supervisor, inbox, started)
    }

    fn ready(at: Instant) -> Event {
        Event::Notice {
            launch: 1,
            notice: Notice::Ready("ws://127.0.0.1:1/rpc".into()),
            at,
        }
    }

    fn booting(at: Instant) -> Event {
        Event::Notice {
            launch: 1,
            notice: Notice::Booting("setting up acme/beta".into()),
            at,
        }
    }

    fn after(supervisor: &mut Supervisor) -> (Value, Value) {
        let status = supervisor.status();
        supervisor.stop_for_shutdown();
        let _ = std::fs::remove_dir_all(supervisor.options.home.root());
        (
            status["state"].clone(),
            status["lastFailure"]["reason"].clone(),
        )
    }

    #[test]
    fn a_ready_line_read_at_the_deadline_is_dropped_even_when_the_round_handles_it_before_the_check()
     {
        let (mut supervisor, _inbox, started) = starting("late-ready");
        let deadline = started + READY_TIMEOUT;
        supervisor.round(vec![ready(deadline)], deadline);
        assert_eq!(
            after(&mut supervisor),
            (
                json!("backoff"),
                json!("start timed out after 5000 ms without a ready line; killed it")
            )
        );
    }

    #[test]
    fn a_ready_line_read_before_the_deadline_wins_when_the_round_handles_it_after_the_deadline() {
        let (mut supervisor, _inbox, started) = starting("timely-ready");
        let deadline = started + READY_TIMEOUT;
        supervisor.round(
            vec![ready(deadline - Duration::from_millis(1))],
            deadline + Duration::from_secs(1),
        );
        assert_eq!(after(&mut supervisor), (json!("up"), Value::Null));
    }

    #[test]
    fn a_boot_step_read_at_the_deadline_does_not_extend_it_even_when_the_round_handles_it_before_the_check()
     {
        let (mut supervisor, _inbox, started) = starting("late-step");
        let deadline = started + READY_TIMEOUT;
        supervisor.round(vec![booting(deadline)], deadline);
        assert_eq!(
            after(&mut supervisor),
            (
                json!("backoff"),
                json!("start timed out after 5000 ms without a ready line; killed it")
            )
        );
    }

    #[test]
    fn a_boot_step_read_before_the_deadline_extends_it_from_its_read_time() {
        let (mut supervisor, _inbox, started) = starting("timely-step");
        let read_at = started + READY_TIMEOUT - Duration::from_millis(1);
        supervisor.round(vec![booting(read_at)], read_at + Duration::from_secs(1));
        assert_eq!(supervisor.status()["state"], json!("starting"));
        supervisor.round(vec![], read_at + READY_TIMEOUT);
        assert_eq!(
            after(&mut supervisor),
            (
                json!("backoff"),
                json!(
                    "start timed out after 5000 ms at boot step \"setting up acme/beta\"; killed it"
                )
            )
        );
    }

    #[test]
    fn a_restart_gives_the_daemon_the_whole_stop_grace_from_its_sigterm_even_after_a_round_that_took_longer()
     {
        let (mut supervisor, inbox, _) = starting_with(
            "stop-grace",
            &[
                "/bin/sh",
                "-c",
                "trap 'sleep 0.5; exit 0' TERM; echo 'pico-daemon ready ws://127.0.0.1:1/rpc'; while :; do sleep 0.05; done",
            ],
        );
        let (read_by, events) = inbox.next(Duration::from_secs(10));
        supervisor.round(events, read_by);
        assert_eq!(supervisor.status()["state"], json!("up"));
        let long_ago = Instant::now()
            .checked_sub(supervisor.options.timing.stop_grace + Duration::from_secs(1))
            .unwrap();
        supervisor.round(
            vec![Event::Control {
                command: Command::Restart,
                responder: Responder::closed_client(),
            }],
            long_ago,
        );
        supervisor.round(vec![], Instant::now());
        let stopped = supervisor.stop_for_shutdown();
        let _ = std::fs::remove_dir_all(supervisor.options.home.root());
        assert_eq!(stopped, "exited with code 0");
    }
}
