use std::{fs, io};

use crate::{
    home::Home,
    launch_json::{State, Version},
};

// No version name holds a '~', so a directory on its way out cannot be taken for a release.
const REMOVED: char = '~';

// Renames each version no slot of keep names, which takes no time, so it runs under the lock of
// launch.json. Windows refuses the rename while a process runs the version; the error is reported
// and the version stays whole. finish_removals deletes the files.
pub fn retire(home: &Home, keep: &State) -> Vec<String> {
    directories(home)
        .into_iter()
        .filter_map(|name| Version::parse(&name).ok())
        .filter(|version| !keep.holds(version))
        .filter_map(|version| {
            let dir = home.version(&version);
            // An earlier removal of the same version may still be deleting its files.
            let removed = (1..)
                .map(|n| home.versions().join(format!("{version}{REMOVED}{n}")))
                .find(|path| !path.exists())?;
            fs::rename(&dir, removed)
                .err()
                .map(|error| format!("could not remove {}: {error}", dir.display()))
        })
        .collect()
}

// Deletes what retire renamed, also in a process that was killed since. It takes a second for a
// release, so it runs without the lock of launch.json.
pub fn finish_removals(home: &Home) -> Vec<String> {
    directories(home)
        .into_iter()
        .filter(|name| {
            name.split_once(REMOVED).is_some_and(|(version, n)| {
                Version::parse(version).is_ok() && n.parse::<u32>().is_ok()
            })
        })
        .filter_map(|name| {
            let dir = home.versions().join(name);
            fs::remove_dir_all(&dir)
                .err()
                .filter(|error| error.kind() != io::ErrorKind::NotFound)
                .map(|error| format!("could not remove {}: {error}", dir.display()))
        })
        .collect()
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
