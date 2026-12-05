use std::{
    ffi::OsString,
    fs::File,
    io::{self, BufRead, BufReader, Read, Write},
    path::Path,
    process::{Child, Command, ExitStatus, Stdio},
    sync::{Arc, Mutex, mpsc},
    time::{Duration, Instant},
};

use crate::tail::Tail;

pub const READY_PREFIX: &str = "pico-daemon ready ";
pub const CONFIG_EXIT_CODE: i32 = 78;

const LOG_ROTATE_BYTES: u64 = 10 * 1024 * 1024;
const TAIL_WAIT: Duration = Duration::from_millis(500);
const POLL: Duration = Duration::from_millis(50);

pub struct Daemon {
    child: Child,
    stderr: Arc<Mutex<Tail>>,
    stderr_closed: mpsc::Receiver<()>,
}

impl Daemon {
    pub fn spawn(
        argv: &[OsString],
        home: &Path,
        log: &Path,
        on_ready: impl Fn(String) + Send + 'static,
    ) -> io::Result<Self> {
        let (program, args) = argv
            .split_first()
            .ok_or_else(|| io::Error::other("the daemon's command is empty"))?;
        rotate(log);
        let log = File::options().create(true).append(true).open(log)?;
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
            let log = log.try_clone()?;
            std::thread::spawn(move || {
                each_line(stdout, log, |line| {
                    if let Some(url) = line.trim_end().strip_prefix(READY_PREFIX) {
                        on_ready(url.trim().to_owned());
                    }
                });
            });
        }
        if let Some(pipe) = child.stderr.take() {
            let tail = Arc::clone(&stderr);
            std::thread::spawn(move || {
                each_line(pipe, log, |line| {
                    if let Ok(mut tail) = tail.lock() {
                        tail.push(line);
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

    pub fn stop(mut self, grace: Duration) -> String {
        self.terminate();
        let deadline = Instant::now() + grace;
        while Instant::now() < deadline {
            match self.child.try_wait() {
                Ok(Some(status)) => return describe(&status),
                Ok(None) => std::thread::sleep(POLL),
                Err(error) => return error.to_string(),
            }
        }
        match self.kill_and_reap() {
            Ok(status) => format!("killed after the stop grace ({})", describe(&status)),
            Err(error) => error.to_string(),
        }
    }
}

fn each_line(pipe: impl Read, mut log: File, mut on_line: impl FnMut(&str)) {
    let mut reader = BufReader::new(pipe);
    let mut line = Vec::new();
    while reader
        .read_until(b'\n', &mut line)
        .is_ok_and(|read| read > 0)
    {
        let _ = log.write_all(&line);
        on_line(&String::from_utf8_lossy(&line));
        line.clear();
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
        (Some(code), _) => format!("exit code {code}"),
        (None, Some(signal)) => format!("killed by signal {signal}"),
        (None, None) => status.to_string(),
    }
}

fn rotate(log: &Path) {
    if std::fs::metadata(log).is_ok_and(|meta| meta.len() > LOG_ROTATE_BYTES) {
        let _ = std::fs::rename(log, log.with_extension("log.1"));
    }
}
