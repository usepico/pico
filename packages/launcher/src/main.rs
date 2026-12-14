mod args;
mod daemon;
mod exit;
mod home;
mod launch_json;
mod launch_log;
mod launcher;
mod policy;
mod signals;

use std::process::ExitCode;

fn main() -> ExitCode {
    match args::parse(std::env::args_os().skip(1)) {
        Ok(args) => ExitCode::from(launcher::run(args)),
        Err(error) => {
            eprintln!("pico-launcher: {error}\n{}", args::USAGE);
            ExitCode::from(exit::USAGE)
        }
    }
}
