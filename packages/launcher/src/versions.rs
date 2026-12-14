use std::{fs, io};

use crate::{
    home::Home,
    launch_json::{State, Version},
};

// Windows refuses to delete a version a process still runs, so a failed delete is reported and
// skipped rather than failing the caller.
pub fn remove(home: &Home, version: &Version) -> Result<(), String> {
    let dir = home.version(version);
    match fs::remove_dir_all(&dir) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => {
            Err(format!("could not remove {}: {error}", dir.display()))
        }
        _ => Ok(()),
    }
}

pub fn sweep(home: &Home, keep: &State) -> Vec<String> {
    let Ok(entries) = fs::read_dir(home.versions()) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|entry| Version::parse(entry.file_name().to_str()?).ok())
        .filter(|version| !keep.holds(version))
        .filter_map(|version| remove(home, &version).err())
        .collect()
}
