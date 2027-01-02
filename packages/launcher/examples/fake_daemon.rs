#[cfg(unix)]
fn main() {
    fake::main();
}

#[cfg(not(unix))]
fn main() {}

#[cfg(unix)]
mod fake {
    use std::{
        fs,
        io::{Read, Write},
        os::fd::IntoRawFd,
        path::Path,
        sync::{
            OnceLock,
            atomic::{AtomicBool, AtomicI32, Ordering},
        },
        time::Duration,
    };

    static EVENTS_FD: AtomicI32 = AtomicI32::new(-1);
    static IGNORE_TERM: AtomicBool = AtomicBool::new(false);
    static TERM_LINE: OnceLock<Vec<u8>> = OnceLock::new();

    pub fn main() {
        let argv: Vec<String> = std::env::args().collect();
        let dir = std::env::var_os("FAKE_DAEMON_DIR").map_or_else(
            || Path::new(&argv[0]).parent().unwrap().to_path_buf(),
            Into::into,
        );
        let pid = std::process::id();
        if argv.last().map(String::as_str) == Some("version") {
            version(&dir, pid, &argv);
        }
        let launches = dir.join("launches");
        let launch: usize = fs::read_to_string(&launches)
            .ok()
            .and_then(|text| text.trim().parse().ok())
            .unwrap_or(0);
        fs::write(&launches, (launch + 1).to_string()).unwrap();
        let plan = fs::read_to_string(dir.join("plan"))
            .or_else(|_| std::env::var("FAKE_DAEMON_PLAN"))
            .unwrap_or_default();
        let lines: Vec<&str> = plan.lines().collect();
        let steps: Vec<&str> = lines
            .get(launch.min(lines.len().saturating_sub(1)))
            .map(|line| line.split_whitespace().collect())
            .unwrap_or_default();

        let events = fs::File::options()
            .create(true)
            .append(true)
            .open(dir.join("events"))
            .unwrap();
        EVENTS_FD.store(events.into_raw_fd(), Ordering::SeqCst);
        TERM_LINE.get_or_init(|| format!("sigterm pid={pid}\n").into_bytes());
        IGNORE_TERM.store(steps.contains(&"ignore-term"), Ordering::SeqCst);
        // SAFETY: the handler only reads atomics and an initialized OnceLock, then calls write(2)
        // and _exit(2), which are async-signal-safe.
        unsafe {
            libc::signal(libc::SIGTERM, on_term as *const () as libc::sighandler_t);
        }
        event(
            &dir,
            &format!("start pid={pid} argv={}", argv[1..].join(" ")),
        );
        let draft = dir.join(format!("launcher-pid.{pid}.draft"));
        fs::write(
            &draft,
            std::env::var("PICO_LAUNCHER_PID").unwrap_or_default(),
        )
        .unwrap();
        fs::rename(draft, dir.join(format!("launcher-pid.{pid}"))).unwrap();

        std::thread::spawn({
            let dir = dir.clone();
            move || {
                let mut sink = Vec::new();
                let _ = std::io::stdin().read_to_end(&mut sink);
                event(&dir, &format!("stdin-eof pid={pid}"));
                std::process::exit(0);
            }
        });

        let _ = writeln!(std::io::stdout(), "fake-daemon {pid} on stdout");
        let _ = writeln!(std::io::stderr(), "fake-daemon {pid} on stderr");
        for step in steps {
            match step.split_once('=') {
                None if step == "ready" => {
                    let _ = writeln!(std::io::stdout(), "pico-daemon ready");
                }
                None if step == "ignore-term" => {}
                Some(("sleep", millis)) => {
                    std::thread::sleep(Duration::from_millis(millis.parse().unwrap()));
                }
                Some(("await", name)) => {
                    while !dir.join(name).exists() {
                        std::thread::sleep(Duration::from_millis(10));
                    }
                }
                None if step == "orphan" => {
                    let grandchild = std::process::Command::new("sleep")
                        .arg("30")
                        .stdin(std::process::Stdio::null())
                        .spawn()
                        .unwrap()
                        .id();
                    event(&dir, &format!("grandchild pid={grandchild}"));
                }
                None if step == "heartbeat" => {
                    let grandchild = std::process::Command::new("sh")
                        .args(["-c", "while :; do echo beat; sleep 0.2; done"])
                        .stdin(std::process::Stdio::null())
                        .spawn()
                        .unwrap()
                        .id();
                    event(&dir, &format!("grandchild pid={grandchild}"));
                }
                Some(("spew", lines)) => {
                    let mut out = std::io::stdout().lock();
                    for line in 0..lines.parse::<usize>().unwrap() {
                        let _ = writeln!(out, "line {line}");
                    }
                }
                Some(("bytes", count)) => {
                    let mut line = vec![b'x'; count.parse().unwrap()];
                    line.push(b'\n');
                    let _ = std::io::stdout().write_all(&line);
                }
                Some(("errbytes", count)) => {
                    let mut line = vec![b'e'; count.parse().unwrap()];
                    line.push(b'\n');
                    let _ = std::io::stderr().write_all(&line);
                }
                Some(("long-ready", width)) => {
                    let _ = writeln!(
                        std::io::stdout(),
                        "{}pico-daemon ready",
                        "x".repeat(width.parse().unwrap())
                    );
                }
                Some(("refuse", message)) => {
                    let home = &argv[argv.iter().position(|arg| arg == "--home").unwrap() + 1];
                    let problems = format!(
                        r#"{{"problems":[{{"plugins":[],"message":"{}"}}]}}"#,
                        message.replace('_', " ")
                    );
                    fs::write(Path::new(home).join("state/start-refused.json"), problems).unwrap();
                }
                Some(("refuse-many", shape)) => {
                    let (count, width) = shape.split_once('x').unwrap();
                    let home = &argv[argv.iter().position(|arg| arg == "--home").unwrap() + 1];
                    let problems: Vec<String> = (0..count.parse().unwrap())
                        .map(|n| {
                            let message = format!("problem {n} ").repeat(width.parse().unwrap());
                            format!(r#"{{"plugins":[],"message":"{message}"}}"#)
                        })
                        .collect();
                    let text = format!(r#"{{"problems":[{}]}}"#, problems.join(","));
                    fs::write(Path::new(home).join("state/start-refused.json"), text).unwrap();
                }
                Some(("exit", code)) => {
                    event(&dir, &format!("exit pid={pid} code={code}"));
                    std::process::exit(code.parse().unwrap());
                }
                _ => panic!("unknown step {step}"),
            }
        }
        loop {
            std::thread::sleep(Duration::from_secs(3600));
        }
    }

    fn version(dir: &Path, pid: u32, argv: &[String]) -> ! {
        event(
            dir,
            &format!("version pid={pid} argv={}", argv[1..].join(" ")),
        );
        let answer = fs::read_to_string(dir.join("version")).unwrap_or_default();
        for step in answer.split_whitespace() {
            match step.split_once('=') {
                Some(("print", line)) => println!("{line}"),
                Some(("sleep", millis)) => {
                    std::thread::sleep(Duration::from_millis(millis.parse().unwrap()));
                }
                Some(("await", name)) => {
                    while !dir.join(name).exists() {
                        std::thread::sleep(Duration::from_millis(10));
                    }
                }
                Some(("exit", code)) => std::process::exit(code.parse().unwrap()),
                _ => panic!("unknown version step {step}"),
            }
        }
        std::process::exit(0);
    }

    // A finished test removes this dir before stdin reaches EOF; a panic here would leave the fake running.
    fn event(dir: &Path, line: &str) {
        let events = fs::File::options()
            .create(true)
            .append(true)
            .open(dir.join("events"));
        if let Ok(mut events) = events {
            let _ = events.write_all(format!("{line}\n").as_bytes());
        }
    }

    extern "C" fn on_term(_: libc::c_int) {
        if let Some(line) = TERM_LINE.get() {
            // SAFETY: write(2) is async-signal-safe and line outlives the call.
            unsafe {
                libc::write(
                    EVENTS_FD.load(Ordering::SeqCst),
                    line.as_ptr().cast(),
                    line.len(),
                );
            }
        }
        if !IGNORE_TERM.load(Ordering::SeqCst) {
            // SAFETY: _exit(2) is async-signal-safe.
            unsafe { libc::_exit(0) };
        }
    }
}
