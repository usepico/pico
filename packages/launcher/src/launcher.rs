use std::{
    fs,
    ops::ControlFlow::{self, Break, Continue},
    path::PathBuf,
    sync::mpsc::{self, Receiver, Sender},
    time::{Duration, Instant},
};

use crate::{
    daemon::{Daemon, Output},
    exit::{self, Ended, Next, Run},
    failure::{self, Detail, Failure, Start},
    home::Home,
    launch_json::{self, Error, Staged, State, Version},
    launch_log::{self, Entry},
    lock,
    policy::{Backoff, Timing},
    record::{self, DaemonFacts, Record},
    release, signals, versions,
};

pub enum Event {
    Ready { launch: u64, at: Instant },
    Exited { launch: u64, at: Instant },
    Stop,
}

const OUTPUT_IDLE: Duration = Duration::from_secs(1);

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
    trial: bool,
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
    failures: Vec<Failure>,
}

struct Launcher {
    home: Home,
    timing: Timing,
    events: Sender<Event>,
    output: Output,
    backoff: Backoff,
    launches: u64,
    quit: Option<u8>,
    // The failed starts of the current version. A version on trial keeps its own in launch.json.
    failures: Vec<Failure>,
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
    let running = Record::Running {
        pid,
        daemon: None,
        failures: Vec::new(),
    };
    if let Err(error) = record::write(&home, running) {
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
        failures: Vec::new(),
    };
    let first = launcher.pick(&json);
    drop(json);
    let code = launcher.supervise(first, &events);
    if launcher.quit == Some(exit::OK) {
        launcher.forget_failures();
    }
    launcher.clear_running();
    launcher.output.drain(launcher.timing.stop_grace);
    if let Err(error) = record::write(&launcher.home, Record::Exited { pid, code }) {
        eprintln!("pico-launcher: {error}");
    }
    code
}

fn choose(state: &mut State, memory: &mut Vec<Failure>) -> Option<(Pick, Option<Staged>)> {
    let current = state.current.clone()?;
    let rolled_back = state
        .staged
        .take_if(|staged| failure::next_start(&staged.failures) == Start::Exhausted);
    if rolled_back.is_some() {
        memory.clear();
    }
    let (version, attempt, failures) = match &state.staged {
        Some(staged) => (
            staged.version.clone(),
            Some(u32::try_from(staged.failures.len() + 1).unwrap_or(u32::MAX)),
            staged.failures.clone(),
        ),
        None => {
            if failure::next_start(memory) == Start::Exhausted {
                memory.clear();
            }
            (current, None, memory.clone())
        }
    };
    state.running = Some(version.clone());
    Some((
        Pick {
            version,
            attempt,
            restricted: failure::next_start(&failures) == Start::Restricted,
            failures,
        },
        rolled_back,
    ))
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

    fn pick(&mut self, lock: &launch_json::Lock) -> Result<Pick, Error> {
        let not_installed = |why: &str| {
            Error::Invalid(format!(
                "no version is installed in {}: {} {why}",
                self.home.root().display(),
                self.home.launch_json().display()
            ))
        };
        let read = launch_json::read(&self.home)?.ok_or_else(|| not_installed("does not exist"))?;
        let mut state = read.clone();
        let current = read.current.clone();
        let (pick, rolled_back) = choose(&mut state, &mut self.failures)
            .ok_or_else(|| not_installed("names no current version"))?;
        let mut record_written = false;
        if let (Some(rolled_back), Some(current)) = (&rolled_back, &current) {
            match failure::write_rollback(
                &self.home,
                &rolled_back.version,
                current,
                &rolled_back.failures,
            ) {
                Ok(()) => record_written = true,
                Err(why) => self.output.note(format!("pico-launcher: {why}")),
            }
        }
        if state != read {
            lock.write(&state)?;
            if let Some(rolled_back) = rolled_back {
                self.log(
                    &rolled_back.version,
                    &Entry::RolledBack {
                        attempts: rolled_back.failures.len(),
                    },
                );
                let record = if record_written {
                    format!(
                        "; what each start printed is in {}",
                        self.home.rollback().display()
                    )
                } else {
                    String::new()
                };
                self.output.note(format!(
                    "pico-launcher: {} did not start and was rolled back to {}{record}",
                    rolled_back.version,
                    current
                        .as_ref()
                        .map_or("nothing".into(), ToString::to_string),
                ));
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
        signals::spawn(move || {
            for error in versions::finish_removals(&home) {
                notes.note(format!("pico-launcher: {error}"));
            }
        });
    }

    fn spawn(&mut self) -> ControlFlow<u8, Phase> {
        let picked =
            launch_json::lock(&self.home, launch_json::LOCK_WAIT).and_then(|lock| self.pick(&lock));
        self.start(picked)
    }

    fn start(&mut self, picked: Result<Pick, Error>) -> ControlFlow<u8, Phase> {
        let Pick {
            version,
            attempt,
            restricted,
            failures,
        } = match picked {
            Ok(pick) => pick,
            Err(error @ Error::Invalid(_)) => {
                self.output.note(format!("pico-launcher: {error}"));
                return Break(exit::CONFIG);
            }
            Err(error) => return Continue(self.retry_later(&error.to_string())),
        };
        self.launches += 1;
        failure::clear_refusal(&self.home);
        if let Err(why) = failure::hand_over(&self.home, restricted.then_some(&failures[..])) {
            self.output.note(format!("pico-launcher: {why}"));
        }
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
                    trial: attempt.is_some(),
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
                if attempt.is_none() {
                    return Continue(self.retry_later(&why));
                }
                let failure = Failure {
                    restricted,
                    at: failure::now(),
                    ended: "could not be started".to_owned(),
                    code: None,
                    detail: Detail::Lines(vec![failure::short(&why)]),
                };
                match self.fail_trial(&version, failure) {
                    Some(failures) if failure::next_start(&failures) == Start::Exhausted => {
                        self.output.note(format!("pico-launcher: {why}"));
                        self.roll_back_now()
                    }
                    _ => Continue(self.retry_later(&why)),
                }
            }
        }
    }

    fn roll_back_now(&mut self) -> ControlFlow<u8, Phase> {
        self.backoff = Backoff::default();
        self.spawn()
    }

    // The failed starts of a trial are counted when they end, so a launcher that is killed costs no try.
    fn fail_trial(&self, version: &Version, failure: Failure) -> Option<Vec<Failure>> {
        let recorded = || -> Result<Option<Vec<Failure>>, Error> {
            let lock = launch_json::lock(&self.home, launch_json::LOCK_WAIT)?;
            let Some(mut state) = launch_json::read(&self.home)? else {
                return Ok(None);
            };
            let Some(staged) = state
                .staged
                .as_mut()
                .filter(|staged| staged.version == *version)
            else {
                return Ok(None);
            };
            staged.failures.push(failure);
            let failures = staged.failures.clone();
            lock.write(&state)?;
            Ok(Some(failures))
        };
        recorded().unwrap_or_else(|error| {
            self.output.note(format!("pico-launcher: {error}"));
            None
        })
    }

    // Asked for, by a stop or a restart: the next start is a normal one.
    fn forget_failures(&mut self) {
        self.failures.clear();
        let forgotten = || -> Result<(), Error> {
            let lock = launch_json::lock(&self.home, launch_json::LOCK_WAIT)?;
            if let Some(mut state) = launch_json::read(&self.home)?
                && let Some(staged) = state.staged.as_mut()
                && !staged.failures.is_empty()
            {
                staged.failures.clear();
                lock.write(&state)?;
            }
            Ok(())
        };
        if let Err(error) = forgotten() {
            self.output.note(format!("pico-launcher: {error}"));
        }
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

    fn promote(&self, version: &Version) -> Result<bool, Error> {
        let lock = launch_json::lock(&self.home, launch_json::LOCK_WAIT)?;
        let Some(mut state) = launch_json::read(&self.home)? else {
            return Ok(false);
        };
        if state.staged.as_ref().map(|staged| &staged.version) != Some(version) {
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
        let running = Record::Running {
            pid,
            daemon,
            failures: self.failures.clone(),
        };
        if let Err(error) = record::write(&self.home, running) {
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

    fn on(&mut self, mut running: Running, event: Option<Event>) -> Running {
        let now = Instant::now();
        if event.is_none()
            && let (Life::Up { .. }, true) = (&running.life, running.trial)
            && running.promote_at.is_some_and(|at| now >= at)
        {
            match self.promote(&running.version) {
                Ok(promoted) => {
                    if promoted {
                        self.failures.clear();
                        self.record(Some(DaemonFacts {
                            pid: running.daemon.pid(),
                            ready: true,
                        }));
                        running.trial = false;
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
                running.promote_at = running.trial.then(|| at + self.timing.stable_after);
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
            trial,
            restricted,
            ..
        } = running;
        let pid = daemon.pid();
        let tail = daemon.tail();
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
        self.backoff.ran_for(up_for, &self.timing);
        let run = match (trial, restricted) {
            (true, _) => Run::Trial,
            (false, true) => Run::Restricted,
            (false, false) => Run::Normal,
        };
        let next = exit::after(ended, run);
        let wait_then_spawn = |launcher: &mut Self, what: String| {
            let delay = launcher.backoff.next_delay(&launcher.timing);
            launcher.output.note(format!(
                "pico-launcher: {version} (pid {pid}) {what}; restarting in {}",
                humantime::format_duration(delay)
            ));
            Continue(Phase::Waiting {
                until: Instant::now() + delay,
            })
        };
        match next {
            Next::Quit(code) => Break(code),
            Next::Requested => {
                self.forget_failures();
                self.spawn()
            }
            Next::Locked => wait_then_spawn(self, ended.text()),
            Next::Failed => {
                let good = up_for.is_some_and(|up| up >= self.timing.stable_after);
                if good {
                    self.forget_failures();
                    return wait_then_spawn(self, ended.text());
                }
                let what = describe(ended, &life, up_for, self.timing.ready_timeout);
                let code = match ended {
                    Ended::Code(code) => Some(code),
                    Ended::Signal(_) => None,
                };
                let lines = tail.settle(OUTPUT_IDLE, self.timing.stop_grace);
                if signals::stop_requested() {
                    self.stop(exit::OK);
                }
                if let Some(code) = self.quit {
                    return Break(code);
                }
                let failure = Failure {
                    restricted,
                    at: failure::now(),
                    ended: what.clone(),
                    code,
                    detail: (code == Some(failure::REFUSED))
                        .then(|| failure::take_refusal(&self.home))
                        .flatten()
                        .map_or(Detail::Lines(lines), Detail::Problems),
                };
                let failures = if trial {
                    self.fail_trial(&version, failure)
                } else {
                    self.failures.push(failure);
                    Some(self.failures.clone())
                };
                self.record(None);
                if let Some(code) = self.quit {
                    return Break(code);
                }
                let next = failures.as_deref().map(failure::next_start);
                if trial && next == Some(Start::Exhausted) {
                    return self.roll_back_now();
                }
                if next == Some(Start::Restricted) && code == Some(failure::REFUSED) {
                    self.output.note(format!(
                        "pico-launcher: {version} (pid {pid}) refused its start; starting again restricted"
                    ));
                    return self.spawn();
                }
                wait_then_spawn(self, what)
            }
        }
    }
}

// What a start that ended by itself tells a reader of the failed starts.
fn describe(
    ended: Ended,
    life: &Life,
    up_for: Option<Duration>,
    ready_timeout: Duration,
) -> String {
    match (life, up_for) {
        (Life::TimedOut, _) => format!(
            "printed no ready line within {}; pico-launcher killed it",
            humantime::format_duration(ready_timeout)
        ),
        (_, Some(up)) => format!(
            "{} {} after it was ready",
            ended.text(),
            humantime::format_duration(Duration::from_secs(up.as_secs()))
        ),
        (_, None) => format!("{} before it was ready", ended.text()),
    }
}
