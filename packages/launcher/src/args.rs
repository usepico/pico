use std::{ffi::OsString, path::PathBuf, time::Duration};

use crate::{home::lexically_normal, launch_json, policy::Timing, stage};

pub const USAGE: &str = "usage: pico-launcher --home <dir> [--log-file <file>]
   or: pico-launcher stage --home <dir> <release>
   or: pico-launcher status --home <dir>";

#[derive(Debug, PartialEq)]
pub enum Command {
    Run {
        home: PathBuf,
        log_file: Option<PathBuf>,
        timing: Timing,
    },
    Stage(Stage),
    Status {
        home: PathBuf,
    },
}

#[derive(Debug, PartialEq)]
pub struct Stage {
    pub home: PathBuf,
    pub release: PathBuf,
    pub self_check_timeout: Duration,
    pub lock_wait: Duration,
    pub stage_wait: Duration,
}

enum Slot<'a> {
    Path(&'a mut Option<PathBuf>),
    Millis(&'a mut Duration),
}

#[derive(Clone, Copy, PartialEq)]
enum Mode {
    Run,
    Stage,
    Status,
}

// The *-ms flags are for tests and stay out of USAGE.
pub fn parse(args: impl IntoIterator<Item = OsString>) -> Result<Command, String> {
    let mut args = args.into_iter().peekable();
    let mode = match args.peek().and_then(|arg| arg.to_str()) {
        Some("stage") => Mode::Stage,
        Some("status") => Mode::Status,
        _ => Mode::Run,
    };
    if mode != Mode::Run {
        args.next();
    }
    let mut home = None;
    let mut log_file = None;
    let mut release = None;
    let mut timing = Timing::default();
    let mut self_check_timeout = stage::SELF_CHECK_TIMEOUT;
    let mut lock_wait = launch_json::LOCK_WAIT;
    let mut stage_wait = stage::STAGE_WAIT;
    while let Some(arg) = args.next() {
        let flag = arg.to_string_lossy().into_owned();
        let slot = match (mode, flag.as_str()) {
            (_, "--home") if home.is_some() => {
                return Err("option '--home' cannot be given twice".into());
            }
            (_, "--home") => Slot::Path(&mut home),
            (Mode::Run, "--log-file") if log_file.is_some() => {
                return Err("option '--log-file' cannot be given twice".into());
            }
            (Mode::Run, "--log-file") => Slot::Path(&mut log_file),
            (Mode::Run, "--ready-timeout-ms") => Slot::Millis(&mut timing.ready_timeout),
            (Mode::Run, "--backoff-ms") => Slot::Millis(&mut timing.backoff_base),
            (Mode::Run, "--backoff-max-ms") => Slot::Millis(&mut timing.backoff_max),
            (Mode::Run, "--stable-ms") => Slot::Millis(&mut timing.stable_after),
            (Mode::Run, "--stop-grace-ms") => Slot::Millis(&mut timing.stop_grace),
            (Mode::Stage, "--self-check-timeout-ms") => Slot::Millis(&mut self_check_timeout),
            (Mode::Stage, "--lock-timeout-ms") => Slot::Millis(&mut lock_wait),
            (Mode::Stage, "--stage-lock-timeout-ms") => Slot::Millis(&mut stage_wait),
            (_, other) if other.starts_with('-') => {
                return Err(format!("unknown option '{other}'"));
            }
            (Mode::Stage, _) if release.is_none() => {
                release = Some(std::path::absolute(&arg).map_err(|error| {
                    format!("argument '<release>' {}: {error}", arg.to_string_lossy())
                })?);
                continue;
            }
            (_, other) => return Err(format!("unexpected argument '{other}'")),
        };
        let value = args
            .next()
            .filter(|value| !value.is_empty() && !value.as_encoded_bytes().starts_with(b"-"))
            .ok_or_else(|| format!("option '{flag}' requires an argument"))?;
        match slot {
            Slot::Path(slot) => {
                let path = std::path::absolute(&value).map_err(|error| {
                    format!("option '{flag}' {}: {error}", value.to_string_lossy())
                })?;
                *slot = Some(lexically_normal(path));
            }
            Slot::Millis(slot) => {
                *slot = value
                    .to_str()
                    .and_then(|millis| millis.parse().ok())
                    .map(Duration::from_millis)
                    .ok_or_else(|| {
                        format!(
                            "option '{flag}' takes milliseconds, not '{}'",
                            value.to_string_lossy()
                        )
                    })?;
            }
        }
    }
    let home = home.ok_or("missing required option '--home'")?;
    Ok(match mode {
        Mode::Run => Command::Run {
            home,
            log_file,
            timing,
        },
        Mode::Status => Command::Status { home },
        Mode::Stage => Command::Stage(Stage {
            home,
            release: release.ok_or("missing required argument '<release>'")?,
            self_check_timeout,
            lock_wait,
            stage_wait,
        }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(args: &[&str]) -> Result<Command, String> {
        parse(args.iter().map(OsString::from))
    }

    fn home_of(command: Command) -> PathBuf {
        match command {
            Command::Run { home, .. } | Command::Status { home } => home,
            Command::Stage(stage) => stage.home,
        }
    }

    #[test]
    fn a_relative_home_resolves_against_the_working_directory() {
        let cwd = std::env::current_dir().unwrap();
        assert_eq!(
            parsed(&["--home", "h"]),
            Ok(Command::Run {
                home: cwd.join("h"),
                log_file: None,
                timing: Timing::default()
            })
        );
    }

    #[test]
    fn a_log_file_resolves_against_the_working_directory() {
        let cwd = std::env::current_dir().unwrap();
        assert_eq!(
            parsed(&["--log-file", "logs/launcher.log", "--home", "/h"]),
            Ok(Command::Run {
                home: std::path::absolute("/h").unwrap(),
                log_file: Some(cwd.join("logs/launcher.log")),
                timing: Timing::default()
            })
        );
    }

    #[test]
    fn dot_and_dot_dot_in_the_home_resolve_against_its_text() {
        for (given, home) in [
            ("/a/b/../c/./d/", "/a/c/d"),
            ("/a/link/..", "/a"),
            ("/../..", "/"),
        ] {
            for mode in [&[][..], &["stage", "f"], &["status"]] {
                let args = [mode, &["--home", given]].concat();
                assert_eq!(
                    home_of(parsed(&args).unwrap()),
                    std::path::absolute(home).unwrap(),
                    "{args:?}"
                );
            }
        }
    }

    #[test]
    fn timing_flags_take_milliseconds() {
        let args = parsed(&[
            "--ready-timeout-ms",
            "1",
            "--backoff-ms",
            "2",
            "--backoff-max-ms",
            "3",
            "--stable-ms",
            "4",
            "--stop-grace-ms",
            "5",
            "--home",
            "/h",
        ])
        .unwrap();
        let ms = Duration::from_millis;
        assert_eq!(
            args,
            Command::Run {
                home: std::path::absolute("/h").unwrap(),
                log_file: None,
                timing: Timing {
                    ready_timeout: ms(1),
                    backoff_base: ms(2),
                    backoff_max: ms(3),
                    stable_after: ms(4),
                    stop_grace: ms(5),
                }
            }
        );
    }

    #[test]
    fn stage_takes_a_release_relative_to_the_working_directory_and_its_own_timing_flags() {
        let cwd = std::env::current_dir().unwrap();
        let ms = Duration::from_millis;
        assert_eq!(
            parsed(&["stage", "--home", "/h", "build/release"]),
            Ok(Command::Stage(Stage {
                home: std::path::absolute("/h").unwrap(),
                release: cwd.join("build/release"),
                self_check_timeout: Duration::from_secs(30),
                lock_wait: Duration::from_secs(10),
                stage_wait: Duration::from_secs(if cfg!(windows) { 70 } else { 40 }),
            }))
        );
        assert_eq!(
            parsed(&[
                "stage",
                "/f",
                "--self-check-timeout-ms",
                "1",
                "--lock-timeout-ms",
                "2",
                "--stage-lock-timeout-ms",
                "3",
                "--home",
                "/h",
            ]),
            Ok(Command::Stage(Stage {
                home: std::path::absolute("/h").unwrap(),
                release: std::path::absolute("/f").unwrap(),
                self_check_timeout: ms(1),
                lock_wait: ms(2),
                stage_wait: ms(3),
            }))
        );
        assert_eq!(
            parsed(&["status", "--home", "/h"]),
            Ok(Command::Status {
                home: std::path::absolute("/h").unwrap()
            })
        );
    }

    #[test]
    fn usage_errors_name_the_argument() {
        let cases: [(&[&str], &str); 17] = [
            (&[], "missing required option '--home'"),
            (&["--home"], "option '--home' requires an argument"),
            (&["--home", ""], "option '--home' requires an argument"),
            (
                &["--home", "--verbose"],
                "option '--home' requires an argument",
            ),
            (
                &["--home", "/a", "--backoff-ms", "-1"],
                "option '--backoff-ms' requires an argument",
            ),
            (
                &["--home", "/a", "--home", "/b"],
                "option '--home' cannot be given twice",
            ),
            (&["--home", "/a", "--verbose"], "unknown option '--verbose'"),
            (&["--home", "/a", "daemon"], "unexpected argument 'daemon'"),
            (
                &["--home", "/a", "stage", "/f"],
                "unexpected argument 'stage'",
            ),
            (
                &["--home", "/a", "--backoff-ms", "soon"],
                "option '--backoff-ms' takes milliseconds, not 'soon'",
            ),
            (
                &["stage", "--home", "/a"],
                "missing required argument '<release>'",
            ),
            (&["stage", "/f"], "missing required option '--home'"),
            (
                &["stage", "--home", "/a", "/f", "/g"],
                "unexpected argument '/g'",
            ),
            (
                &["stage", "--home", "/a", "--stable-ms", "1", "/f"],
                "unknown option '--stable-ms'",
            ),
            (
                &["status", "--home", "/a", "/f"],
                "unexpected argument '/f'",
            ),
            (
                &["--home", "/a", "--log-file", "/l", "--log-file", "/m"],
                "option '--log-file' cannot be given twice",
            ),
            (
                &["status", "--home", "/a", "--log-file", "/l"],
                "unknown option '--log-file'",
            ),
        ];
        for (args, error) in cases {
            assert_eq!(parsed(args), Err(error.into()), "{args:?}");
        }
    }
}
