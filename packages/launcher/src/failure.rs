use std::{
    collections::VecDeque,
    fs,
    sync::{Arc, Condvar, Mutex},
    time::{Duration, Instant, SystemTime},
};

use serde_json::{Value, json};

use crate::{home::Home, launch_json::Version, private_file};

const LINES_KEPT: usize = 20;
const LINE_CHARS: usize = 300;

#[derive(Clone, Debug, PartialEq)]
pub enum Detail {
    Problems(Vec<String>),
    Lines(Vec<String>),
}

// A start that ended by itself before it had run long enough to count as good.
#[derive(Clone, Debug, PartialEq)]
pub struct Failure {
    pub restricted: bool,
    pub at: String,
    pub ended: String,
    pub code: Option<i32>,
    pub detail: Detail,
}

#[derive(Debug, PartialEq)]
pub enum Start {
    Normal,
    Restricted,
    Exhausted,
}

pub const REFUSED: i32 = 79;

// The next start follows from the starts that failed since pico last ran well or was asked to restart.
pub fn next_start(failures: &[Failure]) -> Start {
    match failures.last() {
        None => Start::Normal,
        Some(last) if last.restricted => Start::Exhausted,
        Some(last) if last.code == Some(REFUSED) || failures.len() >= 2 => Start::Restricted,
        Some(_) => Start::Normal,
    }
}

pub fn now() -> String {
    humantime::format_rfc3339_millis(SystemTime::now()).to_string()
}

pub fn short(text: &str) -> String {
    let mut chars = text.trim_end().chars();
    let kept: String = chars.by_ref().take(LINE_CHARS).collect();
    if chars.next().is_some() {
        format!("{kept}…")
    } else {
        kept
    }
}

impl Failure {
    pub fn to_json(&self) -> Value {
        let mut value = json!({
            "restricted": self.restricted,
            "at": self.at,
            "ended": self.ended,
            "code": self.code,
        });
        let (key, texts) = match &self.detail {
            Detail::Problems(texts) => ("problems", texts),
            Detail::Lines(texts) => ("lines", texts),
        };
        value[key] = json!(texts);
        value
    }

    pub fn from_json(value: &Value) -> Result<Self, String> {
        let text = |key: &str| {
            value
                .get(key)
                .and_then(Value::as_str)
                .map(str::to_owned)
                .ok_or_else(|| format!("failure.{key} is not a string"))
        };
        let texts = |key: &str| {
            value.get(key).map(|list| {
                list.as_array()
                    .and_then(|list| {
                        list.iter()
                            .map(|text| text.as_str().map(str::to_owned))
                            .collect::<Option<Vec<_>>>()
                    })
                    .ok_or_else(|| format!("failure.{key} is not a list of strings"))
            })
        };
        let detail = match (texts("problems"), texts("lines")) {
            (Some(problems), None) => Detail::Problems(problems?),
            (None, Some(lines)) => Detail::Lines(lines?),
            _ => return Err("failure has not exactly one of problems and lines".to_owned()),
        };
        Ok(Self {
            restricted: value
                .get("restricted")
                .and_then(Value::as_bool)
                .ok_or("failure.restricted is not a boolean")?,
            at: text("at")?,
            ended: text("ended")?,
            code: match value.get("code") {
                None | Some(Value::Null) => None,
                Some(code) => Some(
                    code.as_i64()
                        .and_then(|code| i32::try_from(code).ok())
                        .ok_or("failure.code is not a number")?,
                ),
            },
            detail,
        })
    }
}

pub fn list_json(failures: &[Failure]) -> Value {
    Value::Array(failures.iter().map(Failure::to_json).collect())
}

pub fn list_from_json(value: Option<&Value>) -> Result<Vec<Failure>, String> {
    match value {
        Some(Value::Array(list)) => list.iter().map(Failure::from_json).collect(),
        Some(other) => Err(format!("failures {other} is not a list")),
        None => Err("failures is missing".to_owned()),
    }
}

// The problems a refused daemon wrote before it exited 79. The launcher removes the file before each
// start, so what it finds is from the start that just ended.
pub fn take_refusal(home: &Home) -> Option<Vec<String>> {
    let path = home.start_refused();
    let text = fs::read(&path).ok()?;
    let _ = fs::remove_file(&path);
    let value: Value = serde_json::from_slice(&text).ok()?;
    let problems: Vec<String> = value
        .get("problems")?
        .as_array()?
        .iter()
        .filter_map(|problem| problem.get("message")?.as_str().map(str::to_owned))
        .collect();
    (!problems.is_empty()).then_some(problems)
}

pub fn clear_refusal(home: &Home) {
    let _ = fs::remove_file(home.start_refused());
}

// What the restricted daemon reads to say why it runs restricted.
pub fn hand_over(home: &Home, failures: Option<&[Failure]>) -> Result<(), String> {
    let path = home.failed_starts();
    match failures {
        Some(failures) => {
            let text = format!("{}\n", json!({"failures": list_json(failures)}));
            private_file::write(&path, &text)
                .map_err(|error| format!("{}: {error}", path.display()))
        }
        None => {
            let _ = fs::remove_file(&path);
            Ok(())
        }
    }
}

// Written before launch.json drops the staged version, so a launcher killed in between writes it again.
pub fn write_rollback(
    home: &Home,
    version: &Version,
    current: &Version,
    failures: &[Failure],
) -> Result<(), String> {
    let path = home.rollback();
    let text = format!(
        "{}\n",
        json!({
            "version": version.as_str(),
            "rolledBackTo": current.as_str(),
            "at": now(),
            "failures": list_json(failures),
        })
    );
    private_file::write(&path, &text).map_err(|error| format!("{}: {error}", path.display()))
}

// The last lines a daemon printed, read by the threads that forward its output.
pub struct Tail {
    inner: Mutex<TailInner>,
    moved: Condvar,
}

struct TailInner {
    lines: VecDeque<String>,
    readers: usize,
    pieces: u64,
}

impl Tail {
    pub fn new(readers: usize) -> Self {
        Self {
            inner: Mutex::new(TailInner {
                lines: VecDeque::new(),
                readers,
                pieces: 0,
            }),
            moved: Condvar::new(),
        }
    }

    // A piece that continues a line longer than one read is dropped: the line was cut already, and
    // each piece would take one of the kept places.
    pub fn push(&self, piece: &[u8], line_start: bool) {
        let text = String::from_utf8_lossy(piece);
        let line = short(text.trim_end_matches(['\r', '\n']));
        let Ok(mut inner) = self.inner.lock() else {
            return;
        };
        inner.pieces += 1;
        if line_start && !line.is_empty() {
            if inner.lines.len() == LINES_KEPT {
                inner.lines.pop_front();
            }
            inner.lines.push_back(line);
        }
        self.moved.notify_all();
    }

    pub fn reader_done(&self) {
        if let Ok(mut inner) = self.inner.lock() {
            inner.readers = inner.readers.saturating_sub(1);
            self.moved.notify_all();
        }
    }

    // A grandchild that inherited the pipes can hold them open for good, so the wait ends once both
    // have closed, or when nothing new has come for `idle`, or at `cap`.
    pub fn settle(&self, idle: Duration, cap: Duration) -> Vec<String> {
        let deadline = Instant::now() + cap;
        let Ok(mut inner) = self.inner.lock() else {
            return Vec::new();
        };
        while inner.readers > 0 {
            let seen = inner.pieces;
            let wait = idle.min(deadline.saturating_duration_since(Instant::now()));
            if wait.is_zero() {
                break;
            }
            let Ok((guard, timeout)) = self.moved.wait_timeout_while(inner, wait, |inner| {
                inner.readers > 0 && inner.pieces == seen
            }) else {
                return Vec::new();
            };
            inner = guard;
            if timeout.timed_out() {
                break;
            }
        }
        inner.lines.iter().cloned().collect()
    }
}

pub struct Reader(pub Arc<Tail>);

impl Drop for Reader {
    fn drop(&mut self) {
        self.0.reader_done();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn failed(restricted: bool, code: Option<i32>) -> Failure {
        Failure {
            restricted,
            at: "2027-01-01T00:00:00.000Z".to_owned(),
            ended: "ended".to_owned(),
            code,
            detail: Detail::Lines(Vec::new()),
        }
    }

    #[test]
    fn the_next_start_follows_from_the_failed_starts() {
        let normal = |code| failed(false, code);
        let cases = [
            (vec![], Start::Normal),
            (vec![normal(Some(1))], Start::Normal),
            (vec![normal(None)], Start::Normal),
            (vec![normal(Some(79))], Start::Restricted),
            (vec![normal(Some(1)), normal(None)], Start::Restricted),
            (vec![normal(Some(1)), normal(Some(79))], Start::Restricted),
            (
                vec![normal(Some(1)), normal(Some(1)), failed(true, Some(1))],
                Start::Exhausted,
            ),
            (
                vec![normal(Some(79)), failed(true, Some(79))],
                Start::Exhausted,
            ),
        ];
        for (failures, start) in cases {
            assert_eq!(next_start(&failures), start, "{failures:?}");
        }
    }

    #[test]
    fn a_failure_reads_back_what_it_writes_with_its_problems_or_its_lines() {
        for detail in [
            Detail::Problems(vec!["a is wrong".to_owned()]),
            Detail::Lines(vec!["boom".to_owned(), "at x".to_owned()]),
        ] {
            let failure = Failure {
                detail,
                ..failed(true, None)
            };
            assert_eq!(Failure::from_json(&failure.to_json()), Ok(failure));
        }
    }

    #[test]
    fn a_long_line_is_cut() {
        assert_eq!(short(&"x".repeat(LINE_CHARS)), "x".repeat(LINE_CHARS));
        assert_eq!(
            short(&"x".repeat(LINE_CHARS + 1)),
            format!("{}…", "x".repeat(LINE_CHARS))
        );
    }

    #[test]
    fn a_tail_keeps_the_last_lines_and_settles_when_its_readers_are_done() {
        let tail = Arc::new(Tail::new(1));
        for n in 0..LINES_KEPT + 5 {
            tail.push(format!("line {n}\r\n").as_bytes(), true);
        }
        tail.push(b"\n", true);
        tail.reader_done();
        let lines = tail.settle(Duration::from_secs(60), Duration::from_secs(60));
        assert_eq!(lines.len(), LINES_KEPT);
        assert_eq!(lines[0], "line 5");
        assert_eq!(lines[LINES_KEPT - 1], format!("line {}", LINES_KEPT + 4));
    }

    #[test]
    fn the_pieces_of_a_long_line_take_one_place_in_the_tail() {
        let tail = Tail::new(0);
        tail.push(b"before\n", true);
        tail.push(&[b'x'; 64], true);
        tail.push(&[b'y'; 64], false);
        tail.push(b"tail of it\n", false);
        tail.push(b"after\n", true);
        let lines = tail.settle(Duration::from_millis(10), Duration::from_secs(1));
        assert_eq!(lines, ["before", "x".repeat(64).as_str(), "after"]);
    }

    #[test]
    fn a_tail_with_a_reader_that_never_finishes_settles_after_the_idle_time() {
        let tail = Tail::new(1);
        tail.push(b"last words\n", true);
        let started = Instant::now();
        let lines = tail.settle(Duration::from_millis(50), Duration::from_secs(60));
        assert_eq!(lines, ["last words"]);
        assert!(started.elapsed() < Duration::from_secs(30));
    }
}
