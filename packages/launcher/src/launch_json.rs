use std::{
    fmt,
    fs::{self, File},
    io::{self, Write},
    path::{Path, PathBuf},
    time::Duration,
};

use serde_json::Value;

use crate::{exit, home::Home, lock};

pub const LOCK_WAIT: Duration = Duration::from_secs(10);

// Case-insensitive file systems (macOS, Windows) map names that differ only in case to one
// directory, so such names are one version.
#[derive(Clone, Debug)]
pub struct Version(String);

impl PartialEq for Version {
    fn eq(&self, other: &Self) -> bool {
        self.0.eq_ignore_ascii_case(&other.0)
    }
}

impl Version {
    pub fn parse(name: &str) -> Option<Self> {
        is_version_name(name).then(|| Self(name.to_owned()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for Version {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Staged {
    pub version: Version,
    pub attempts: u32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct State {
    pub current: Option<Version>,
    pub previous: Option<Version>,
    pub staged: Option<Staged>,
    pub running: Option<Version>,
}

impl State {
    pub fn holds(&self, version: &Version) -> bool {
        [&self.current, &self.previous, &self.running]
            .into_iter()
            .flatten()
            .chain(self.staged.as_ref().map(|staged| &staged.version))
            .any(|held| held == version)
    }

    pub fn json_fields(&self) -> String {
        let name = |version: &Option<Version>| {
            version
                .as_ref()
                .map_or(Value::Null, |version| Value::from(version.as_str()))
        };
        let staged = self.staged.as_ref().map_or("null".to_owned(), |staged| {
            format!(
                r#"{{"version":{},"attempts":{}}}"#,
                Value::from(staged.version.as_str()),
                staged.attempts
            )
        });
        format!(
            r#""current":{},"previous":{},"staged":{staged},"running":{}"#,
            name(&self.current),
            name(&self.previous),
            name(&self.running)
        )
    }
}

#[derive(Debug)]
pub enum Error {
    Invalid(String),
    Locked(String),
    Io(String),
}

impl Error {
    pub fn exit_code(&self) -> u8 {
        match self {
            Self::Invalid(_) => exit::CONFIG,
            Self::Locked(_) => exit::LOCKED,
            Self::Io(_) => exit::FAILURE,
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Invalid(message) | Self::Locked(message) | Self::Io(message) => {
                f.write_str(message)
            }
        }
    }
}

pub fn io_error(path: &Path) -> impl FnOnce(io::Error) -> Error {
    move |error| Error::Io(format!("{}: {error}", path.display()))
}

pub fn read(home: &Home) -> Result<Option<State>, Error> {
    let file = home.launch_json();
    let text = match fs::read(&file) {
        Ok(text) => text,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(Error::Invalid(format!("{}: {error}", file.display()))),
    };
    parse(&text)
        .map(Some)
        .map_err(|why| Error::Invalid(format!("{}: {why}", file.display())))
}

fn parse(text: &[u8]) -> Result<State, String> {
    let value: Value = serde_json::from_slice(text).map_err(|error| error.to_string())?;
    let Value::Object(fields) = value else {
        return Err(format!("{value} is not an object"));
    };
    let name = |key: &str, value: Option<&Value>| match value {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(name)) if is_version_name(name) => Ok(Some(Version(name.clone()))),
        Some(other) => Err(format!("{key} {other} is not a version name")),
    };
    let staged = match fields.get("staged") {
        None | Some(Value::Null) => None,
        Some(Value::Object(staged)) => Some(Staged {
            version: name("staged.version", staged.get("version"))?
                .ok_or("staged has no version")?,
            attempts: staged
                .get("attempts")
                .and_then(Value::as_u64)
                .and_then(|attempts| u32::try_from(attempts).ok())
                .ok_or_else(|| {
                    format!(
                        "staged.attempts {} is not a count",
                        staged.get("attempts").unwrap_or(&Value::Null)
                    )
                })?,
        }),
        Some(other) => return Err(format!("staged {other} is not an object")),
    };
    Ok(State {
        current: name("current", fields.get("current"))?,
        previous: name("previous", fields.get("previous"))?,
        staged,
        running: name("running", fields.get("running"))?,
    })
}

pub struct Lock {
    _file: File,
    json: PathBuf,
}

pub fn lock(home: &Home, wait: Duration) -> Result<Lock, Error> {
    let path = home.launch_json_lock();
    match lock::exclusive(&path, wait) {
        Ok(Some(file)) => Ok(Lock {
            _file: file,
            json: home.launch_json(),
        }),
        Ok(None) => Err(Error::Locked(format!(
            "{} is still locked after {}",
            path.display(),
            humantime::format_duration(wait)
        ))),
        Err(error) => Err(io_error(&path)(error)),
    }
}

impl Lock {
    pub fn write(&self, state: &State) -> Result<(), Error> {
        let temp = self.json.with_extension("json.tmp");
        let mut file = File::create(&temp).map_err(io_error(&temp))?;
        file.write_all(format!("{{{}}}\n", state.json_fields()).as_bytes())
            .and_then(|()| file.sync_all())
            .map_err(io_error(&temp))?;
        fs::rename(&temp, &self.json).map_err(io_error(&self.json))
    }
}

fn is_version_name(name: &str) -> bool {
    !matches!(name, "" | "." | "..")
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._+-".contains(&byte))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_version_name_is_one_plain_path_component() {
        for name in ["v1", "0.3.1", "0.3.1-beta.2", "1.0.0+build_7", "..v", "v.."] {
            assert!(is_version_name(name), "{name}");
        }
        for name in [
            "",
            ".",
            "..",
            "a/b",
            "../v1",
            "a\\b",
            "/v1",
            "C:evil",
            "v1\nevent=exit",
            "v 1",
            "v=1",
        ] {
            assert!(!is_version_name(name), "{name}");
        }
    }

    fn version(name: &str) -> Version {
        Version::parse(name).unwrap()
    }

    #[test]
    fn a_state_reads_back_what_it_writes() {
        let state = State {
            current: Some(version("a4f1fe64a847")),
            previous: Some(version("c9b1b34aaaaa")),
            staged: Some(Staged {
                version: version("0123456789ab"),
                attempts: 1,
            }),
            running: Some(version("0123456789ab")),
        };
        let text = format!("{{{}}}", state.json_fields());
        assert_eq!(
            text,
            r#"{"current":"a4f1fe64a847","previous":"c9b1b34aaaaa","staged":{"version":"0123456789ab","attempts":1},"running":"0123456789ab"}"#
        );
        assert_eq!(parse(text.as_bytes()), Ok(state));
        assert_eq!(
            format!("{{{}}}", State::default().json_fields()),
            r#"{"current":null,"previous":null,"staged":null,"running":null}"#
        );
    }

    #[test]
    fn a_missing_slot_is_empty_and_a_malformed_one_is_named() {
        assert_eq!(
            parse(br#"{"current":"v1"}"#),
            Ok(State {
                current: Some(version("v1")),
                ..State::default()
            })
        );
        for (text, why) in [
            ("[]", "[] is not an object"),
            (
                r#"{"previous":"../v0"}"#,
                r#"previous "../v0" is not a version name"#,
            ),
            (r#"{"running":7}"#, "running 7 is not a version name"),
            (r#"{"staged":"v2"}"#, r#"staged "v2" is not an object"#),
            (r#"{"staged":{"attempts":0}}"#, "staged has no version"),
            (
                r#"{"staged":{"version":"v2","attempts":-1}}"#,
                "staged.attempts -1 is not a count",
            ),
            (
                r#"{"staged":{"version":"v2"}}"#,
                "staged.attempts null is not a count",
            ),
        ] {
            assert_eq!(parse(text.as_bytes()), Err(why.to_owned()), "{text}");
        }
    }
}
