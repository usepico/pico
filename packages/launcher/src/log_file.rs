use std::{fs::OpenOptions, path::Path};

pub fn append_output_to(path: &Path) -> Result<(), String> {
    OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .and_then(platform::redirect)
        .map_err(|error| format!("{}: {error}", path.display()))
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

    use windows_sys::Win32::System::Console::{STD_ERROR_HANDLE, STD_OUTPUT_HANDLE, SetStdHandle};

    // Rust's stdout and stderr look the standard handles up on each write, so they follow SetStdHandle.
    pub fn redirect(file: File) -> io::Result<()> {
        let handle = file.into_raw_handle();
        for target in [STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
            if unsafe { SetStdHandle(target, handle) } == 0 {
                return Err(io::Error::last_os_error());
            }
        }
        Ok(())
    }
}
