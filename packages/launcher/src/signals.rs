use std::{
    io,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::Sender,
    },
};

use crate::launcher::Event;

static STOP_REQUESTED: AtomicBool = AtomicBool::new(false);

pub fn stop_requested() -> bool {
    STOP_REQUESTED.load(Ordering::SeqCst)
}

#[cfg(unix)]
pub fn forward_stops(events: Sender<Event>) -> io::Result<()> {
    use std::{io::Read, os::fd::IntoRawFd, sync::atomic::AtomicI32};

    static WAKE: AtomicI32 = AtomicI32::new(-1);

    extern "C" fn on_stop(_: libc::c_int) {
        STOP_REQUESTED.store(true, Ordering::SeqCst);
        let byte = 0u8;
        // SAFETY: write(2) is async-signal-safe and byte outlives the call.
        unsafe {
            libc::write(WAKE.load(Ordering::SeqCst), (&raw const byte).cast(), 1);
        }
    }

    let (mut reader, writer) = io::pipe()?;
    WAKE.store(writer.into_raw_fd(), Ordering::SeqCst);
    for signal in [libc::SIGTERM, libc::SIGINT] {
        // SAFETY: on_stop only stores an atomic and calls write(2), which are async-signal-safe.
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

    use windows_sys::{
        Win32::System::Console::{
            CTRL_CLOSE_EVENT, CTRL_LOGOFF_EVENT, CTRL_SHUTDOWN_EVENT, SetConsoleCtrlHandler,
        },
        core::BOOL,
    };

    static STOPS: OnceLock<Sender<Event>> = OnceLock::new();

    unsafe extern "system" fn on_ctrl(ctrl: u32) -> BOOL {
        STOP_REQUESTED.store(true, Ordering::SeqCst);
        if let Some(stops) = STOPS.get() {
            let _ = stops.send(Event::Stop);
        }
        // Windows ends the process when the handler returns from these events, so the handler
        // waits for the launcher's own exit, which Windows cuts off at its shutdown timeout.
        if matches!(
            ctrl,
            CTRL_CLOSE_EVENT | CTRL_LOGOFF_EVENT | CTRL_SHUTDOWN_EVENT
        ) {
            loop {
                std::thread::park();
            }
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
