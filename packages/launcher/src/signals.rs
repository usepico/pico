use std::{io, sync::mpsc::Sender};

use crate::launcher::Event;

#[cfg(unix)]
pub fn forward_stops(events: Sender<Event>) -> io::Result<()> {
    use std::{
        io::Read,
        os::fd::IntoRawFd,
        sync::atomic::{AtomicI32, Ordering},
    };

    static WAKE: AtomicI32 = AtomicI32::new(-1);

    extern "C" fn on_stop(_: libc::c_int) {
        let byte = 0u8;
        // SAFETY: write(2) is async-signal-safe and byte outlives the call.
        unsafe {
            libc::write(WAKE.load(Ordering::SeqCst), (&raw const byte).cast(), 1);
        }
    }

    let (mut reader, writer) = io::pipe()?;
    WAKE.store(writer.into_raw_fd(), Ordering::SeqCst);
    for signal in [libc::SIGTERM, libc::SIGINT] {
        // SAFETY: on_stop only calls write(2), which is async-signal-safe.
        let previous = unsafe { libc::signal(signal, on_stop as *const () as libc::sighandler_t) };
        if previous == libc::SIG_ERR {
            return Err(io::Error::last_os_error());
        }
    }
    std::thread::spawn(move || {
        let mut byte = [0u8];
        loop {
            match reader.read(&mut byte) {
                Ok(1) if events.send(Event::Stop).is_ok() => {}
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                _ => return,
            }
        }
    });
    Ok(())
}

#[cfg(windows)]
pub fn forward_stops(events: Sender<Event>) -> io::Result<()> {
    use std::sync::OnceLock;

    use windows_sys::{Win32::System::Console::SetConsoleCtrlHandler, core::BOOL};

    static STOPS: OnceLock<Sender<Event>> = OnceLock::new();

    unsafe extern "system" fn on_ctrl(_: u32) -> BOOL {
        if let Some(stops) = STOPS.get() {
            let _ = stops.send(Event::Stop);
        }
        1
    }

    let _ = STOPS.set(events);
    // SAFETY: on_ctrl only sends on a channel, which is safe from the thread Windows runs it on.
    if unsafe { SetConsoleCtrlHandler(Some(on_ctrl), 1) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}
