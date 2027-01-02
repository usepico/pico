use std::{fs::OpenOptions, path::Path};

pub fn append_output_to(path: &Path) -> Result<(), String> {
    private_options()
        .create(true)
        .append(true)
        .open(path)
        .and_then(platform::redirect)
        .map_err(|error| format!("{}: {error}", path.display()))
}

// The log holds what the daemon printed, like the records do, so it is owner-only from creation.
#[cfg(unix)]
fn private_options() -> OpenOptions {
    let mut options = OpenOptions::new();
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    options
}

#[cfg(not(unix))]
fn private_options() -> OpenOptions {
    OpenOptions::new()
}

#[cfg(unix)]
mod platform {
    use std::{fs::File, io, os::fd::AsRawFd};

    pub fn redirect(file: File) -> io::Result<()> {
        for target in [libc::STDOUT_FILENO, libc::STDERR_FILENO] {
            if unsafe { libc::dup2(file.as_raw_fd(), target) } == -1 {
                return Err(io::Error::last_os_error());
            }
        }
        Ok(())
    }
}

#[cfg(windows)]
mod platform {
    use std::{fs::File, io, os::windows::io::IntoRawHandle};

    use windows_sys::Win32::{
        Foundation::{CloseHandle, INVALID_HANDLE_VALUE},
        System::Console::{GetStdHandle, STD_ERROR_HANDLE, STD_OUTPUT_HANDLE, SetStdHandle},
    };

    // Rust's stdout and stderr look the standard handles up on each write, so they follow SetStdHandle.
    // SetStdHandle leaves the replaced handles open, so they are closed here, as dup2 does on Unix.
    pub fn redirect(file: File) -> io::Result<()> {
        let handle = file.into_raw_handle();
        let mut replaced = Vec::new();
        for target in [STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
            let old = unsafe { GetStdHandle(target) };
            if unsafe { SetStdHandle(target, handle) } == 0 {
                return Err(io::Error::last_os_error());
            }
            if !old.is_null() && old != INVALID_HANDLE_VALUE && !replaced.contains(&old) {
                replaced.push(old);
            }
        }
        for old in replaced {
            unsafe { CloseHandle(old) };
        }
        Ok(())
    }
}
