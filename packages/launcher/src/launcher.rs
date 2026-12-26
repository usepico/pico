use std::{
    fs,
    ops::ControlFlow::{self, Break, Continue},
    path::PathBuf,
    sync::mpsc::{self, Receiver, Sender},
    thread,
    time::{Duration, Instant},
};

use crate::{
    daemon::{Daemon, Output},
    exit::{self, Ended, Next, Run},
    home::Home,
    launch_json::{self, Error, Staged, State, Version},
    launch_log::{self, Entry},
    lock,
    policy::{Backoff, Timing},
    record::{self, DaemonFacts, Record},
    release, signals, versions,
};

const MAX_ATTEMPTS: u32 = 3;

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
    version: Version,
    launch: u64,
    life: Life,
    attempt: Option<u32>,
    restricted: bool,
    promote_at: Option<Instant>,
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
                Life::Up { .. } => running.promote_at,
                Life::TimedOut => None,
            },
        }
    }
}

struct Pick {
    version: Version,
    attempt: Option<u32>,
    restricted: bool,
}

struct Launcher {
    home: Home,
    timing: Timing,
    events: Sender<Event>,
    output: Output,
    backoff: Backoff,
    launches: u64,
    quit: Option<u8>,
}

pub fn run(home: PathBuf, timing: Timing) -> u8 {
    let (sender, events) = mpsc::channel();
    if let Err(error) = signals::forward_stops(sender.clone()) {
        eprintln!("pico-launcher: could not handle stop signals: {error}");
        return exit::FAILURE;
    }
    let home = Home::new(home);
    let state = home.state();
    if let Err(error) = fs::create_dir_all(&state) {
        eprintln!("pico-launcher: {}: {error}", state.display());
        return exit::FAILURE;
    }
    let json = match launch_json::lock(&home, launch_json::LOCK_WAIT) {
        Ok(json) => json,
        Err(error) => {
            eprintln!("pico-launcher: {error}");
            return error.exit_code();
        }
    };
    let _lock = match lock::exclusive(&home.lock(), Duration::ZERO) {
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
    let pid = std::process::id();
    if let Err(error) = record::write(&home, Record::Running { pid, daemon: None }) {
        eprintln!("pico-launcher: {error}");
        return exit::FAILURE;
    }
    let mut launcher = Launcher {
        home,
        timing,
        events: sender,
        output: Output::new(),
        backoff: Backoff::default(),
        launches: 0,
        quit: None,
    };
    let first = launcher.pick(&json);
    drop(json);
    let code = launcher.supervise(first, &events);
    launcher.clear_running();
    launcher.output.drain(launcher.timing.stop_grace);
    if let Err(error) = record::write(&launcher.home, Record::Exited { pid, code }) {
        eprintln!("pico-launcher: {error}");
    }
    code
}

fn choose(state: &mut State) -> Option<(Pick, Option<Staged>)> {
    let current = state.current.clone()?;
    let rolled_back = state
        .staged
        .take_if(|staged| staged.attempts >= MAX_ATTEMPTS);
    let pick = match &mut state.staged {
        Some(staged) => {
            staged.attempts += 1;
            Pick {
                version: staged.version.clone(),
                attempt: Some(staged.attempts),
                restricted: false,
            }
        }
        None => Pick {
            version: current,
            attempt: None,
            restricted: false,
        },
    };
    state.running = Some(pick.version.clone());
    Some((pick, rolled_back))
}

fn is_last(attempt: Option<u32>) -> bool {
    attempt.is_some_and(|attempt| attempt >= MAX_ATTEMPTS)
}

impl Launcher {
    fn supervise(&mut self, first: Result<Pick, Error>, events: &Receiver<Event>) -> u8 {
        let mut phase = match self.start(first) {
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

    fn pick(&self, lock: &launch_json::Lock) -> Result<Pick, Error> {
        let not_installed = |why: &str| {
            Error::Invalid(format!(
                "no version is installed in {}: {} {why}",
                self.home.root().display(),
                self.home.launch_json().display()
            ))
        };
        let read = launch_json::read(&self.home)?.ok_or_else(|| not_installed("does not exist"))?;
        let mut state = read.clone();
        let (pick, rolled_back) =
            choose(&mut state).ok_or_else(|| not_installed("names no current version"))?;
        if state != read {
            lock.write(&state)?;
            if let Some(rolled_back) = rolled_back {
                self.log(
                    &rolled_back.version,
                    &Entry::RolledBack {
                        attempts: rolled_back.attempts,
                    },
                );
            }
        }
        self.sweep(&state);
        Ok(pick)
    }

    // The files go on a thread, so neither the lock of launch.json nor the next daemon waits for them.
    fn sweep(&self, state: &State) {
        for error in versions::retire(&self.home, state) {
            self.output.note(format!("pico-launcher: {error}"));
        }
        let home = Home::new(self.home.root().to_owned());
        let notes = self.output.notes();
        thread::spawn(move || {
            for error in versions::finish_removals(&home) {
                notes.note(format!("pico-launcher: {error}"));
            }
        });
    }

    // A version on trial always starts normally: restricted applies only to a pick with no attempt.
    fn spawn(&mut self, restricted: bool) -> ControlFlow<u8, Phase> {
        let picked = launch_json::lock(&self.home, launch_json::LOCK_WAIT)
            .and_then(|lock| self.pick(&lock))
            .map(|pick| Pick {
                restricted: restricted && pick.attempt.is_none(),
                ..pick
            });
        self.start(picked)
    }

    fn start(&mut self, picked: Result<Pick, Error>) -> ControlFlow<u8, Phase> {
        let Pick {
            version,
            attempt,
            restricted,
        } = match picked {
            Ok(pick) => pick,
            Err(error @ Error::Invalid(_)) => {
                self.output.note(format!("pico-launcher: {error}"));
                return Break(exit::CONFIG);
            }
            Err(error) => return Continue(self.retry_later(&error.to_string())),
        };
        self.launches += 1;
        let release = self.home.version(&version);
        match Daemon::spawn(
            &release,
            self.home.root(),
            self.launches,
            &self.events,
            &self.output,
            restricted,
        ) {
            Ok(daemon) => {
                self.log(
                    &version,
                    &Entry::Spawn {
                        pid: daemon.pid(),
                        attempt,
                        restricted,
                    },
                );
                self.record(Some(DaemonFacts {
                    pid: daemon.pid(),
                    ready: false,
                }));
                Continue(Phase::Running(Running {
                    daemon,
                    version,
                    launch: self.launches,
                    life: Life::Booting {
                        deadline: Instant::now() + self.timing.ready_timeout,
                    },
                    attempt,
                    restricted,
                    promote_at: None,
                }))
            }
            Err(error) => {
                self.log(&version, &Entry::SpawnFailed { attempt });
                let why = format!(
                    "could not start {}: {error}",
                    release::runtime(&release).display()
                );
                if is_last(attempt) {
                    self.output.note(format!("pico-launcher: {why}"));
                    return self.roll_back_now();
                }
                Continue(self.retry_later(&why))
            }
        }
    }

    fn roll_back_now(&mut self) -> ControlFlow<u8, Phase> {
        self.backoff = Backoff::default();
        self.spawn(false)
    }

    fn retry_later(&mut self, why: &str) -> Phase {
        self.backoff.ran_for(None, &self.timing);
        let delay = self.backoff.next_delay(&self.timing);
        self.output.note(format!(
            "pico-launcher: {why}; retrying in {}",
            humantime::format_duration(delay)
        ));
        Phase::Waiting {
            until: Instant::now() + delay,
        }
    }

    fn promote(&self, version: &Version, attempt: u32) -> Result<bool, Error> {
        let lock = launch_json::lock(&self.home, launch_json::LOCK_WAIT)?;
        let Some(mut state) = launch_json::read(&self.home)? else {
            return Ok(false);
        };
        let trial = Staged {
            version: version.clone(),
            attempts: attempt,
        };
        if state.staged != Some(trial) {
            return Ok(false);
        }
        state.staged = None;
        state.previous = state.current.replace(version.clone());
        state.running = Some(version.clone());
        lock.write(&state)?;
        self.log(version, &Entry::Promoted);
        self.sweep(&state);
        Ok(true)
    }

    fn clear_running(&self) {
        let cleared = || -> Result<(), Error> {
            let lock = launch_json::lock(&self.home, launch_json::LOCK_WAIT)?;
            if let Ok(Some(mut state)) = launch_json::read(&self.home)
                && state.running.take().is_some()
            {
                lock.write(&state)?;
            }
            Ok(())
        };
        if let Err(error) = cleared() {
            self.output.note(format!("pico-launcher: {error}"));
        }
    }

    // Once stopping, the record says so until the launcher's exit replaces it.
    fn record(&mut self, daemon: Option<DaemonFacts>) {
        if self.quit.is_some() {
            return;
        }
        let pid = std::process::id();
        if let Err(error) = record::write(&self.home, Record::Running { pid, daemon }) {
            self.output.note(format!(
                "pico-launcher: {error}; stopping, since pico-launcher status would report a daemon that is gone"
            ));
            self.stop(exit::FAILURE);
            let _ = self.events.send(Event::Stop);
        }
    }

    fn stop(&mut self, code: u8) {
        if self.quit.is_some() {
            return;
        }
        self.quit = Some(code);
        let pid = std::process::id();
        if let Err(error) = record::write(&self.home, Record::Stopping { pid }) {
            self.output.note(format!("pico-launcher: {error}"));
        }
    }

    fn log(&self, version: &Version, entry: &Entry) {
        let path = self.home.launch_log();
        if let Err(error) = launch_log::append(&path, version, entry) {
            self.output
                .note(format!("pico-launcher: {}: {error}", path.display()));
        }
    }

    fn step(&mut self, phase: Phase, event: Option<Event>) -> ControlFlow<u8, Phase> {
        if matches!(event, Some(Event::Stop)) {
            self.stop(exit::OK);
        }
        match (phase, event) {
            (Phase::Waiting { .. }, Some(Event::Stop)) => Break(self.quit.unwrap_or(exit::OK)),
            (Phase::Waiting { until }, None) if Instant::now() >= until => self.spawn(false),
            (Phase::Running(running), Some(Event::Exited { launch, at }))
                if launch == running.launch =>
            {
                self.on_exit(running, at)
            }
            (Phase::Running(running), event) => Continue(Phase::Running(self.on(running, event))),
            (phase, _) => Continue(phase),
        }
    }

    fn on(&mut self, mut running: Running, event: Option<Event>) -> Running {
        let now = Instant::now();
        if event.is_none()
            && let (Life::Up { .. }, Some(attempt)) = (&running.life, running.attempt)
            && running.promote_at.is_some_and(|at| now >= at)
        {
            match self.promote(&running.version, attempt) {
                Ok(promoted) => {
                    if promoted {
                        running.attempt = None;
                    }
                    running.promote_at = None;
                }
                Err(error) => {
                    let delay = self.timing.backoff_base;
                    self.output.note(format!(
                        "pico-launcher: could not promote {}: {error}; retrying in {}",
                        running.version,
                        humantime::format_duration(delay)
                    ));
                    running.promote_at = Some(now + delay);
                }
            }
            return running;
        }
        running.life = match (running.life, event) {
            (Life::Booting { deadline }, Some(Event::Ready { launch, at }))
                if launch == running.launch && at < deadline =>
            {
                let pid = running.daemon.pid();
                self.log(&running.version, &Entry::Ready { pid });
                self.record(Some(DaemonFacts { pid, ready: true }));
                running.promote_at = running.attempt.map(|_| at + self.timing.stable_after);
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
            attempt,
            restricted,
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
            self.stop(exit::OK);
        }
        self.record(None);
        if let Some(code) = self.quit {
            return Break(code);
        }
        let up_for = match life {
            Life::Up { since } => Some(at.saturating_duration_since(since)),
            Life::Booting { .. } | Life::TimedOut | Life::Stopping { .. } => None,
        };
        if is_last(attempt) {
            return self.roll_back_now();
        }
        self.backoff.ran_for(up_for, &self.timing);
        let run = match (attempt, restricted) {
            (Some(_), _) => Run::Trial,
            (None, true) => Run::Restricted,
            (None, false) => Run::Normal,
        };
        match exit::after(ended, run) {
            Next::Quit(code) => Break(code),
            Next::RespawnNow => self.spawn(false),
            Next::RespawnRestricted => {
                self.output.note(format!(
                    "pico-launcher: {version} (pid {pid}) refused its start; starting it again with only pico's own plugins"
                ));
                self.spawn(true)
            }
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
