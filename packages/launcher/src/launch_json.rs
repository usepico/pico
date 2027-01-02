use std::{
    fmt,
    fs::{self, File},
    io,
    path::{Path, PathBuf},
    time::Duration,
};

use serde_json::Value;

use crate::{
    exit,
    failure::{self, Failure},
    home::Home,
    lock, private_file,
};

pub const LOCK_WAIT: Duration = Duration::from_secs(10);

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Version(String);

impl Version {
    pub fn parse(name: &str) -> Result<Self, String> {
        match name_error(name) {
            None => Ok(Self(name.to_owned())),
            Some(why) => Err(why),
        }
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
    pub failures: Vec<Failure>,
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
            // install.sh reads the staged version with a text match on `"staged":{"version":"`,
            // so version stays first; a serde_json map would sort failures before it.
            format!(
                r#"{{"version":{},"failures":{}}}"#,
                Value::from(staged.version.as_str()),
                failure::list_json(&staged.failures)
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
        Some(Value::String(name)) => Version::parse(name)
            .map(Some)
            .map_err(|why| format!("{key} {name:?} is not a version name: {why}")),
        Some(other) => Err(format!("{key} {other} is not a version name")),
    };
    let staged = match fields.get("staged") {
        None | Some(Value::Null) => None,
        Some(Value::Object(staged)) => Some(Staged {
            version: name("staged.version", staged.get("version"))?
                .ok_or("staged has no version")?,
            failures: failure::list_from_json(staged.get("failures"))
                .map_err(|why| format!("staged.{why}"))?,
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
        Ok(None) => Err(locked(&path, wait)),
        Err(error) => Err(io_error(&path)(error)),
    }
}

pub fn reader_lock(home: &Home, wait: Duration) -> Result<Option<File>, Error> {
    let path = home.launch_json_lock();
    let Some(file) = lock::existing(&path).map_err(io_error(&path))? else {
        return Ok(None);
    };
    match lock::wait_for(file, wait) {
        Ok(Some(file)) => Ok(Some(file)),
        Ok(None) => Err(locked(&path, wait)),
        Err(error) => Err(io_error(&path)(error)),
    }
}

fn locked(path: &Path, wait: Duration) -> Error {
    Error::Locked(format!(
        "{} is still locked after {}",
        path.display(),
        humantime::format_duration(wait)
    ))
}

impl Lock {
    pub fn write(&self, state: &State) -> Result<(), Error> {
        private_file::write(&self.json, &format!("{{{}}}\n", state.json_fields()))
            .map_err(io_error(&self.json))
    }
}

const WINDOWS_DEVICES: [&str; 4] = ["con", "prn", "aux", "nul"];

// Windows strips a trailing '.' from a path segment and opens a device for a device name with any
// extension, so such names would share a directory with another name or with no directory at all.
fn name_error(name: &str) -> Option<String> {
    let stem = name.split('.').next().unwrap_or(name);
    let numbered_device = ["com", "lpt"].iter().any(|prefix| {
        stem.strip_prefix(prefix)
            .is_some_and(|digit| matches!(digit.as_bytes(), [b'0'..=b'9']))
    });
    if name.is_empty() {
        Some("it is empty".to_owned())
    } else if !name
        .bytes()
        .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || b"._+-".contains(&byte))
    {
        Some("it may use only a-z, 0-9, '.', '_', '+' and '-'".to_owned())
    } else if name.ends_with('.') {
        Some("it may not end with '.'".to_owned())
    } else if WINDOWS_DEVICES.contains(&stem) || numbered_device {
        Some(format!("{stem} is a Windows device name"))
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_version_name_maps_to_one_directory_on_every_platform() {
        for name in [
            "v1",
            "0.3.1",
            "0.3.1-beta.2",
            "1.0.0+build_7",
            "..v",
            "a4f1fe64a847-dirty",
            "console",
            "com10",
            "lpt",
            "nul-1",
            "auxv.1",
        ] {
            assert_eq!(name_error(name), None, "{name}");
        }
        let chars = "it may use only a-z, 0-9, '.', '_', '+' and '-'";
        for (name, why) in [
            ("", "it is empty"),
            ("a/b", chars),
            ("../v1", chars),
            ("a\\b", chars),
            ("/v1", chars),
            ("C:evil", chars),
            ("c:evil", chars),
            ("v1\nevent=exit", chars),
            ("v 1", chars),
            ("v=1", chars),
            ("V1", chars),
            ("a4F1", chars),
            (".", "it may not end with '.'"),
            ("..", "it may not end with '.'"),
            ("v1.", "it may not end with '.'"),
            ("v..", "it may not end with '.'"),
            ("con", "con is a Windows device name"),
            ("nul.1", "nul is a Windows device name"),
            ("aux.tar.gz", "aux is a Windows device name"),
            ("prn", "prn is a Windows device name"),
            ("com0", "com0 is a Windows device name"),
            ("lpt9.x", "lpt9 is a Windows device name"),
        ] {
            assert_eq!(name_error(name).as_deref(), Some(why), "{name:?}");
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
                failures: vec![Failure {
                    restricted: false,
                    at: "2027-01-01T00:00:00.000Z".to_owned(),
                    ended: "exited with code 79 before it was ready".to_owned(),
                    code: Some(79),
                    detail: failure::Detail::Problems(vec!["a is wrong".to_owned()]),
                }],
            }),
            running: Some(version("0123456789ab")),
        };
        let text = format!("{{{}}}", state.json_fields());
        assert_eq!(
            text,
            r#"{"current":"a4f1fe64a847","previous":"c9b1b34aaaaa","staged":{"version":"0123456789ab","failures":[{"at":"2027-01-01T00:00:00.000Z","code":79,"ended":"exited with code 79 before it was ready","problems":["a is wrong"],"restricted":false}]},"running":"0123456789ab"}"#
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
                r#"previous "../v0" is not a version name: it may use only a-z, 0-9, '.', '_', '+' and '-'"#,
            ),
            (r#"{"running":7}"#, "running 7 is not a version name"),
            (
                r#"{"current":"v1."}"#,
                r#"current "v1." is not a version name: it may not end with '.'"#,
            ),
            (r#"{"staged":"v2"}"#, r#"staged "v2" is not an object"#),
            (r#"{"staged":{"failures":[]}}"#, "staged has no version"),
            (
                r#"{"staged":{"version":"v2"}}"#,
                "staged.failures is missing",
            ),
            (
                r#"{"staged":{"version":"v2","failures":3}}"#,
                "staged.failures 3 is not a list",
            ),
            (
                r#"{"staged":{"version":"v2","failures":[{"restricted":false}]}}"#,
                "staged.failure has not exactly one of problems and lines",
            ),
        ] {
            assert_eq!(parse(text.as_bytes()), Err(why.to_owned()), "{text}");
        }
    }
}
