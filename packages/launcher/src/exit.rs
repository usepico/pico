use std::{fmt, process::ExitStatus};

pub const OK: u8 = 0;
pub const FAILURE: u8 = 1;
pub const RESTART: u8 = 3;
pub const USAGE: u8 = 64;
pub const REJECTED: u8 = 65;
pub const LOCKED: u8 = 75;
pub const CONFIG: u8 = 78;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Ended {
    Code(i32),
    #[cfg_attr(all(windows, not(test)), expect(dead_code))]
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

#[derive(Debug, PartialEq)]
pub enum Next {
    Quit(u8),
    RespawnNow,
    Backoff,
}

pub fn after(ended: Ended, on_trial: bool) -> Next {
    match ended {
        Ended::Code(code) => match u8::try_from(code) {
            Ok(OK | USAGE | CONFIG) if on_trial => Next::Backoff,
            Ok(code @ (OK | USAGE | CONFIG)) => Next::Quit(code),
            Ok(RESTART) => Next::RespawnNow,
            _ => Next::Backoff,
        },
        Ended::Signal(_) => Next::Backoff,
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
            (Ended::Code(3), Next::RespawnNow),
            (Ended::Code(75), Next::Backoff),
            (Ended::Code(1), Next::Backoff),
            (Ended::Code(2), Next::Backoff),
            (Ended::Code(256 + 64), Next::Backoff),
            (Ended::Code(-1), Next::Backoff),
            (Ended::Signal(9), Next::Backoff),
            (Ended::Signal(15), Next::Backoff),
        ];
        for (ended, next) in cases {
            assert_eq!(after(ended, false), next, "{ended}");
        }
    }

    #[test]
    fn on_trial_only_exit_3_respawns_at_once_and_nothing_quits() {
        let cases = [
            (Ended::Code(0), Next::Backoff),
            (Ended::Code(64), Next::Backoff),
            (Ended::Code(78), Next::Backoff),
            (Ended::Code(3), Next::RespawnNow),
            (Ended::Code(75), Next::Backoff),
            (Ended::Code(1), Next::Backoff),
            (Ended::Signal(9), Next::Backoff),
        ];
        for (ended, next) in cases {
            assert_eq!(after(ended, true), next, "{ended}");
        }
    }
}
