use std::{
    io::{self, BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, Shutdown, TcpListener, TcpStream},
    path::PathBuf,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
        mpsc,
    },
    time::{Duration, Instant},
};

use serde_json::{Value, json};

use crate::{
    files::{PathContext, write_private_atomic},
    home::Home,
};

pub enum Command {
    Status,
    Restart,
}

pub struct Reply {
    pub status: u16,
    pub body: Value,
}

impl Reply {
    pub fn ok(body: Value) -> Self {
        Self { status: 200, body }
    }

    pub fn accepted(body: Value) -> Self {
        Self { status: 202, body }
    }

    fn error(status: u16, message: &str) -> Self {
        Self {
            status,
            body: json!({ "error": message }),
        }
    }

    fn stopping() -> Self {
        Self {
            status: 503,
            body: json!({ "error": "the supervisor is stopping", "reason": "stopping" }),
        }
    }
}

pub struct Responder {
    reply: mpsc::Sender<Reply>,
    client_closed: mpsc::Receiver<()>,
}

impl Responder {
    pub fn send(self, reply: Reply) {
        let _ = self.reply.send(reply);
    }

    pub fn send_watched(self, reply: Reply) -> Handoff {
        let _ = self.reply.send(reply);
        Handoff(self.client_closed)
    }
}

#[cfg(test)]
impl Responder {
    pub fn closed_client() -> Self {
        let (reply, _) = mpsc::channel();
        let (_, client_closed) = mpsc::channel();
        Self {
            reply,
            client_closed,
        }
    }
}

pub struct Handoff(mpsc::Receiver<()>);

impl Handoff {
    pub fn done(&self) -> bool {
        !matches!(self.0.try_recv(), Err(mpsc::TryRecvError::Empty))
    }
}

pub type Deliver = Arc<dyn Fn(Command, Responder) + Send + Sync>;

const MAX_CONNECTIONS: usize = 8;
const REQUEST_DEADLINE: Duration = Duration::from_secs(2);
const WRITE_TIMEOUT: Duration = Duration::from_secs(5);
const REPLY_TIMEOUT: Duration = Duration::from_secs(10);
pub const HANDOFF_WAIT: Duration = Duration::from_secs(1);
const MAX_HEAD: usize = 16 * 1024;
const MAX_BODY: usize = 64 * 1024;

pub struct Control {
    pub port: u16,
    token: String,
    file: PathBuf,
}

impl Control {
    pub fn remove_file(&self) {
        let ours = std::fs::read(&self.file)
            .ok()
            .and_then(|text| serde_json::from_slice::<Value>(&text).ok())
            .is_some_and(|info| info["token"] == self.token.as_str());
        if ours {
            let _ = std::fs::remove_file(&self.file);
        }
    }
}

pub fn serve(home: &Home, deliver: Deliver) -> io::Result<Control> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let port = listener.local_addr()?.port();
    let token = random_token()?;
    let info = json!({ "port": port, "token": token, "pid": std::process::id() });
    write_private_atomic(
        &home.supervisor_dir(),
        "control.json",
        info.to_string().as_bytes(),
    )
    .context("write", &home.control_file())?;
    let shared = Arc::new(token.clone());
    let open = Arc::new(AtomicUsize::new(0));
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            if open.load(Ordering::SeqCst) >= MAX_CONNECTIONS {
                continue;
            }
            let slot = Slot::take(&open);
            let token = Arc::clone(&shared);
            let deliver = Arc::clone(&deliver);
            std::thread::spawn(move || {
                let _slot = slot;
                handle(stream, &token, &deliver);
            });
        }
    });
    Ok(Control {
        port,
        token,
        file: home.control_file(),
    })
}

struct Slot(Arc<AtomicUsize>);

impl Slot {
    fn take(open: &Arc<AtomicUsize>) -> Self {
        open.fetch_add(1, Ordering::SeqCst);
        Self(Arc::clone(open))
    }
}

impl Drop for Slot {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::SeqCst);
    }
}

struct Deadline<'a> {
    stream: &'a TcpStream,
    until: Instant,
}

impl Read for Deadline<'_> {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let left = self.until.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(io::ErrorKind::TimedOut.into());
        }
        self.stream.set_read_timeout(Some(left))?;
        (&mut &*self.stream).read(buf)
    }
}

fn handle(mut stream: TcpStream, token: &str, deliver: &Deliver) {
    let accepted = Instant::now();
    let _ = stream.set_write_timeout(Some(WRITE_TIMEOUT));
    let (reply, client_closed) = match read_request(&stream, accepted + REQUEST_DEADLINE) {
        Ok(request) => route(&request, token, deliver),
        Err(message) => (Reply::error(400, &message), None),
    };
    let body = reply.body.to_string();
    let _ = write!(
        stream,
        "HTTP/1.1 {} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        reply.status,
        reason(reply.status),
        body.len()
    );
    let _ = stream.shutdown(Shutdown::Write);
    let _ = io::copy(
        &mut Deadline {
            stream: &stream,
            until: Instant::now() + HANDOFF_WAIT,
        },
        &mut io::sink(),
    );
    if let Some(client_closed) = client_closed {
        let _ = client_closed.send(());
    }
}

struct Request {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
}

impl Request {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }
}

fn read_error(error: &io::Error) -> String {
    match error.kind() {
        io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock => format!(
            "the request did not arrive within {} ms",
            REQUEST_DEADLINE.as_millis()
        ),
        _ => error.to_string(),
    }
}

fn read_request(stream: &TcpStream, until: Instant) -> Result<Request, String> {
    let deadline = Deadline { stream, until };
    let mut reader = BufReader::new(deadline.take((MAX_HEAD + MAX_BODY) as u64));
    let mut head = Vec::new();
    loop {
        let before = head.len();
        reader
            .read_until(b'\n', &mut head)
            .map_err(|error| read_error(&error))?;
        if head.len() == before {
            return Err("the request ended before its headers".into());
        }
        if head.ends_with(b"\r\n\r\n") || head.ends_with(b"\n\n") {
            break;
        }
        if head.len() > MAX_HEAD {
            return Err("the request headers are too large".into());
        }
    }
    let head =
        String::from_utf8(head).map_err(|_| "the request headers are not UTF-8".to_string())?;
    let mut lines = head.lines();
    let mut start = lines.next().unwrap_or_default().split_whitespace();
    let (Some(method), Some(path)) = (start.next(), start.next()) else {
        return Err("malformed request line".into());
    };
    let headers: Vec<(String, String)> = lines
        .filter_map(|line| line.split_once(':'))
        .map(|(key, value)| (key.trim().to_owned(), value.trim().to_owned()))
        .collect();
    let request = Request {
        method: method.to_owned(),
        path: path.to_owned(),
        headers,
    };
    let length = request
        .header("content-length")
        .map(|value| {
            value
                .parse::<usize>()
                .map_err(|_| "bad content-length".to_string())
        })
        .transpose()?
        .unwrap_or(0);
    if length > MAX_BODY {
        return Err("the request body is too large".into());
    }
    let mut body = vec![0; length];
    reader
        .read_exact(&mut body)
        .map_err(|error| read_error(&error))?;
    Ok(request)
}

fn route(request: &Request, token: &str, deliver: &Deliver) -> (Reply, Option<mpsc::Sender<()>>) {
    let command = match command_of(request, token) {
        Ok(command) => command,
        Err(refused) => return (refused, None),
    };
    let (reply, replied) = mpsc::channel();
    let (closed, client_closed) = mpsc::channel();
    deliver(
        command,
        Responder {
            reply,
            client_closed,
        },
    );
    let reply = match replied.recv_timeout(REPLY_TIMEOUT) {
        Ok(reply) => reply,
        Err(mpsc::RecvTimeoutError::Disconnected) => Reply::stopping(),
        Err(mpsc::RecvTimeoutError::Timeout) => {
            Reply::error(503, "the supervisor did not answer in time")
        }
    };
    (reply, Some(closed))
}

fn command_of(request: &Request, token: &str) -> Result<Command, Reply> {
    if request.header("origin").is_some() {
        return Err(Reply::error(403, "browser requests are refused"));
    }
    let presented = request
        .header("authorization")
        .and_then(|value| value.strip_prefix("Bearer "));
    if !presented
        .is_some_and(|presented| same_secret(presented.trim().as_bytes(), token.as_bytes()))
    {
        return Err(Reply::error(
            401,
            "the token is missing or wrong; send the one in the supervisor's control.json",
        ));
    }
    match (request.method.as_str(), request.path.as_str()) {
        ("GET", "/status") => Ok(Command::Status),
        ("POST", "/restart") => Ok(Command::Restart),
        (method, path) => Err(Reply::error(
            404,
            &format!("no route {method} {path}; the routes are GET /status and POST /restart"),
        )),
    }
}

fn same_secret(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |diff, (x, y)| diff | (x ^ y)) == 0
}

fn reason(status: u16) -> &'static str {
    match status {
        200 => "OK",
        202 => "Accepted",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        _ => "Service Unavailable",
    }
}

fn random_token() -> io::Result<String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).map_err(|error| io::Error::other(error.to_string()))?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}
