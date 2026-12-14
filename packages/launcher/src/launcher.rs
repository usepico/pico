use std::{
    fs::{self, File, TryLockError},
    io,
    ops::ControlFlow::{self, Break, Continue},
    path::Path,
    sync::mpsc::{self, Receiver, Sender},
    time::Instant,
};

use crate::{
    args::Args,
    daemon::{Daemon, Output},
    exit::{self, Ended, Next},
    home::Home,
    launch_json,
    launch_log::{self, Entry},
    policy::{Backoff, Timing},
    signals,
};

pub enum Event {
    Ready { launch: u64, at: Instant },
    Exited { launch: u64, at: Instant },
    Stop,
}

enum Life {
    Booting { deadline: Instant },
    Up { since: Instant },
    TimedOut,
    Stopping { kill_at: Option<Instant> },
}

struct Running {
    daemon: Daemon,
    version: String,
    launch: u64,
    life: Life,
}

enum Phase {
    Waiting { until: Instant },
    Running(Running),
}

impl Phase {
    fn deadline(&self) -> Option<Instant> {
        match self {
            Self::Waiting { until } => Some(*until),
            Self::Running(running) => match running.life {
                Life::Booting { deadline } => Some(deadline),
                Life::Stopping { kill_at } => kill_at,
                Life::Up { .. } | Life::TimedOut => None,
            },
        }
    }
}

struct Launcher {
    home: Home,
    timing: Timing,
    events: Sender<Event>,
    output: Output,
    backoff: Backoff,
    launches: u64,
}

pub fn run(args: Args) -> u8 {
    let (sender, events) = mpsc::channel();
    if let Err(error) = signals::forward_stops(sender.clone()) {
        eprintln!("pico-launcher: could not handle stop signals: {error}");
        return exit::FAILURE;
    }
    let home = Home::new(args.home);
    let state = home.state();
    if let Err(error) = fs::create_dir_all(&state) {
        eprintln!("pico-launcher: {}: {error}", state.display());
        return exit::FAILURE;
    }
    let _lock = match lock(&home.lock()) {
        Ok(Some(lock)) => lock,
        Ok(None) => {
            eprintln!(
                "pico-launcher: another launcher holds {}",
                home.root().display()
            );
            return exit::LOCKED;
        }
        Err(error) => {
            eprintln!("pico-launcher: {}: {error}", home.lock().display());
            return exit::FAILURE;
        }
    };
    let mut launcher = Launcher {
        home,
        timing: args.timing,
        events: sender,
        output: Output::new(),
        backoff: Backoff::default(),
        launches: 0,
    };
    let code = launcher.supervise(&events);
    launcher.output.drain(launcher.timing.stop_grace);
    code
}

fn lock(path: &Path) -> io::Result<Option<File>> {
    let file = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)?;
    match file.try_lock() {
        Ok(()) => Ok(Some(file)),
        Err(TryLockError::WouldBlock) => Ok(None),
        Err(TryLockError::Error(error)) => Err(error),
    }
}

impl Launcher {
    fn supervise(&mut self, events: &Receiver<Event>) -> u8 {
        let mut phase = match self.spawn() {
            Continue(phase) => phase,
            Break(code) => return code,
        };
        loop {
            let event = match phase.deadline() {
                Some(deadline) => events
                    .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                    .ok(),
                None => events.recv().ok(),
            };
            phase = match self.step(phase, event) {
                Continue(phase) => phase,
                Break(code) => return code,
            };
        }
    }

    fn spawn(&mut self) -> ControlFlow<u8, Phase> {
        let version = match launch_json::current_version(&self.home) {
            Ok(version) => version,
            Err(error) => {
                self.output.note(format!("pico-launcher: {error}"));
                return Break(exit::CONFIG);
            }
        };
        self.launches += 1;
        let program = self.home.runtime(&version);
        match Daemon::spawn(
            &program,
            self.home.root(),
            self.launches,
            &self.events,
            &self.output,
        ) {
            Ok(daemon) => {
                self.log(&version, &Entry::Spawn { pid: daemon.pid() });
                Continue(Phase::Running(Running {
                    daemon,
                    version,
                    launch: self.launches,
                    life: Life::Booting {
                        deadline: Instant::now() + self.timing.ready_timeout,
                    },
                }))
            }
            Err(error) => {
                self.log(&version, &Entry::SpawnFailed);
                self.backoff.ran_for(None, &self.timing);
                let delay = self.backoff.next_delay(&self.timing);
                self.output.note(format!(
                    "pico-launcher: could not start {}: {error}; retrying in {}",
                    program.display(),
                    humantime::format_duration(delay)
                ));
                Continue(Phase::Waiting {
                    until: Instant::now() + delay,
                })
            }
        }
    }

    fn log(&self, version: &str, entry: &Entry) {
        let path = self.home.launch_log();
        if let Err(error) = launch_log::append(&path, version, entry) {
            self.output
                .note(format!("pico-launcher: {}: {error}", path.display()));
        }
    }

    fn step(&mut self, phase: Phase, event: Option<Event>) -> ControlFlow<u8, Phase> {
        match (phase, event) {
            (Phase::Waiting { .. }, Some(Event::Stop)) => Break(exit::OK),
            (Phase::Waiting { until }, None) if Instant::now() >= until => self.spawn(),
            (Phase::Running(running), Some(Event::Exited { launch, at }))
                if launch == running.launch =>
            {
                self.on_exit(running, at)
            }
            (Phase::Running(running), event) => Continue(Phase::Running(self.on(running, event))),
            (phase, _) => Continue(phase),
        }
    }

    fn on(&self, mut running: Running, event: Option<Event>) -> Running {
        let now = Instant::now();
        running.life = match (running.life, event) {
            (Life::Booting { deadline }, Some(Event::Ready { launch, at }))
                if launch == running.launch && at < deadline =>
            {
                Life::Up { since: at }
            }
            (Life::Booting { .. } | Life::Up { .. }, Some(Event::Stop)) => {
                running.daemon.terminate();
                Life::Stopping {
                    kill_at: Some(now + self.timing.stop_grace),
                }
            }
            (Life::TimedOut, Some(Event::Stop)) => Life::Stopping { kill_at: None },
            (Life::Booting { deadline }, None) if now >= deadline => {
                self.output.note(format!(
                    "pico-launcher: {} (pid {}) printed no ready line within {}; killing it",
                    running.version,
                    running.daemon.pid(),
                    humantime::format_duration(self.timing.ready_timeout)
                ));
                running.daemon.kill();
                Life::TimedOut
            }
            (Life::Stopping { kill_at: Some(at) }, None) if now >= at => {
                running.daemon.kill();
                Life::Stopping { kill_at: None }
            }
            (life, _) => life,
        };
        running
    }

    fn on_exit(&mut self, running: Running, at: Instant) -> ControlFlow<u8, Phase> {
        let Running {
            daemon,
            version,
            life,
            ..
        } = running;
        let pid = daemon.pid();
        let ended = match daemon.reap() {
            Ok(status) => Ended::of(status),
            Err(error) => {
                self.output
                    .note(format!("pico-launcher: could not reap pid {pid}: {error}"));
                Ended::Code(-1)
            }
        };
        self.log(&version, &Entry::Exit { pid, ended });
        if signals::stop_requested() {
            return Break(exit::OK);
        }
        let up_for = match life {
            Life::Up { since } => Some(at.saturating_duration_since(since)),
            Life::Booting { .. } | Life::TimedOut | Life::Stopping { .. } => None,
        };
        self.backoff.ran_for(up_for, &self.timing);
        match exit::after(ended) {
            Next::Quit(code) => Break(code),
            Next::RespawnNow => self.spawn(),
            Next::Backoff => {
                let delay = self.backoff.next_delay(&self.timing);
                self.output.note(format!(
                    "pico-launcher: {version} (pid {pid}) {}; restarting in {}",
                    ended.text(),
                    humantime::format_duration(delay)
                ));
                Continue(Phase::Waiting {
                    until: Instant::now() + delay,
                })
            }
        }
    }
}
