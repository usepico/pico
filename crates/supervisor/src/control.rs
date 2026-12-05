use std::{
    io::{self, BufRead, BufReader, Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    path::PathBuf,
    sync::{Arc, mpsc},
    time::Duration,
};

use serde_json::{Value, json};

use crate::{files::write_private_atomic, home::Home};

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
}

pub type Deliver = Arc<dyn Fn(Command, mpsc::Sender<Reply>) + Send + Sync>;

const IO_TIMEOUT: Duration = Duration::from_secs(5);
const REPLY_TIMEOUT: Duration = Duration::from_secs(10);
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
    )?;
    let shared = Arc::new(token.clone());
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let token = Arc::clone(&shared);
            let deliver = Arc::clone(&deliver);
            std::thread::spawn(move || handle(stream, &token, &deliver));
        }
    });
    Ok(Control {
        port,
        token,
        file: home.control_file(),
    })
}

fn handle(mut stream: TcpStream, token: &str, deliver: &Deliver) {
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
    let reply = match read_request(&stream) {
        Ok(request) => route(&request, token, deliver),
        Err(message) => Reply::error(400, &message),
    };
    let body = reply.body.to_string();
    let _ = write!(
        stream,
        "HTTP/1.1 {} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        reply.status,
        reason(reply.status),
        body.len()
    );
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

fn read_request(stream: &TcpStream) -> Result<Request, String> {
    let mut reader = BufReader::new(stream.take((MAX_HEAD + MAX_BODY) as u64));
    let mut head = Vec::new();
    loop {
        let before = head.len();
        reader
            .read_until(b'\n', &mut head)
            .map_err(|error| error.to_string())?;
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
        .map_err(|error| error.to_string())?;
    Ok(request)
}

fn route(request: &Request, token: &str, deliver: &Deliver) -> Reply {
    if request.header("origin").is_some() {
        return Reply::error(403, "browser requests are refused");
    }
    let presented = request
        .header("authorization")
        .and_then(|value| value.strip_prefix("Bearer "));
    if !presented
        .is_some_and(|presented| same_secret(presented.trim().as_bytes(), token.as_bytes()))
    {
        return Reply::error(401, "present the token from the supervisor's control.json");
    }
    let command = match (request.method.as_str(), request.path.as_str()) {
        ("GET", "/status") => Command::Status,
        ("POST", "/restart") => Command::Restart,
        _ => return Reply::error(404, "routes: GET /status, POST /restart"),
    };
    let (tx, rx) = mpsc::channel();
    deliver(command, tx);
    rx.recv_timeout(REPLY_TIMEOUT)
        .unwrap_or_else(|_| Reply::error(503, "the supervisor did not answer in time"))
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
