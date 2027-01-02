use std::{
    io::{self, BufRead, BufReader, Read, Write},
    path::Path,
    process::{Child, ChildStdin, ExitStatus, Stdio},
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
        mpsc::{self, Receiver, Sender, SyncSender},
    },
    time::{Duration, Instant},
};

use crate::{
    failure::{Reader, Tail},
    launcher::Event,
    release, signals,
};

pub use platform::contain;

const READY_LINE: &[u8] = b"pico-daemon ready";
const READ_BYTES: u64 = 64 * 1024;
const WRITE_BYTES: usize = 1024;
const DRAIN_IDLE: Duration = Duration::from_secs(1);
const NOTES_QUEUED: usize = 64;

pub struct Output {
    notes: Notes,
    progress: Receiver<()>,
}

// What a thread other than the launcher's own writes notes with.
#[derive(Clone)]
pub struct Notes {
    open: Arc<AtomicUsize>,
    moved: SyncSender<()>,
    queue: SyncSender<(Forwarder, String)>,
}

struct Forwarder {
    open: Arc<AtomicUsize>,
    moved: SyncSender<()>,
}

impl Output {
    pub fn new() -> Self {
        let (moved, progress) = mpsc::sync_channel(1);
        let (queue, queued) = mpsc::sync_channel::<(Forwarder, String)>(NOTES_QUEUED);
        signals::spawn(move || {
            for (forwarder, note) in queued {
                forwarder.write(io::stderr().lock(), note.as_bytes());
            }
        });
        Self {
            notes: Notes {
                open: Arc::new(AtomicUsize::new(0)),
                moved,
                queue,
            },
            progress,
        }
    }

    pub fn notes(&self) -> Notes {
        self.notes.clone()
    }

    pub fn note(&self, line: String) {
        self.notes.note(line);
    }

    fn forwarder(&self) -> Forwarder {
        self.notes.forwarder()
    }

    // A grandchild that inherited a daemon's stdout or stderr can hold them open for good.
    pub fn drain(&self, limit: Duration) {
        let deadline = Instant::now() + limit;
        while self.notes.open.load(Ordering::SeqCst) > 0 {
            let idle = DRAIN_IDLE.min(deadline.saturating_duration_since(Instant::now()));
            if self.progress.recv_timeout(idle).is_err() {
                return;
            }
        }
    }
}

impl Notes {
    // Nobody may be reading the launcher's stderr; a note must never hold up supervision.
    pub fn note(&self, line: String) {
        let _ = self.queue.try_send((self.forwarder(), line + "\n"));
    }

    fn forwarder(&self) -> Forwarder {
        self.open.fetch_add(1, Ordering::SeqCst);
        Forwarder {
            open: Arc::clone(&self.open),
            moved: self.moved.clone(),
        }
    }
}

impl Forwarder {
    fn moved(&self) {
        let _ = self.moved.try_send(());
    }

    fn write(&self, mut out: impl Write, piece: &[u8]) {
        self.moved();
        for slice in piece.chunks(WRITE_BYTES) {
            if out.write_all(slice).and_then(|()| out.flush()).is_err() {
                return;
            }
            self.moved();
        }
    }
}

impl Drop for Forwarder {
    fn drop(&mut self) {
        self.open.fetch_sub(1, Ordering::SeqCst);
        self.moved();
    }
}

pub struct Daemon {
    child: Child,
    stdin: Option<ChildStdin>,
    tail: Arc<Tail>,
}

impl Daemon {
    pub fn spawn(
        release: &Path,
        home: &Path,
        launch: u64,
        events: &Sender<Event>,
        output: &Output,
        restricted: bool,
    ) -> io::Result<Self> {
        let mut command = release::command(release, home);
        command.arg("daemon");
        if restricted {
            command.arg("--restricted");
        }
        let mut child = command
            .env("PICO_LAUNCHER_PID", std::process::id().to_string())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        if let Err(error) = platform::contain(&child) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(error);
        }
        let stdin = child.stdin.take();
        let tail = Arc::new(Tail::new(2));
        if let Some(stdout) = child.stdout.take() {
            let events = events.clone();
            let forwarder = output.forwarder();
            let reader = Reader(Arc::clone(&tail));
            signals::spawn(move || {
                let mut ready = false;
                forward(stdout, |piece, line_start| {
                    if line_start && !ready && is_ready_line(piece) {
                        ready = true;
                        let _ = events.send(Event::Ready {
                            launch,
                            at: Instant::now(),
                        });
                    }
                    reader.0.push(piece, line_start);
                    forwarder.write(io::stdout().lock(), piece);
                });
            });
        } else {
            tail.reader_done();
        }
        if let Some(stderr) = child.stderr.take() {
            let forwarder = output.forwarder();
            let reader = Reader(Arc::clone(&tail));
            signals::spawn(move || {
                forward(stderr, |piece, line_start| {
                    reader.0.push(piece, line_start);
                    forwarder.write(io::stderr().lock(), piece)
                });
            });
        } else {
            tail.reader_done();
        }
        let wait = platform::exit_waiter(&child);
        let events = events.clone();
        signals::spawn(move || {
            wait();
            let _ = events.send(Event::Exited {
                launch,
                at: Instant::now(),
            });
        });
        Ok(Self { child, stdin, tail })
    }

    pub fn tail(&self) -> Arc<Tail> {
        Arc::clone(&self.tail)
    }

    pub fn pid(&self) -> u32 {
        self.child.id()
    }

    pub fn terminate(&mut self) {
        platform::terminate(&self.child, &mut self.stdin);
    }

    pub fn kill(&mut self) {
        let _ = self.child.kill();
    }

    pub fn reap(mut self) -> io::Result<ExitStatus> {
        self.child.wait()
    }
}

fn is_ready_line(piece: &[u8]) -> bool {
    piece
        .strip_suffix(b"\n")
        .map(|line| line.strip_suffix(b"\r").unwrap_or(line))
        == Some(READY_LINE)
}

fn forward(pipe: impl Read, mut on_piece: impl FnMut(&[u8], bool)) {
    let mut reader = BufReader::new(pipe);
    let mut piece = Vec::new();
    let mut line_start = true;
    while (&mut reader)
        .take(READ_BYTES)
        .read_until(b'\n', &mut piece)
        .is_ok_and(|read| read > 0)
    {
        on_piece(&piece, line_start);
        line_start = piece.ends_with(b"\n");
        piece.clear();
    }
}

#[cfg(unix)]
mod platform {
    use std::{
        io::{self, ErrorKind},
        process::{Child, ChildStdin},
        thread,
        time::Duration,
    };

    const STOPPED_POLL: Duration = Duration::from_millis(100);

    pub fn contain(_child: &Child) -> io::Result<()> {
        Ok(())
    }

    pub fn exit_waiter(child: &Child) -> impl FnOnce() + Send + 'static {
        let pid = child.id();
        move || {
            loop {
                block_until_exit_or_failure(pid);
                if exited(pid) {
                    return;
                }
                thread::sleep(STOPPED_POLL);
            }
        }
    }

    // waitid reports a stopped child as well on macOS, and WNOWAIT reports the stop again at once.
    // It is the only judge of an exit, since it returns only once the child is ready to be reaped.
    fn exited(pid: u32) -> bool {
        loop {
            // SAFETY: siginfo_t is plain data that waitid fills in.
            let mut info: libc::siginfo_t = unsafe { std::mem::zeroed() };
            // SAFETY: WNOWAIT leaves the child unreaped, so its pid stays ours until
            // Daemon::reap waits on it.
            let waited =
                unsafe { libc::waitid(libc::P_PID, pid, &mut info, libc::WEXITED | libc::WNOWAIT) };
            if waited == 0 {
                return info.si_code != libc::CLD_STOPPED;
            }
            if io::Error::last_os_error().kind() != ErrorKind::Interrupted {
                return true;
            }
        }
    }

    #[cfg(not(target_os = "macos"))]
    fn block_until_exit_or_failure(_pid: u32) {}

    // Only a kqueue blocks through a stop, so waitid is not polled while the daemon is stopped.
    // Any outcome ends the wait, and waitid then judges it.
    #[cfg(target_os = "macos")]
    fn block_until_exit_or_failure(pid: u32) {
        use std::os::fd::{AsRawFd, FromRawFd, OwnedFd};

        // SAFETY: kqueue takes no arguments.
        let raw = unsafe { libc::kqueue() };
        if raw < 0 {
            return;
        }
        // SAFETY: raw is a descriptor kqueue just returned and nothing else owns.
        let queue = unsafe { OwnedFd::from_raw_fd(raw) };
        // SAFETY: kevent is plain data.
        let mut change: libc::kevent = unsafe { std::mem::zeroed() };
        change.ident = pid as libc::uintptr_t;
        change.filter = libc::EVFILT_PROC;
        change.flags = libc::EV_ADD | libc::EV_ONESHOT;
        change.fflags = libc::NOTE_EXIT;
        // SAFETY: kevent is plain data that kevent fills in.
        let mut event: libc::kevent = unsafe { std::mem::zeroed() };
        // SAFETY: change and event outlive the call, and a null timeout blocks until an event.
        unsafe {
            libc::kevent(
                queue.as_raw_fd(),
                &change,
                1,
                &mut event,
                1,
                std::ptr::null(),
            );
        }
    }

    pub fn terminate(child: &Child, _stdin: &mut Option<ChildStdin>) {
        if let Ok(pid) = libc::pid_t::try_from(child.id()) {
            // SAFETY: the child is unreaped until Daemon::reap, so the pid cannot name another process.
            unsafe {
                libc::kill(pid, libc::SIGTERM);
            }
        }
    }
}

#[cfg(windows)]
mod platform {
    use std::{
        io,
        os::windows::io::AsRawHandle,
        process::{Child, ChildStdin},
        sync::OnceLock,
    };

    use windows_sys::Win32::{
        Foundation::{CloseHandle, HANDLE},
        System::{
            JobObjects::{
                AssignProcessToJobObject, CreateJobObjectW, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
                JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
                SetInformationJobObject,
            },
            Threading::{INFINITE, WaitForSingleObject},
        },
    };

    static JOB: OnceLock<usize> = OnceLock::new();

    fn create_job() -> io::Result<HANDLE> {
        // SAFETY: a null name and null security attributes create an anonymous job.
        let job = unsafe { CreateJobObjectW(std::ptr::null(), std::ptr::null()) };
        if job.is_null() {
            return Err(io::Error::last_os_error());
        }
        // SAFETY: the struct is plain data; zero is "no limit" for every field.
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = unsafe { std::mem::zeroed() };
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        // SAFETY: info outlives the call and the size matches its type.
        let set = unsafe {
            SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                (&raw const info).cast(),
                u32::try_from(size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>())
                    .unwrap_or(u32::MAX),
            )
        };
        if set == 0 {
            let error = io::Error::last_os_error();
            // SAFETY: job is the open handle created above and nothing else holds it.
            unsafe { CloseHandle(job) };
            return Err(error);
        }
        Ok(job)
    }

    // The job handle stays open for the launcher's life; Windows closes it when the launcher dies,
    // and kill-on-close then takes the daemon down with it.
    pub fn contain(child: &Child) -> io::Result<()> {
        let job = match JOB.get() {
            Some(job) => *job as HANDLE,
            None => {
                let job = create_job()?;
                *JOB.get_or_init(|| job as usize) as HANDLE
            }
        };
        // SAFETY: both handles are open: the job for the process's life, the child's until reap.
        if unsafe { AssignProcessToJobObject(job, child.as_raw_handle()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }

    pub fn exit_waiter(child: &Child) -> impl FnOnce() + Send + 'static {
        let handle = child.as_raw_handle() as usize;
        move || {
            // SAFETY: Daemon keeps the Child, and so this handle, open until the launcher reaps it,
            // which happens only after this wait returns.
            unsafe {
                WaitForSingleObject(handle as HANDLE, INFINITE);
            }
        }
    }

    pub fn terminate(_child: &Child, stdin: &mut Option<ChildStdin>) {
        stdin.take();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_exact_ready_line_counts() {
        for piece in ["pico-daemon ready\n", "pico-daemon ready\r\n"] {
            assert!(is_ready_line(piece.as_bytes()), "{piece:?}");
        }
        for piece in [
            "pico-daemon ready",
            "pico-daemon ready now\n",
            " pico-daemon ready\n",
            "pico-daemon booting\n",
        ] {
            assert!(!is_ready_line(piece.as_bytes()), "{piece:?}");
        }
    }

    fn pieces(output: &str) -> Vec<(String, bool)> {
        let mut seen = Vec::new();
        forward(output.as_bytes(), |piece, line_start| {
            seen.push((String::from_utf8_lossy(piece).into_owned(), line_start));
        });
        seen
    }

    #[test]
    fn a_piece_knows_whether_it_starts_a_line() {
        let long = "x".repeat(usize::try_from(READ_BYTES).unwrap());
        let output = format!("{long}pico-daemon ready\npico-daemon ready\ntail");
        assert_eq!(
            pieces(&output),
            [
                (long, true),
                ("pico-daemon ready\n".to_owned(), false),
                ("pico-daemon ready\n".to_owned(), true),
                ("tail".to_owned(), true),
            ]
        );
    }

    #[test]
    fn a_forwarder_writes_the_whole_piece() {
        let output = Output::new();
        let piece = "y".repeat(WRITE_BYTES * 3 + 5);
        let mut out = Vec::new();
        output.forwarder().write(&mut out, piece.as_bytes());
        assert_eq!(out, piece.as_bytes());
    }
}
