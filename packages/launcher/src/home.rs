use std::path::{Path, PathBuf};

const RUNTIME: &str = if cfg!(windows) {
    "pico-runtime.exe"
} else {
    "pico-runtime"
};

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

    pub fn launch_log(&self) -> PathBuf {
        self.state().join("launch.log")
    }

    pub fn runtime(&self, version: &str) -> PathBuf {
        self.root.join("versions").join(version).join(RUNTIME)
    }
}
