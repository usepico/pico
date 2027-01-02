use std::path::{Component, Path, PathBuf};

use crate::launch_json::Version;

pub struct Home {
    root: PathBuf,
}

impl Home {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn state(&self) -> PathBuf {
        self.root.join("state")
    }

    pub fn lock(&self) -> PathBuf {
        self.state().join("launcher.lock")
    }

    pub fn launch_json(&self) -> PathBuf {
        self.state().join("launch.json")
    }

    pub fn launcher_json(&self) -> PathBuf {
        self.state().join("launcher.json")
    }

    pub fn launch_json_lock(&self) -> PathBuf {
        self.state().join("launch.json.lock")
    }

    pub fn stage_lock(&self) -> PathBuf {
        self.state().join("stage.lock")
    }

    pub fn launch_log(&self) -> PathBuf {
        self.state().join("launch.log")
    }

    pub fn start_refused(&self) -> PathBuf {
        self.state().join("start-refused.json")
    }

    pub fn failed_starts(&self) -> PathBuf {
        self.state().join("failed-starts.json")
    }

    pub fn rollback(&self) -> PathBuf {
        self.state().join("rolled-back.json")
    }

    pub fn versions(&self) -> PathBuf {
        self.root.join("versions")
    }

    pub fn version(&self, version: &Version) -> PathBuf {
        self.versions().join(version.as_str())
    }
}

// The runtime resolves `..` against the path's text, not through symlinks, so its callers must too.
pub fn lexically_normal(path: PathBuf) -> PathBuf {
    let mut normal = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                normal.pop();
            }
            other => normal.push(other),
        }
    }
    normal
}
