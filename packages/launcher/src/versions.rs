use std::{fs, io, path::Path};

use crate::{
    home::Home,
    launch_json::{State, Version},
};

// No version name holds a '~', so a directory left half deleted cannot be taken for a release.
const REMOVED: &str = "~";

// The rename comes first, so a killed delete leaves a name the next sweep or stage finishes. Windows
// refuses it while a process runs the version; the error is reported and the version stays whole.
pub fn remove(home: &Home, version: &Version) -> Result<(), String> {
    let dir = home.version(version);
    let removed = home.versions().join(format!("{version}{REMOVED}"));
    match fs::rename(&dir, &removed) {
        Ok(()) => delete(&removed),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("could not remove {}: {error}", dir.display())),
    }
}

fn delete(dir: &Path) -> Result<(), String> {
    match fs::remove_dir_all(dir) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => {
            Err(format!("could not remove {}: {error}", dir.display()))
        }
        _ => Ok(()),
    }
}

fn directories(home: &Home) -> Vec<String> {
    let Ok(entries) = fs::read_dir(home.versions()) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter_map(|entry| entry.file_name().into_string().ok())
        .collect()
}

pub fn finish_removals(home: &Home) -> Vec<String> {
    directories(home)
        .into_iter()
        .filter(|name| {
            name.strip_suffix(REMOVED)
                .is_some_and(|version| Version::parse(version).is_ok())
        })
        .filter_map(|name| delete(&home.versions().join(name)).err())
        .collect()
}

pub fn sweep(home: &Home, keep: &State) -> Vec<String> {
    let mut errors = finish_removals(home);
    errors.extend(
        directories(home)
            .into_iter()
            .filter_map(|name| Version::parse(&name).ok())
            .filter(|version| !keep.holds(version))
            .filter_map(|version| remove(home, &version).err()),
    );
    errors
}
