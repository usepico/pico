use std::{fs, io};

use serde_json::Value;

use crate::home::Home;

pub fn current_version(home: &Home) -> Result<String, String> {
    let file = home.launch_json();
    let not_installed = |why: &str| {
        format!(
            "no version is installed in {}: {} {why}",
            home.root().display(),
            file.display()
        )
    };
    let text = match fs::read(&file) {
        Ok(text) => text,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Err(not_installed("does not exist"));
        }
        Err(error) => return Err(format!("{}: {error}", file.display())),
    };
    let state: Value =
        serde_json::from_slice(&text).map_err(|error| format!("{}: {error}", file.display()))?;
    match state.get("current") {
        None | Some(Value::Null) => Err(not_installed("names no current version")),
        Some(Value::String(version)) if is_version_name(version) => Ok(version.clone()),
        Some(other) => Err(format!(
            "{}: current {other} is not a version name",
            file.display()
        )),
    }
}

fn is_version_name(name: &str) -> bool {
    !matches!(name, "" | "." | "..")
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._+-".contains(&byte))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_version_name_is_one_plain_path_component() {
        for name in ["v1", "0.3.1", "0.3.1-beta.2", "1.0.0+build_7", "..v", "v.."] {
            assert!(is_version_name(name), "{name}");
        }
        for name in [
            "",
            ".",
            "..",
            "a/b",
            "../v1",
            "a\\b",
            "/v1",
            "C:evil",
            "v1\nevent=exit",
            "v 1",
            "v=1",
        ] {
            assert!(!is_version_name(name), "{name}");
        }
    }
}
