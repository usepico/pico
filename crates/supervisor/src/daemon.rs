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
const PREFIXES: [&str; 2] = [READY_PREFIX, BOOTING_PREFIX];
pub const CONFIG_EXIT_CODE: i32 = 78;

const TAIL_WAIT: Duration = Duration::from_millis(500);
const POLL: Duration = Duration::from_millis(50);
const PIECE_BYTES: usize = 64 * 1024;

pub enum Notice {
    Ready(String),
    Booting(String),
}

fn earliest_prefix(bytes: &[u8]) -> Option<(usize, &'static str)> {
    PREFIXES
        .iter()
        .filter_map(|prefix| {
            bytes
                .windows(prefix.len())
                .position(|window| window == prefix.as_bytes())
                .map(|start| (start, *prefix))
        })
        .min()
}

#[derive(Default)]
struct StdoutLine {
    prefix: Option<&'static str>,
    kept: Vec<u8>,
}

impl StdoutLine {
    fn push(&mut self, piece: &[u8]) -> Option<Notice> {
        let ends = piece.ends_with(b"\n");
        let piece = piece.strip_suffix(b"\n").unwrap_or(piece);
        if self.prefix.is_some() {
            let room = PIECE_BYTES.saturating_sub(self.kept.len());
            self.kept.extend_from_slice(&piece[..room.min(piece.len())]);
        } else {
            self.kept.extend_from_slice(piece);
            if let Some((start, prefix)) = earliest_prefix(&self.kept) {
                self.kept.drain(..start + prefix.len());
                self.prefix = Some(prefix);
            } else {
                let longest = PREFIXES.map(str::len).into_iter().max().unwrap_or(1);
                self.kept
                    .drain(..self.kept.len().saturating_sub(longest - 1));
            }
        }
        if !ends {
            return None;
        }
        let text = String::from_utf8_lossy(&std::mem::take(&mut self.kept)).into_owned();
        Some(if self.prefix.take()? == READY_PREFIX {
            Notice::Ready(text.trim().to_owned())
        } else {
            Notice::Booting(text)
        })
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
        on_notice: impl Fn(Notice, Instant) + Send + 'static,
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
                let mut line = StdoutLine::default();
                each_piece(stdout, PIECE_BYTES, &log, |piece, at| {
                    if let Some(notice) = line.push(piece) {
                        on_notice(notice, at);
                    }
                });
            });
        }
        if let Some(pipe) = child.stderr.take() {
            let log = Arc::clone(log);
            let tail = Arc::clone(&stderr);
            std::thread::spawn(move || {
                each_piece(pipe, PIECE_BYTES, &log, |piece, _| {
                    if let Ok(mut tail) = tail.lock() {
                        tail.push(&String::from_utf8_lossy(piece));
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

fn each_piece(
    pipe: impl Read,
    cap: usize,
    log: &Mutex<DaemonLog>,
    mut on_piece: impl FnMut(&[u8], Instant),
) {
    let mut reader = BufReader::new(pipe);
    let mut piece = Vec::new();
    while (&mut reader)
        .take(cap as u64)
        .read_until(b'\n', &mut piece)
        .is_ok_and(|read| read > 0)
    {
        on_piece(&piece, Instant::now());
        if let Ok(mut log) = log.lock() {
            log.append(&piece);
        }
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

    fn temp_log(name: &str, rotate_at: u64) -> (std::path::PathBuf, Mutex<DaemonLog>) {
        let dir = std::env::temp_dir().join(format!(
            "pico-supervisor-daemon-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let log = Mutex::new(DaemonLog::open(&dir.join("daemon.log"), rotate_at).unwrap());
        (dir, log)
    }

    fn notices(name: &str, output: &[u8]) -> Vec<String> {
        let (dir, log) = temp_log(name, 10 * 1024 * 1024);
        let mut line = StdoutLine::default();
        let mut found = Vec::new();
        each_piece(output, PIECE_BYTES, &log, |piece, _| {
            match line.push(piece) {
                Some(Notice::Ready(url)) => found.push(format!("ready {url}")),
                Some(Notice::Booting(step)) => found.push(format!("booting {step}")),
                None => {}
            }
        });
        std::fs::remove_dir_all(dir).unwrap();
        found
    }

    #[test]
    fn output_reaches_the_log_and_its_reader_in_pieces_no_longer_than_the_cap() {
        let (dir, log) = temp_log("pieces", 40);
        let path = dir.join("daemon.log");
        let output = format!("short\n{}\nunterminated {}", "x".repeat(25), "y".repeat(12));
        let mut pieces = Vec::new();
        each_piece(output.as_bytes(), 10, &log, |piece, _| {
            pieces.push(String::from_utf8_lossy(piece).into_owned());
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

    #[test]
    fn a_notice_counts_where_it_starts_in_a_line_after_unterminated_output_of_any_length() {
        let joined = b"ordinary log without newlinepico-daemon booting step 2\n";
        assert_eq!(notices("joined", joined), ["booting step 2"]);
        let mut split = vec![b'x'; PIECE_BYTES - 5];
        split.extend_from_slice(b"pico-daemon booting step 3\nplain line\n");
        assert_eq!(notices("split", &split), ["booting step 3"]);
        let mut long = vec![b'x'; 3 * PIECE_BYTES + 7];
        long.extend_from_slice(b"pico-daemon ready ws://127.0.0.1:1/rpc\n");
        assert_eq!(notices("long", &long), ["ready ws://127.0.0.1:1/rpc"]);
    }

    #[test]
    fn a_step_longer_than_the_window_keeps_its_prefix_and_first_bytes_and_ignores_the_rest_of_its_line()
     {
        let id = format!("{}/x", "s".repeat(2 * PIECE_BYTES));
        let output = format!(
            "pico-daemon booting setting up {id} pico-daemon ready ws:fake\npico-daemon booting next\n"
        );
        let step = format!("setting up {id}");
        assert_eq!(
            notices("long-step", output.as_bytes()),
            [
                format!("booting {}", &step[..PIECE_BYTES]),
                "booting next".to_owned()
            ]
        );
    }

    #[test]
    fn a_step_keeps_its_trailing_space_and_a_ready_prefix_inside_it() {
        let output = b"pico-daemon booting importing plugin directory /h/hang \n\
            pico-daemon booting importing plugin directory /h/x pico-daemon ready ws:fake\n";
        assert_eq!(
            notices("step-text", output),
            [
                "booting importing plugin directory /h/hang ",
                "booting importing plugin directory /h/x pico-daemon ready ws:fake"
            ]
        );
    }
}
