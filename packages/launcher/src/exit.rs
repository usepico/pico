use std::{fmt, process::ExitStatus};

pub const OK: u8 = 0;
pub const FAILURE: u8 = 1;
pub const RESTART: u8 = 3;
pub const USAGE: u8 = 64;
pub const REJECTED: u8 = 65;
pub const LOCKED: u8 = 75;
pub const CONFIG: u8 = 78;
pub const START_REFUSED: u8 = 79;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Ended {
    Code(i32),
    Signal(i32),
}

impl Ended {
    pub fn of(status: ExitStatus) -> Self {
        #[cfg(unix)]
        {
            use std::os::unix::process::ExitStatusExt;
            if let Some(signal) = status.signal() {
                return Self::Signal(signal);
            }
        }
        Self::Code(status.code().unwrap_or(-1))
    }

    pub fn text(self) -> String {
        match self {
            Self::Code(code) => format!("exited with code {code}"),
            Self::Signal(signal) => format!("was killed by signal {signal}"),
        }
    }
}

impl fmt::Display for Ended {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Code(code) => write!(f, "code={code}"),
            Self::Signal(signal) => write!(f, "signal={signal}"),
        }
    }
}

// How the daemon that ended was started.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Run {
    Normal,
    Trial,
    Restricted,
}

#[derive(Debug, PartialEq)]
pub enum Next {
    Quit(u8),
    // Asked for: a restart, or a stop that a daemon's exit code stands for.
    Requested,
    // Not the daemon's fault: the home is held by another process.
    Locked,
    Failed,
}

pub fn after(ended: Ended, run: Run) -> Next {
    match ended {
        Ended::Code(code) => match (u8::try_from(code), run) {
            (Ok(code @ (OK | USAGE | CONFIG)), Run::Normal | Run::Restricted) => Next::Quit(code),
            (Ok(RESTART), _) => Next::Requested,
            (Ok(LOCKED), _) => Next::Locked,
            (Ok(START_REFUSED), Run::Restricted) => Next::Quit(START_REFUSED),
            _ => Next::Failed,
        },
        Ended::Signal(_) => Next::Failed,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_daemon_exit_maps_to_what_the_launcher_does_next() {
        let cases = [
            (Ended::Code(0), Next::Quit(0)),
            (Ended::Code(64), Next::Quit(64)),
            (Ended::Code(78), Next::Quit(78)),
            (Ended::Code(3), Next::Requested),
            (Ended::Code(79), Next::Failed),
            (Ended::Code(75), Next::Locked),
            (Ended::Code(1), Next::Failed),
            (Ended::Code(2), Next::Failed),
            (Ended::Code(256 + 64), Next::Failed),
            (Ended::Code(-1), Next::Failed),
            (Ended::Signal(9), Next::Failed),
            (Ended::Signal(15), Next::Failed),
        ];
        for (ended, next) in cases {
            assert_eq!(after(ended, Run::Normal), next, "{ended}");
        }
    }

    #[test]
    fn on_trial_only_a_restart_and_a_held_home_are_not_failures_and_nothing_quits() {
        let cases = [
            (Ended::Code(0), Next::Failed),
            (Ended::Code(64), Next::Failed),
            (Ended::Code(78), Next::Failed),
            (Ended::Code(3), Next::Requested),
            (Ended::Code(79), Next::Failed),
            (Ended::Code(75), Next::Locked),
            (Ended::Code(1), Next::Failed),
            (Ended::Signal(9), Next::Failed),
        ];
        for (ended, next) in cases {
            assert_eq!(after(ended, Run::Trial), next, "{ended}");
        }
    }

    #[test]
    fn a_restricted_current_daemon_quits_with_its_code_on_a_refusal() {
        let cases = [
            (Ended::Code(0), Next::Quit(0)),
            (Ended::Code(78), Next::Quit(78)),
            (Ended::Code(3), Next::Requested),
            (Ended::Code(79), Next::Quit(79)),
            (Ended::Code(75), Next::Locked),
            (Ended::Code(1), Next::Failed),
            (Ended::Signal(9), Next::Failed),
        ];
        for (ended, next) in cases {
            assert_eq!(after(ended, Run::Restricted), next, "{ended}");
        }
    }
}
