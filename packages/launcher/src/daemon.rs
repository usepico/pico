use std::{
    io::{self, BufRead, BufReader, Read, Write},
    path::Path,
    process::{Child, ChildStdin, Command, ExitStatus, Stdio},
    sync::mpsc::{self, Receiver, Sender},
    thread,
    time::{Duration, Instant},
};

use crate::launcher::Event;

const READY_LINE: &[u8] = b"pico-daemon ready";
const PIECE_BYTES: u64 = 64 * 1024;
const DRAIN_LIMIT: Duration = Duration::from_secs(1);

pub struct Daemon {
    child: Child,
    stdin: Option<ChildStdin>,
    output_open: Receiver<()>,
}

impl Daemon {
    pub fn spawn(
        program: &Path,
        home: &Path,
        launch: u64,
        events: &Sender<Event>,
    ) -> io::Result<Self> {
        let mut child = Command::new(program)
            .arg("--home")
            .arg(home)
            .arg("daemon")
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
        let (forwarding, output_open) = mpsc::channel();
        if let Some(stdout) = child.stdout.take() {
            let events = events.clone();
            let forwarding = forwarding.clone();
            thread::spawn(move || {
                let _forwarding = forwarding;
                let mut ready = false;
                forward(stdout, io::stdout(), |line| {
                    if !ready && is_ready_line(line) {
                        ready = true;
                        let _ = events.send(Event::Ready {
                            launch,
                            at: Instant::now(),
                        });
                    }
                });
            });
        }
        if let Some(stderr) = child.stderr.take() {
            thread::spawn(move || {
                let _forwarding = forwarding;
                forward(stderr, io::stderr(), |_| {});
            });
        }
        let wait = platform::exit_waiter(&child);
        let events = events.clone();
        thread::spawn(move || {
            wait();
            let _ = events.send(Event::Exited { launch });
        });
        Ok(Self {
            child,
            stdin,
            output_open,
        })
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

    // A grandchild that inherited the daemon's stdout or stderr can hold them open for good.
    pub fn reap(mut self) -> io::Result<ExitStatus> {
        let status = self.child.wait();
        let _ = self.output_open.recv_timeout(DRAIN_LIMIT);
        status
    }
}

fn is_ready_line(piece: &[u8]) -> bool {
    piece
        .strip_suffix(b"\n")
        .map(|line| line.strip_suffix(b"\r").unwrap_or(line))
        == Some(READY_LINE)
}

fn forward(pipe: impl Read, out: impl Write, mut on_line: impl FnMut(&[u8])) {
    let mut reader = BufReader::new(pipe);
    let mut out = out;
    let mut piece = Vec::new();
    let mut line_start = true;
    while (&mut reader)
        .take(PIECE_BYTES)
        .read_until(b'\n', &mut piece)
        .is_ok_and(|read| read > 0)
    {
        if line_start {
            on_line(&piece);
        }
        line_start = piece.ends_with(b"\n");
        let _ = out.write_all(&piece).and_then(|()| out.flush());
        piece.clear();
    }
}

#[cfg(unix)]
mod platform {
    use std::{
        io::{self, ErrorKind},
        process::{Child, ChildStdin},
    };

    pub fn contain(_child: &Child) -> io::Result<()> {
        Ok(())
    }

    pub fn exit_waiter(child: &Child) -> impl FnOnce() + Send + 'static {
        let pid = child.id();
        move || loop {
            // SAFETY: siginfo_t is plain data that waitid fills in.
            let mut info: libc::siginfo_t = unsafe { std::mem::zeroed() };
            // SAFETY: WNOWAIT leaves the child unreaped, so its pid stays ours until
            // Daemon::reap waits on it.
            let waited =
                unsafe { libc::waitid(libc::P_PID, pid, &mut info, libc::WEXITED | libc::WNOWAIT) };
            if waited == 0 || io::Error::last_os_error().kind() != ErrorKind::Interrupted {
                return;
            }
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

    #[test]
    fn only_pieces_that_start_a_line_are_seen() {
        let long = "x".repeat(usize::try_from(PIECE_BYTES).unwrap());
        let output = format!("{long}pico-daemon ready\npico-daemon ready\n");
        let mut seen = Vec::new();
        let mut out = Vec::new();
        forward(output.as_bytes(), &mut out, |piece| {
            seen.push(String::from_utf8_lossy(piece).into_owned());
        });
        assert_eq!(out, output.as_bytes());
        assert_eq!(seen, [long, "pico-daemon ready\n".to_owned()]);
    }

    #[test]
    fn output_is_forwarded_whole_and_each_piece_seen_once() {
        let output = "one\npico-daemon ready\ntail without newline";
        let mut seen = Vec::new();
        let mut out = Vec::new();
        forward(output.as_bytes(), &mut out, |piece| {
            seen.push(String::from_utf8_lossy(piece).into_owned());
        });
        assert_eq!(out, output.as_bytes());
        assert_eq!(
            seen,
            ["one\n", "pico-daemon ready\n", "tail without newline"]
        );
    }
}
