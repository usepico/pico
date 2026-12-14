use std::path::PathBuf;

use crate::{
    exit,
    home::Home,
    launch_json::{self, Error, State},
    lock,
};

pub fn run(home: PathBuf) -> u8 {
    match status(&Home::new(home)) {
        Ok((state, launcher)) => {
            println!("{{{},\"launcher\":{launcher}}}", state.json_fields());
            exit::OK
        }
        Err(error) => {
            eprintln!("pico-launcher: {error}");
            error.exit_code()
        }
    }
}

pub fn status(home: &Home) -> Result<(State, bool), Error> {
    let launcher_held = || lock::held(&home.lock()).map_err(launch_json::io_error(&home.lock()));
    let json = home.launch_json();
    if !json.try_exists().map_err(launch_json::io_error(&json))? {
        return Ok((State::default(), launcher_held()?));
    }
    let _lock = launch_json::lock(home, launch_json::LOCK_WAIT)?;
    let mut state = launch_json::read(home)?.unwrap_or_default();
    let launcher = launcher_held()?;
    if !launcher {
        state.running = None;
    }
    Ok((state, launcher))
}
