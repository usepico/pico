use std::{
    env,
    ffi::{OsStr, OsString},
    fs, io,
    path::{Path, PathBuf},
    process::{Command, ExitCode},
};

use pico_launcher::{
    exit,
    home::{self, Home},
    status,
};

#[cfg(unix)]
const USER_DIR: &str = "HOME";
#[cfg(windows)]
const USER_DIR: &str = "USERPROFILE";

const LAUNCHER: &str = if cfg!(windows) {
    "pico-launcher.exe"
} else {
    "pico-launcher"
};

struct Failure {
    code: u8,
    message: String,
}

impl Failure {
    fn new(code: u8, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

fn main() -> ExitCode {
    let failure = match prepare(env::args_os().skip(1)) {
        Ok((runtime, command)) => run(&runtime, command),
        Err(failure) => failure,
    };
    eprintln!("pico: {}", failure.message);
    ExitCode::from(failure.code)
}

fn prepare(args: impl Iterator<Item = OsString>) -> Result<(PathBuf, Command), Failure> {
    let (home_option, rest) = split_home(args).map_err(|error| Failure::new(exit::USAGE, error))?;
    let home = Home::new(resolve_home(home_option)?);
    let state = status::status(&home)
        .map_err(|error| Failure::new(error.exit_code(), error.to_string()))?
        .state;
    let version = state.running.or(state.current).ok_or_else(|| {
        Failure::new(
            exit::CONFIG,
            format!("no version is installed in {}", home.root().display()),
        )
    })?;
    let runtime = home.runtime(&version);
    match fs::metadata(&runtime) {
        Ok(_) => {}
        Err(error)
            if matches!(
                error.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
            ) =>
        {
            return Err(Failure::new(
                exit::CONFIG,
                format!(
                    "version '{version}' is not installed in {}: {} does not exist",
                    home.root().display(),
                    runtime.display()
                ),
            ));
        }
        Err(error) => return Err(failed(&runtime, error)),
    }
    let mut command = Command::new(&runtime);
    command.arg("--home").arg(home.root()).args(rest);
    match launcher() {
        Some(launcher) => command.env("PICO_LAUNCHER", launcher),
        None => command.env_remove("PICO_LAUNCHER"),
    };
    let default = default_home().and_then(|home| std::path::absolute(home).ok());
    if default.map(home::lexically_normal).as_deref() == Some(home.root()) {
        command.env("PICO_DEFAULT_HOME", "1");
    } else {
        command.env_remove("PICO_DEFAULT_HOME");
    }
    Ok((runtime, command))
}

fn split_home(
    mut args: impl Iterator<Item = OsString>,
) -> Result<(Option<OsString>, Vec<OsString>), String> {
    let mut home = None;
    let mut rest = Vec::new();
    while let Some(arg) = args.next() {
        if arg == "--" {
            rest.push(arg);
            rest.extend(args);
            break;
        }
        let attached = arg.as_encoded_bytes().strip_prefix(b"--home=");
        if arg != "--home" && attached.is_none() {
            rest.push(arg);
            continue;
        }
        if home.is_some() {
            return Err("option '--home' cannot be given twice".into());
        }
        let value = match attached {
            // SAFETY: the bytes come from an OsStr and are split right after the ASCII "=".
            Some(value) => unsafe { OsStr::from_encoded_bytes_unchecked(value) }.to_owned(),
            None => args
                .next()
                .filter(|value| !value.as_encoded_bytes().starts_with(b"-"))
                .unwrap_or_default(),
        };
        if value.is_empty() {
            return Err("option '--home' requires an argument".into());
        }
        home = Some(value);
    }
    Ok((home, rest))
}

fn set(name: &str) -> Option<OsString> {
    env::var_os(name).filter(|value| !value.is_empty())
}

fn default_home() -> Option<PathBuf> {
    set(USER_DIR).map(|dir| Path::new(&dir).join(".pico-next"))
}

fn launcher() -> Option<PathBuf> {
    let pico = env::current_exe().ok()?;
    let pico = fs::canonicalize(&pico).unwrap_or(pico);
    Some(pico.parent()?.join(LAUNCHER))
}

fn resolve_home(option: Option<OsString>) -> Result<PathBuf, Failure> {
    let home = option
        .or_else(|| set("PICO_HOME"))
        .map(PathBuf::from)
        .or_else(default_home)
        .ok_or_else(|| {
            Failure::new(
                exit::CONFIG,
                "could not find a home: pass --home <dir> or set PICO_HOME",
            )
        })?;
    std::path::absolute(&home)
        .map(home::lexically_normal)
        .map_err(|error| Failure::new(exit::FAILURE, format!("{}: {error}", home.display())))
}

fn failed(runtime: &Path, error: io::Error) -> Failure {
    Failure::new(
        exit::FAILURE,
        format!("could not execute {}: {error}", runtime.display()),
    )
}

#[cfg(unix)]
fn run(runtime: &Path, mut command: Command) -> Failure {
    use std::os::unix::process::CommandExt;
    failed(runtime, command.exec())
}

// The console sends Ctrl-C to every process attached to it, so the runtime gets it too; pico
// ignores it and exits only with the runtime, as rustup's proxies do.
#[cfg(windows)]
fn run(runtime: &Path, mut command: Command) -> Failure {
    use windows_sys::{Win32::System::Console::SetConsoleCtrlHandler, core::BOOL};

    unsafe extern "system" fn ignore(_: u32) -> BOOL {
        1
    }

    // SAFETY: ignore touches no state.
    if unsafe { SetConsoleCtrlHandler(Some(ignore), 1) } == 0 {
        return failed(runtime, io::Error::last_os_error());
    }
    match command.status() {
        Ok(status) => std::process::exit(status.code().unwrap_or(exit::FAILURE.into())),
        Err(error) => failed(runtime, error),
    }
}
