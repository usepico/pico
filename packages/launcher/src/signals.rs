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
    spawn(move || {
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

// Every thread the running launcher starts goes through here. The kernel may run a signal handler
// on any thread that does not block the signal, and the main thread must run on_stop before its
// next user code, or it can see the daemon's exit while STOP_REQUESTED is still false. The mask is
// set in the parent because a mask set inside the new thread leaves a window at its start.
pub fn spawn(f: impl FnOnce() + Send + 'static) -> std::thread::JoinHandle<()> {
    #[cfg(unix)]
    // SAFETY: the sets are plain data that the libc calls fill in, and pthread_sigmask only
    // changes the calling thread's mask.
    unsafe {
        let mut stops: libc::sigset_t = std::mem::zeroed();
        let mut before: libc::sigset_t = std::mem::zeroed();
        libc::sigemptyset(&mut stops);
        libc::sigaddset(&mut stops, libc::SIGTERM);
        libc::sigaddset(&mut stops, libc::SIGINT);
        libc::pthread_sigmask(libc::SIG_BLOCK, &stops, &mut before);
        let handle = std::thread::spawn(f);
        libc::pthread_sigmask(libc::SIG_SETMASK, &before, std::ptr::null_mut());
        handle
    }
    #[cfg(not(unix))]
    std::thread::spawn(f)
}

#[cfg(all(test, unix))]
mod tests {
    use std::sync::mpsc;

    use super::*;

    fn stops_blocked_here() -> [bool; 2] {
        // SAFETY: with a null set, pthread_sigmask only reads the calling thread's mask into `now`.
        unsafe {
            let mut now: libc::sigset_t = std::mem::zeroed();
            libc::pthread_sigmask(libc::SIG_BLOCK, std::ptr::null(), &mut now);
            [libc::SIGTERM, libc::SIGINT].map(|signal| libc::sigismember(&now, signal) == 1)
        }
    }

    #[test]
    fn a_spawned_thread_blocks_both_stops_and_the_caller_keeps_its_mask() {
        let before = stops_blocked_here();
        let (sender, seen) = mpsc::channel();
        spawn(move || sender.send(stops_blocked_here()).unwrap());
        assert_eq!(seen.recv().unwrap(), [true, true]);
        assert_eq!(stops_blocked_here(), before);
    }
}
