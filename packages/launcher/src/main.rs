mod args;
mod daemon;
mod launch_log;
mod launcher;
mod log_file;
mod policy;
mod signals;
mod stage;
mod versions;

use std::process::ExitCode;

use args::Command;
use pico_launcher::{exit, failure, home, launch_json, lock, record, release, status};

fn main() -> ExitCode {
    let code = match args::parse(std::env::args_os().skip(1)) {
        Ok(Command::Run {
            home,
            log_file,
            timing,
        }) => match log_file
            .as_deref()
            .map_or(Ok(()), log_file::append_output_to)
        {
            Ok(()) => launcher::run(home, timing),
            Err(error) => {
                eprintln!("pico-launcher: {error}");
                exit::FAILURE
            }
        },
        Ok(Command::Stage(stage)) => stage::run(stage),
        Ok(Command::Status { home }) => status::run(home),
        Err(error) => {
            eprintln!("pico-launcher: {error}\n{}", args::USAGE);
            exit::USAGE
        }
    };
    ExitCode::from(code)
}
