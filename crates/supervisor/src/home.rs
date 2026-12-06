use std::{
    io,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
};

pub struct Home {
    root: PathBuf,
}

impl Home {
    pub fn new(root: PathBuf) -> io::Result<Self> {
        Ok(Self {
            root: std::path::absolute(root)?,
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn supervisor_dir(&self) -> PathBuf {
        self.root.join("state").join("supervisor")
    }

    pub fn lock_file(&self) -> PathBuf {
        self.supervisor_dir().join("supervisor.lock")
    }

    pub fn control_file(&self) -> PathBuf {
        self.supervisor_dir().join("control.json")
    }

    pub fn boots_log(&self) -> PathBuf {
        self.supervisor_dir().join("boots.log")
    }

    pub fn daemon_log(&self) -> PathBuf {
        self.supervisor_dir().join("daemon.log")
    }

    pub fn create_supervisor_dir(&self) -> io::Result<()> {
        let dir = self.supervisor_dir();
        std::fs::create_dir_all(&dir)?;
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700))
    }
}
