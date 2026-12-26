use std::{
    path::{Path, PathBuf},
    process::Command,
};

pub fn runtime(release: &Path) -> PathBuf {
    release.join(if cfg!(windows) {
        "pico-runtime.exe"
    } else {
        "pico-runtime"
    })
}

// Bun reads .env and bunfig.toml from the working directory, which is the user's project for a pico
// command, so both are off or named here.
pub fn command(release: &Path, home: &Path) -> Command {
    let flag = |name: &str, file: &str| {
        let mut flag = std::ffi::OsString::from(name);
        flag.push(release.join(file));
        flag
    };
    let mut command = Command::new(runtime(release));
    command
        .arg("--no-env-file")
        .arg(flag("--config=", "bunfig.toml"))
        .arg(flag("--tsconfig-override=", "tsconfig.json"))
        .arg(release.join("packages/runtime/src/main.ts"))
        .arg("--home")
        .arg(home)
        .env(
            "BUN_RUNTIME_TRANSPILER_CACHE_PATH",
            home.join("cache/transpiled"),
        );
    command
}
