use std::{
    ffi::OsString,
    path::{Component, PathBuf},
    time::Duration,
};

use crate::policy::Timing;

pub const USAGE: &str = "usage: pico-launcher --home <dir>";

#[derive(Debug, PartialEq)]
pub struct Args {
    pub home: PathBuf,
    pub timing: Timing,
}

// The *-ms flags are for tests and stay out of USAGE.
pub fn parse(args: impl IntoIterator<Item = OsString>) -> Result<Args, String> {
    let mut home = None;
    let mut timing = Timing::default();
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        let flag = arg.to_string_lossy().into_owned();
        let slot = match flag.as_str() {
            "--home" if home.is_some() => {
                return Err("option '--home' cannot be given twice".into());
            }
            "--home" => None,
            "--ready-timeout-ms" => Some(&mut timing.ready_timeout),
            "--backoff-ms" => Some(&mut timing.backoff_base),
            "--backoff-max-ms" => Some(&mut timing.backoff_max),
            "--stable-ms" => Some(&mut timing.stable_after),
            "--stop-grace-ms" => Some(&mut timing.stop_grace),
            other if other.starts_with('-') => return Err(format!("unknown option '{other}'")),
            other => return Err(format!("unexpected argument '{other}'")),
        };
        let value = args
            .next()
            .filter(|value| !value.is_empty() && !value.as_encoded_bytes().starts_with(b"-"))
            .ok_or_else(|| format!("option '{flag}' requires an argument"))?;
        match slot {
            None => {
                let path = std::path::absolute(&value).map_err(|error| {
                    format!("option '--home' {}: {error}", value.to_string_lossy())
                })?;
                home = Some(lexically_normal(path));
            }
            Some(slot) => {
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
    Ok(Args { home, timing })
}

// The runtime resolves `..` against the path's text, not through symlinks, so the launcher must too.
fn lexically_normal(path: PathBuf) -> PathBuf {
    let mut normal = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                normal.pop();
            }
            other => normal.push(other),
        }
    }
    normal
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(args: &[&str]) -> Result<Args, String> {
        parse(args.iter().map(OsString::from))
    }

    #[test]
    fn a_relative_home_resolves_against_the_working_directory() {
        let cwd = std::env::current_dir().unwrap();
        assert_eq!(
            parsed(&["--home", "h"]),
            Ok(Args {
                home: cwd.join("h"),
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
            assert_eq!(
                parsed(&["--home", given]).unwrap().home,
                std::path::absolute(home).unwrap()
            );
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
            args.timing,
            Timing {
                ready_timeout: ms(1),
                backoff_base: ms(2),
                backoff_max: ms(3),
                stable_after: ms(4),
                stop_grace: ms(5),
            }
        );
    }

    #[test]
    fn usage_errors_name_the_argument() {
        let cases: [(&[&str], &str); 9] = [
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
                &["--home", "/a", "--backoff-ms", "soon"],
                "option '--backoff-ms' takes milliseconds, not 'soon'",
            ),
        ];
        for (args, error) in cases {
            assert_eq!(parsed(args), Err(error.into()), "{args:?}");
        }
    }
}
