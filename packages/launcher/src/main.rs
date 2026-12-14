mod args;
mod daemon;
mod exit;
mod home;
mod launch_json;
mod launch_log;
mod launcher;
mod lock;
mod policy;
mod signals;
mod stage;
mod status;
mod versions;

use std::process::ExitCode;

use args::Command;

fn main() -> ExitCode {
    let code = match args::parse(std::env::args_os().skip(1)) {
        Ok(Command::Run { home, timing }) => launcher::run(home, timing),
        Ok(Command::Stage(stage)) => stage::run(stage),
        Ok(Command::Status { home }) => status::run(home),
        Err(error) => {
            eprintln!("pico-launcher: {error}\n{}", args::USAGE);
            exit::USAGE
        }
    };
    ExitCode::from(code)
}
