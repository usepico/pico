#[cfg(not(unix))]
compile_error!("pico-supervisor runs on Unix only: it signals the daemon and handles SIGTERM");

mod bootlog;
mod control;
mod daemon;
mod daemon_log;
mod files;
mod home;
mod inbox;
mod lock;
mod policy;
mod shutdown;
mod supervisor;
mod tail;

use std::{ffi::OsString, path::PathBuf, process::ExitCode, time::Duration};

use crate::{home::Home, policy::Timing, supervisor::Options};

const USAGE: &str =
    "usage: pico-supervisor run --home DIR [timing flags] -- DAEMON_PROGRAM [ARGS...]

Runs the daemon command, relaunches it when it exits, and serves GET /status and POST /restart
on 127.0.0.1. The port and token are in DIR/state/supervisor/control.json.

Timing flags take milliseconds:
  --ready-timeout-ms  wait for the daemon's ready line (90000)
  --backoff-ms        the first relaunch delay after a failure (1000)
  --backoff-max-ms    the longest relaunch delay (60000)
  --stable-ms         uptime after which a crash starts the delays over (60000)
  --crash-window-ms   the window in which 3 failures are a crash loop (300000)
  --stop-grace-ms     wait after SIGTERM before SIGKILL (10000)

Exit codes: 0 stopped by SIGTERM or SIGINT; 1 another supervisor runs on the home, or the
supervisor could not start; 2 usage error.";

enum Parsed {
    Run(Options),
    Help,
}

fn main() -> ExitCode {
    let mut args = std::env::args_os().skip(1);
    let command = args
        .next()
        .map(|command| command.to_string_lossy().into_owned());
    match command.as_deref() {
        Some("run") => match parse_run(args.collect()) {
            Ok(Parsed::Run(options)) => supervisor::run(options),
            Ok(Parsed::Help) => help(),
            Err(error) => usage_error(&error),
        },
        Some("--help" | "-h") => help(),
        Some(other) => usage_error(&format!(
            "unknown command '{other}'; the only command is run"
        )),
        None => usage_error("no command; the only command is run"),
    }
}

fn help() -> ExitCode {
    println!("{USAGE}");
    ExitCode::SUCCESS
}

fn usage_error(error: &str) -> ExitCode {
    eprintln!("pico-supervisor: {error}\n\n{USAGE}");
    ExitCode::from(2)
}

fn parse_run(args: Vec<OsString>) -> Result<Parsed, String> {
    let mut home = None;
    let mut timing = Timing::default();
    let mut daemon_argv = Vec::new();
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        let flag = arg.to_string_lossy().into_owned();
        if flag == "--" {
            daemon_argv.extend(args.by_ref());
            break;
        }
        if flag == "--help" || flag == "-h" {
            return Ok(Parsed::Help);
        }
        let value = args
            .next()
            .ok_or_else(|| format!("'{flag}' needs a value"))?;
        let millis = || {
            value
                .to_string_lossy()
                .parse::<u64>()
                .map(Duration::from_millis)
                .map_err(|_| {
                    format!(
                        "'{flag}' value '{}' is not a number of milliseconds",
                        value.to_string_lossy()
                    )
                })
        };
        match flag.as_str() {
            "--home" => home = Some(PathBuf::from(&value)),
            "--ready-timeout-ms" => timing.ready_timeout = millis()?,
            "--backoff-ms" => timing.backoff_base = millis()?,
            "--backoff-max-ms" => timing.backoff_max = millis()?,
            "--stable-ms" => timing.stable_after = millis()?,
            "--crash-window-ms" => timing.crash_window = millis()?,
            "--stop-grace-ms" => timing.stop_grace = millis()?,
            _ => return Err(format!("unknown flag '{flag}'")),
        }
    }
    let home = home.ok_or("run needs --home DIR")?;
    if daemon_argv.is_empty() {
        return Err("run needs the daemon's command after --".into());
    }
    Ok(Parsed::Run(Options {
        home: Home::new(home).map_err(|error| error.to_string())?,
        timing,
        daemon_argv,
    }))
}
