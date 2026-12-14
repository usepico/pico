use std::path::PathBuf;

use crate::{exit, home::Home, launch_json, lock};

pub fn run(home: PathBuf) -> u8 {
    let home = Home::new(home);
    let mut state = match launch_json::read(&home) {
        Ok(state) => state.unwrap_or_default(),
        Err(error) => {
            eprintln!("pico-launcher: {error}");
            return error.exit_code();
        }
    };
    let launcher = match lock::held(&home.lock()) {
        Ok(held) => held,
        Err(error) => {
            eprintln!("pico-launcher: {}: {error}", home.lock().display());
            return exit::FAILURE;
        }
    };
    if !launcher {
        state.running = None;
    }
    println!("{{{},\"launcher\":{launcher}}}", state.json_fields());
    exit::OK
}
