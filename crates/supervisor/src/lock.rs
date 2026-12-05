use std::{
    fs::{File, TryLockError},
    io,
    path::Path,
};

pub struct InstanceLock {
    _file: File,
}

pub fn acquire(path: &Path) -> io::Result<Option<InstanceLock>> {
    let file = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)?;
    match file.try_lock() {
        Ok(()) => Ok(Some(InstanceLock { _file: file })),
        Err(TryLockError::WouldBlock) => Ok(None),
        Err(TryLockError::Error(error)) => Err(error),
    }
}
