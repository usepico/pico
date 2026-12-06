use std::{
    io::{Read, Write},
    net::{Ipv4Addr, TcpListener, TcpStream},
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

static REPLIED: AtomicBool = AtomicBool::new(false);

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    println!("fake-daemon argv: {}", args.join(" "));
    eprintln!("fake-daemon {} started", std::process::id());
    let value = |flag: &str| {
        args.iter()
            .position(|arg| arg == flag)
            .and_then(|at| args.get(at + 1))
            .cloned()
    };
    let behavior = value("--behavior").unwrap_or_else(|| "ok".into());
    match behavior.split_once(':').unwrap_or((behavior.as_str(), "")) {
        ("ok", _) => {
            serve();
            sleep_forever();
        }
        ("ignore-term", _) => {
            // SAFETY: setting SIGTERM's disposition to ignore runs no code in a handler.
            unsafe {
                libc::signal(libc::SIGTERM, libc::SIG_IGN);
            }
            serve();
            sleep_forever();
        }
        ("never-ready", _) => sleep_forever(),
        ("steps", plan) => {
            boot_steps(plan);
            serve();
            sleep_forever();
        }
        ("stall", plan) => {
            boot_steps(plan);
            sleep_forever();
        }
        ("unterminated-stall", millis) => {
            let pause = Duration::from_millis(millis.parse().expect("milliseconds"));
            println!("pico-daemon booting step 1");
            std::thread::sleep(pause);
            print!("ordinary log without newline");
            std::io::stdout().flush().expect("flush stdout");
            std::thread::sleep(pause);
            println!("pico-daemon booting step 2 ");
            sleep_forever();
        }
        ("linger-steps", counter) => {
            let count: u32 = std::fs::read_to_string(counter)
                .ok()
                .and_then(|text| text.trim().parse().ok())
                .unwrap_or(0);
            std::fs::write(counter, (count + 1).to_string()).expect("write the counter");
            if count == 0 {
                std::process::Command::new(std::env::current_exe().expect("own path"))
                    .args(["--behavior", "chatter"])
                    .spawn()
                    .expect("spawn the chatter");
                std::process::exit(1);
            }
            sleep_forever();
        }
        ("chatter", _) => loop {
            println!("pico-daemon booting chatter from an earlier launch");
            std::thread::sleep(Duration::from_millis(100));
        },
        ("crash-after-ready", millis) => {
            serve();
            std::thread::sleep(Duration::from_millis(millis.parse().unwrap_or(0)));
            eprintln!("fake-daemon crashed");
            std::process::exit(1);
        }
        ("exit", code) => {
            eprintln!("pico-daemon: the fake daemon exits with {code}");
            std::process::exit(code.parse().unwrap_or(1));
        }
        ("config", path) => {
            let config = std::fs::read_to_string(path).unwrap_or_default();
            if config.trim() == "bad" {
                eprintln!("pico-daemon: {path} at line 1, column 1: Invalid value 'bad'");
                std::process::exit(78);
            }
            serve();
            sleep_forever();
        }
        ("flood", bytes) => {
            let flood = vec![b'x'; bytes.parse().expect("a byte count")];
            std::io::stderr().write_all(&flood).expect("write stderr");
            std::process::exit(1);
        }
        ("restart-self", counter) => {
            let count: u32 = std::fs::read_to_string(counter)
                .ok()
                .and_then(|text| text.trim().parse().ok())
                .unwrap_or(0);
            serve();
            if count < 5 {
                std::fs::write(counter, (count + 1).to_string()).expect("write the counter");
                // SAFETY: the handler only reads an atomic and calls write(2) and _exit(2), which are
                // async-signal-safe.
                unsafe {
                    libc::signal(libc::SIGTERM, on_term as *const () as libc::sighandler_t);
                }
                request_restart();
            }
            sleep_forever();
        }
        ("leave-writer", counter) => {
            let count: u32 = std::fs::read_to_string(counter)
                .ok()
                .and_then(|text| text.trim().parse().ok())
                .unwrap_or(0);
            if count < 2 {
                std::fs::write(counter, (count + 1).to_string()).expect("write the counter");
                std::process::Command::new(std::env::current_exe().expect("own path"))
                    .args([
                        "--behavior",
                        &format!("write-after-second-launch:{counter}"),
                    ])
                    .spawn()
                    .expect("spawn the writer");
                std::process::exit(1);
            }
            serve();
            sleep_forever();
        }
        ("write-after-second-launch", counter) => {
            while std::fs::read_to_string(counter).ok().as_deref() != Some("2") {
                std::thread::sleep(Duration::from_millis(10));
            }
            let line = format!("{}\n", "w".repeat(1023));
            let mut stdout = std::io::stdout().lock();
            for _ in 0..112 {
                for _ in 0..64 {
                    stdout.write_all(line.as_bytes()).expect("write stdout");
                }
                stdout.flush().expect("flush stdout");
                std::thread::sleep(Duration::from_millis(5));
            }
        }
        (other, _) => panic!("unknown behavior {other}"),
    }
}

fn boot_steps(plan: &str) {
    let (count, millis) = plan.split_once(':').expect("<count>:<millis>");
    let count: u32 = count.parse().expect("a step count");
    let pause = Duration::from_millis(millis.parse().expect("milliseconds"));
    for step in 1..=count {
        println!("pico-daemon booting step {step}");
        std::thread::sleep(pause);
    }
}

fn serve() {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).expect("bind");
    let port = listener.local_addr().expect("local addr").port();
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let _ = stream.write_all(b"pong\n");
        }
    });
    println!("pico-daemon ready tcp://127.0.0.1:{port}");
}

extern "C" fn on_term(_: libc::c_int) {
    let line: &[u8] = if REPLIED.load(Ordering::SeqCst) {
        b"fake-daemon sigterm after the restart reply\n"
    } else {
        b"fake-daemon sigterm before the restart reply\n"
    };
    // SAFETY: write(2) and _exit(2) are async-signal-safe.
    unsafe {
        libc::write(2, line.as_ptr().cast(), line.len());
        libc::_exit(0);
    }
}

fn request_restart() {
    let home = std::env::var("PICO_HOME").expect("PICO_HOME");
    let control = std::fs::read(format!("{home}/state/supervisor/control.json")).expect("control");
    let control: serde_json::Value = serde_json::from_slice(&control).expect("control json");
    let port = u16::try_from(control["port"].as_u64().expect("port")).expect("port");
    let token = control["token"].as_str().expect("token");
    let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).expect("connect");
    write!(
        stream,
        "POST /restart HTTP/1.1\r\nAuthorization: Bearer {token}\r\nContent-Length: 0\r\n\r\n"
    )
    .expect("send");
    let mut response = String::new();
    stream.read_to_string(&mut response).expect("read");
    REPLIED.store(true, Ordering::SeqCst);
    eprintln!(
        "fake-daemon got {}",
        response.lines().next().unwrap_or_default()
    );
}

fn sleep_forever() -> ! {
    loop {
        std::thread::sleep(Duration::from_secs(3600));
    }
}
