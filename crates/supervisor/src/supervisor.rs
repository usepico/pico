use std::{
    ffi::OsString,
    process::ExitCode,
    sync::{Arc, Mutex, mpsc},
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
        at: Instant,
    },
}

impl Event {
    fn at(&self) -> Instant {
        match self {
            Event::Notice { at, .. } | Event::Control { at, .. } => *at,
        }
    }
}

fn drain_until(inbox: &mpsc::Receiver<Event>, cutoff: Instant, mut dispatch: impl FnMut(Event)) {
    for event in inbox.try_iter() {
        let later = event.at() > cutoff;
        dispatch(event);
        if later {
            break;
        }
    }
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
    events: mpsc::Sender<Event>,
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
    let (events, inbox) = mpsc::channel();
    let deliver_to = events.clone();
    let deliver: control::Deliver = Arc::new(move |command, responder| {
        let _ = deliver_to.send(Event::Control {
            command,
            responder,
            at: Instant::now(),
        });
    });
    let control = control::serve(home, deliver)?;
    let mut supervisor = Supervisor {
        boots: BootLog::new(home.boots_log()),
        log: Arc::new(Mutex::new(log)),
        options,
        events,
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
        if let Ok(event) = inbox.recv_timeout(TICK) {
            supervisor.dispatch(event);
        }
        let now = Instant::now();
        drain_until(&inbox, now, |event| supervisor.dispatch(event));
        if !shutdown::requested() {
            supervisor.tick(now);
        }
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
                ..
            } => responder.send(Reply::ok(self.status())),
            Event::Control {
                command: Command::Restart,
                responder,
                ..
            } => self.restart(responder),
        }
    }

    fn tick(&mut self, now: Instant) {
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
                } else if now >= ready_deadline(*started, step.as_ref(), timing.ready_timeout) {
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
            move |notice, at| {
                let _ = events.send(Event::Notice { launch, notice, at });
            },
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

    #[test]
    fn every_event_read_by_the_cutoff_is_handled_before_the_deadline_check_and_the_first_later_one_ends_the_drain()
     {
        let (events, inbox) = mpsc::channel();
        let cutoff = Instant::now();
        let step = |n: usize, at: Instant| Event::Notice {
            launch: 1,
            notice: Notice::Booting(format!("step {n}")),
            at,
        };
        for n in 0..5000 {
            events.send(step(n, cutoff)).unwrap();
        }
        events
            .send(step(5000, cutoff + Duration::from_millis(1)))
            .unwrap();
        events.send(step(5001, cutoff)).unwrap();
        let mut handled = Vec::new();
        drain_until(&inbox, cutoff, |event| {
            if let Event::Notice {
                notice: Notice::Booting(text),
                ..
            } = event
            {
                handled.push(text);
            }
        });
        let expected: Vec<String> = (0..=5000).map(|n| format!("step {n}")).collect();
        assert_eq!(handled, expected);
    }
}
