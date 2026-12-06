use std::{
    ffi::OsString,
    io::{self, BufRead, BufReader, Read},
    path::Path,
    process::{Child, Command, ExitStatus, Stdio},
    sync::{Arc, Mutex, mpsc},
    time::{Duration, Instant},
};

use crate::{daemon_log::DaemonLog, tail::Tail};

const READY_PREFIX: &str = "pico-daemon ready ";
const BOOTING_PREFIX: &str = "pico-daemon booting ";
pub const CONFIG_EXIT_CODE: i32 = 78;

const TAIL_WAIT: Duration = Duration::from_millis(500);
const POLL: Duration = Duration::from_millis(50);
const PIECE_BYTES: usize = 64 * 1024;

pub enum Notice {
    Ready(String),
    Booting(String),
}

impl Notice {
    fn parse(piece: &str) -> Option<Self> {
        let line = piece.trim_end();
        if let Some(url) = line.strip_prefix(READY_PREFIX) {
            return Some(Self::Ready(url.trim().to_owned()));
        }
        line.strip_prefix(BOOTING_PREFIX)
            .map(|step| Self::Booting(step.to_owned()))
    }
}

pub struct Daemon {
    child: Child,
    stderr: Arc<Mutex<Tail>>,
    stderr_closed: mpsc::Receiver<()>,
}

impl Daemon {
    pub fn spawn(
        argv: &[OsString],
        home: &Path,
        log: &Arc<Mutex<DaemonLog>>,
        on_notice: impl Fn(Notice) + Send + 'static,
    ) -> io::Result<Self> {
        let (program, args) = argv
            .split_first()
            .ok_or_else(|| io::Error::other("the daemon's command is empty"))?;
        let mut child = Command::new(program)
            .args(args)
            .env("PICO_HOME", home)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()?;
        let stderr = Arc::new(Mutex::new(Tail::default()));
        let (closed, stderr_closed) = mpsc::channel();
        if let Some(stdout) = child.stdout.take() {
            let log = Arc::clone(log);
            std::thread::spawn(move || {
                each_piece(stdout, PIECE_BYTES, &log, |piece| {
                    if let Some(notice) = Notice::parse(piece) {
                        on_notice(notice);
                    }
                });
            });
        }
        if let Some(pipe) = child.stderr.take() {
            let log = Arc::clone(log);
            let tail = Arc::clone(&stderr);
            std::thread::spawn(move || {
                each_piece(pipe, PIECE_BYTES, &log, |piece| {
                    if let Ok(mut tail) = tail.lock() {
                        tail.push(piece);
                    }
                });
                let _ = closed.send(());
            });
        }
        Ok(Self {
            child,
            stderr,
            stderr_closed,
        })
    }

    pub fn pid(&self) -> u32 {
        self.child.id()
    }

    pub fn exited(&mut self) -> Option<io::Result<ExitStatus>> {
        self.child.try_wait().transpose()
    }

    pub fn terminate(&self) {
        signal(self.pid(), libc::SIGTERM);
    }

    pub fn kill(&mut self) {
        let _ = self.child.kill();
    }

    pub fn kill_and_reap(&mut self) -> io::Result<ExitStatus> {
        self.kill();
        self.child.wait()
    }

    pub fn stderr_tail(&self) -> String {
        let _ = self.stderr_closed.recv_timeout(TAIL_WAIT);
        self.stderr
            .lock()
            .map(|tail| tail.text())
            .unwrap_or_default()
    }

    pub fn stop_by(mut self, kill_at: Instant) -> String {
        loop {
            match self.child.try_wait() {
                Ok(Some(status)) => return describe(&status),
                Ok(None) if Instant::now() < kill_at => std::thread::sleep(POLL),
                Ok(None) => break,
                Err(error) => return error.to_string(),
            }
        }
        match self.kill_and_reap() {
            Ok(status) => format!("killed after the stop grace: {}", describe(&status)),
            Err(error) => error.to_string(),
        }
    }
}

fn each_piece(pipe: impl Read, cap: usize, log: &Mutex<DaemonLog>, mut on_piece: impl FnMut(&str)) {
    let mut reader = BufReader::new(pipe);
    let mut piece = Vec::new();
    while (&mut reader)
        .take(cap as u64)
        .read_until(b'\n', &mut piece)
        .is_ok_and(|read| read > 0)
    {
        if let Ok(mut log) = log.lock() {
            log.append(&piece);
        }
        on_piece(&String::from_utf8_lossy(&piece));
        piece.clear();
    }
}

fn signal(pid: u32, signal: libc::c_int) {
    if let Ok(pid) = libc::pid_t::try_from(pid) {
        // SAFETY: kill(2) only sends a signal to the child this supervisor spawned and has not reaped.
        unsafe {
            libc::kill(pid, signal);
        }
    }
}

pub fn describe(status: &ExitStatus) -> String {
    use std::os::unix::process::ExitStatusExt;
    match (status.code(), status.signal()) {
        (Some(code), _) => format!("exited with code {code}"),
        (None, Some(signal)) => match signal_name(signal) {
            Some(name) => format!("killed by signal {signal} ({name})"),
            None => format!("killed by signal {signal}"),
        },
        (None, None) => status.to_string(),
    }
}

fn signal_name(signal: libc::c_int) -> Option<&'static str> {
    Some(match signal {
        libc::SIGHUP => "SIGHUP",
        libc::SIGINT => "SIGINT",
        libc::SIGQUIT => "SIGQUIT",
        libc::SIGILL => "SIGILL",
        libc::SIGTRAP => "SIGTRAP",
        libc::SIGABRT => "SIGABRT",
        libc::SIGBUS => "SIGBUS",
        libc::SIGFPE => "SIGFPE",
        libc::SIGKILL => "SIGKILL",
        libc::SIGUSR1 => "SIGUSR1",
        libc::SIGSEGV => "SIGSEGV",
        libc::SIGUSR2 => "SIGUSR2",
        libc::SIGPIPE => "SIGPIPE",
        libc::SIGALRM => "SIGALRM",
        libc::SIGTERM => "SIGTERM",
        _ => return None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_reaches_the_log_and_its_reader_in_pieces_no_longer_than_the_cap() {
        let dir = std::env::temp_dir().join(format!(
            "pico-supervisor-daemon-pieces-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("daemon.log");
        let log = Mutex::new(DaemonLog::open(&path, 40).unwrap());
        let output = format!("short\n{}\nunterminated {}", "x".repeat(25), "y".repeat(12));
        let mut pieces = Vec::new();
        each_piece(output.as_bytes(), 10, &log, |piece| {
            pieces.push(piece.to_owned());
        });
        assert_eq!(
            pieces,
            [
                "short\n",
                "xxxxxxxxxx",
                "xxxxxxxxxx",
                "xxxxx\n",
                "unterminat",
                "ed yyyyyyy",
                "yyyyy"
            ]
        );
        let read = |path: &Path| std::fs::read_to_string(path).unwrap();
        assert_eq!(
            read(&dir.join("daemon.log.1")),
            format!("short\n{}\n", "x".repeat(25))
        );
        assert_eq!(read(&path), format!("unterminated {}", "y".repeat(12)));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
