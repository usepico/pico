use std::{
    io::Write,
    net::{Ipv4Addr, TcpListener},
    time::Duration,
};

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
        (other, _) => panic!("unknown behavior {other}"),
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

fn sleep_forever() -> ! {
    loop {
        std::thread::sleep(Duration::from_secs(3600));
    }
}
