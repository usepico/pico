#![cfg(unix)]

use std::{
    ffi::{OsStr, OsString},
    fs::{self, File},
    os::unix::{
        ffi::{OsStrExt, OsStringExt},
        fs::PermissionsExt,
    },
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
    sync::atomic::{AtomicU32, Ordering},
};

const PICO: &str = env!("CARGO_BIN_EXE_usepico");

struct Sandbox {
    root: PathBuf,
}

impl Sandbox {
    fn new(name: &str) -> Self {
        static SEQ: AtomicU32 = AtomicU32::new(0);
        let root = std::env::temp_dir().join(format!(
            "pico-test-{name}-{}-{}",
            std::process::id(),
            SEQ.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        Self {
            root: fs::canonicalize(&root).unwrap(),
        }
    }

    fn path(&self, relative: &str) -> PathBuf {
        self.root.join(relative)
    }

    fn install(&self, home: &Path, version: &str, code: i32) {
        let dir = home.join("versions").join(version);
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("pico-runtime");
        fs::write(
            &file,
            format!(
                "#!/bin/sh\nprintf '%s' \"$$\" > '{dir}/pid'\nprintf '%s\\0' \"$@\" > '{dir}/argv'\n\
                 printf '%s' \"${{PICO_LAUNCHER-unset}}\" > '{dir}/launcher'\n\
                 printf '%s' \"$BUN_RUNTIME_TRANSPILER_CACHE_PATH\" > '{dir}/cache'\n\
                 echo 'fake stdout'\necho 'fake stderr' >&2\nexit {code}\n",
                dir = dir.display()
            ),
        )
        .unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn launch_json(&self, home: &Path, text: &str) {
        fs::create_dir_all(home.join("state")).unwrap();
        fs::write(home.join("state/launch.json"), text).unwrap();
    }

    fn installed(&self, home: &str, version: &str) -> PathBuf {
        let home = self.path(home);
        self.install(&home, version, 0);
        self.launch_json(&home, &format!(r#"{{"current":"{version}"}}"#));
        home
    }

    fn pico(&self) -> Command {
        self.pico_at(Path::new(PICO))
    }

    fn pico_at(&self, pico: &Path) -> Command {
        let mut command = Command::new(pico);
        command
            .env_clear()
            .current_dir(&self.root)
            .stdin(Stdio::null());
        command
    }
}

impl Drop for Sandbox {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

// The arguments main.ts gets, after the ones that have Bun run it from its release.
fn argv(home: &Path, version: &str) -> Option<Vec<OsString>> {
    let release = home.join("versions").join(version);
    let bytes = fs::read(release.join("argv")).ok()?;
    let bytes = bytes.strip_suffix(&[0]).unwrap_or(&bytes);
    let args: Vec<OsString> = bytes
        .split(|byte| *byte == 0)
        .map(|arg| OsString::from_vec(arg.to_vec()))
        .collect();
    let (bun, main) = args.split_at(4);
    let release = release.display();
    assert_eq!(
        bun,
        [
            "--no-env-file".to_owned(),
            format!("--config={release}/bunfig.toml"),
            format!("--tsconfig-override={release}/tsconfig.json"),
            format!("{release}/packages/runtime/src/main.ts"),
        ]
        .map(OsString::from)
    );
    Some(main.to_vec())
}

// What the runtime got in PICO_LAUNCHER, "unset" when it got no such variable.
fn launcher_handed(home: &Path, version: &str) -> String {
    fs::read_to_string(home.join("versions").join(version).join("launcher")).unwrap()
}

fn launcher_beside_usepico() -> String {
    let dir = fs::canonicalize(PICO).unwrap();
    dir.with_file_name("pico-launcher")
        .into_os_string()
        .into_string()
        .unwrap()
}

fn os(args: &[&str]) -> Vec<OsString> {
    args.iter().map(OsString::from).collect()
}

fn with_home(home: &Path, rest: &[&str]) -> Vec<OsString> {
    [vec!["--home".into(), home.into()], os(rest)].concat()
}

fn stderr(output: &Output) -> String {
    String::from_utf8(output.stderr.clone()).unwrap()
}

fn listing(dir: &Path) -> Vec<PathBuf> {
    let mut paths = Vec::new();
    for entry in fs::read_dir(dir).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            paths.extend(listing(&path));
        }
        paths.push(path);
    }
    paths.sort();
    paths
}

#[test]
fn the_current_version_runs_with_the_home_and_the_arguments_and_its_output_and_exit_code_pass_through()
 {
    let sandbox = Sandbox::new("current");
    let home = sandbox.path("h");
    sandbox.install(&home, "v1", 7);
    sandbox.launch_json(&home, r#"{"current":"v1"}"#);

    let output = sandbox
        .pico()
        .arg("--home")
        .arg(&home)
        .args(["plugins", "list"])
        .output()
        .unwrap();

    assert_eq!(output.status.code(), Some(7));
    assert_eq!(output.stdout, b"fake stdout\n");
    assert_eq!(output.stderr, b"fake stderr\n");
    assert_eq!(
        argv(&home, "v1"),
        Some(with_home(&home, &["plugins", "list"]))
    );
}

#[test]
fn the_runtime_keeps_its_transpile_cache_in_the_home() {
    let sandbox = Sandbox::new("cache");
    let home = sandbox.installed("h", "v1");
    let output = sandbox
        .pico()
        .env("BUN_RUNTIME_TRANSPILER_CACHE_PATH", sandbox.path("else"))
        .arg("--home")
        .arg(&home)
        .output()
        .unwrap();

    assert_eq!(output.status.code(), Some(0));
    assert_eq!(
        fs::read_to_string(home.join("versions/v1/cache")).unwrap(),
        home.join("cache/transpiled").to_str().unwrap()
    );
}

#[test]
fn pico_home_names_the_home_when_no_home_option_is_given() {
    let sandbox = Sandbox::new("pico-home");
    let home = sandbox.installed("h", "v1");
    let output = sandbox
        .pico()
        .env("PICO_HOME", &home)
        .env("HOME", sandbox.path("u"))
        .args(["plugins", "list"])
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(0), "{}", stderr(&output));
    assert_eq!(
        argv(&home, "v1"),
        Some(with_home(&home, &["plugins", "list"]))
    );
}

#[test]
fn the_home_option_wins_over_pico_home() {
    let sandbox = Sandbox::new("option-wins");
    let home = sandbox.installed("h", "v1");
    let elsewhere = sandbox.installed("elsewhere", "v1");
    let output = sandbox
        .pico()
        .arg("--home")
        .arg(&home)
        .env("PICO_HOME", &elsewhere)
        .arg("version")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(0), "{}", stderr(&output));
    assert_eq!(argv(&home, "v1"), Some(with_home(&home, &["version"])));
    assert_eq!(argv(&elsewhere, "v1"), None);
}

#[test]
fn without_a_home_option_or_pico_home_the_home_is_pico_next_in_the_user_directory() {
    let sandbox = Sandbox::new("default");
    let home = sandbox.installed("u/.pico-next", "v1");
    let output = sandbox
        .pico()
        .env("HOME", sandbox.path("u"))
        .arg("version")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(0), "{}", stderr(&output));
    assert_eq!(argv(&home, "v1"), Some(with_home(&home, &["version"])));
}

#[test]
fn an_empty_pico_home_counts_as_unset() {
    let sandbox = Sandbox::new("empty-pico-home");
    let home = sandbox.installed("u/.pico-next", "v1");
    let output = sandbox
        .pico()
        .env("PICO_HOME", "")
        .env("HOME", sandbox.path("u"))
        .arg("version")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(0), "{}", stderr(&output));
    assert_eq!(argv(&home, "v1"), Some(with_home(&home, &["version"])));
}

#[test]
fn without_any_home_usepico_exits_78_and_says_how_to_name_one() {
    let sandbox = Sandbox::new("no-home");
    sandbox.installed(".pico-next", "v1");
    for env in [&[][..], &[("HOME", ""), ("PICO_HOME", "")]] {
        let output = sandbox
            .pico()
            .envs(env.iter().copied())
            .arg("version")
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(78), "{env:?}");
        assert_eq!(
            stderr(&output),
            "usepico: could not find a home: pass --home <dir> or set PICO_HOME\n"
        );
        assert!(output.stdout.is_empty());
    }
    assert_eq!(argv(&sandbox.path(".pico-next"), "v1"), None);
}

#[test]
fn a_relative_home_resolves_against_the_working_directory_by_its_text() {
    let sandbox = Sandbox::new("relative");
    let home = sandbox.installed("t", "v1");
    fs::create_dir_all(sandbox.path("a/b")).unwrap();
    std::os::unix::fs::symlink(sandbox.path("a/b"), sandbox.path("link")).unwrap();
    let cases: [(&[&str], Option<&str>); 4] = [
        (&["--home", "./t", "version"], None),
        (&["--home=missing/../t", "version"], None),
        (&["version"], Some("t")),
        (&["version"], Some("link/../t")),
    ];
    for (args, env) in cases {
        fs::remove_file(home.join("versions/v1/argv")).ok();
        let mut pico = sandbox.pico();
        if let Some(pico_home) = env {
            pico.env("PICO_HOME", pico_home);
        }
        let output = pico.args(args).output().unwrap();
        assert_eq!(
            output.status.code(),
            Some(0),
            "{args:?} {env:?}: {}",
            stderr(&output)
        );
        assert_eq!(
            argv(&home, "v1"),
            Some(with_home(&home, &["version"])),
            "{args:?} {env:?}"
        );
    }
}

#[test]
fn only_a_home_option_before_a_double_dash_is_taken_and_the_rest_keeps_its_order() {
    let sandbox = Sandbox::new("double-dash");
    let home = sandbox.installed("h", "v1");
    let x = sandbox.path("x");
    let mut attached = OsString::from("--home=");
    attached.push(&home);
    let cases: [(Vec<OsString>, Vec<OsString>); 3] = [
        (
            [
                with_home(&home, &["run", "--", "--home"]),
                vec![x.clone().into()],
            ]
            .concat(),
            [with_home(&home, &["run", "--", "--home"]), vec![x.into()]].concat(),
        ),
        (
            [
                os(&["plugins", "--home"]),
                vec![home.clone().into()],
                os(&["list"]),
            ]
            .concat(),
            with_home(&home, &["plugins", "list"]),
        ),
        (
            [os(&["a"]), vec![attached], os(&["b", "--", "--home="])].concat(),
            with_home(&home, &["a", "b", "--", "--home="]),
        ),
    ];
    for (args, passed) in cases {
        let output = sandbox.pico().args(&args).output().unwrap();
        assert_eq!(
            output.status.code(),
            Some(0),
            "{args:?}: {}",
            stderr(&output)
        );
        assert_eq!(argv(&home, "v1"), Some(passed), "{args:?}");
    }
}

#[test]
fn arguments_that_are_not_utf_8_pass_through_unchanged() {
    let sandbox = Sandbox::new("bytes");
    let home = sandbox.installed("h", "v1");
    let odd = OsStr::from_bytes(b"caf\xe9");
    let output = sandbox
        .pico()
        .arg(odd)
        .arg("--home")
        .arg(&home)
        .arg(odd)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(0), "{}", stderr(&output));
    assert_eq!(
        argv(&home, "v1"),
        Some(vec![
            "--home".into(),
            home.clone().into(),
            odd.into(),
            odd.into()
        ])
    );
}

#[test]
fn the_version_a_running_launcher_runs_wins_over_current() {
    let sandbox = Sandbox::new("running");
    let home = sandbox.path("h");
    sandbox.install(&home, "v1", 0);
    sandbox.install(&home, "v2", 0);
    sandbox.launch_json(&home, r#"{"current":"v1","running":"v2"}"#);
    let run = || {
        let output = sandbox
            .pico()
            .arg("--home")
            .arg(&home)
            .arg("version")
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(0), "{}", stderr(&output));
    };

    let launcher = File::create(home.join("state/launcher.lock")).unwrap();
    launcher.lock().unwrap();
    fs::write(
        home.join("state/launcher.json"),
        r#"{"pid":1,"state":"running","daemon":null,"failures":[]}"#,
    )
    .unwrap();
    run();
    assert_eq!(argv(&home, "v2"), Some(with_home(&home, &["version"])));
    assert_eq!(argv(&home, "v1"), None);

    drop(launcher);
    fs::remove_file(home.join("versions/v2/argv")).unwrap();
    run();
    assert_eq!(argv(&home, "v1"), Some(with_home(&home, &["version"])));
    assert_eq!(argv(&home, "v2"), None);
}

#[test]
fn a_home_with_no_version_installed_exits_78_names_the_home_and_creates_nothing() {
    let sandbox = Sandbox::new("nothing");
    let missing = sandbox.path("does-not-exist");
    let empty = sandbox.path("empty");
    fs::create_dir(&empty).unwrap();
    let no_launch_json = sandbox.path("no-launch-json");
    sandbox.install(&no_launch_json, "v1", 0);
    fs::create_dir(no_launch_json.join("state")).unwrap();
    File::create(no_launch_json.join("state/launcher.lock")).unwrap();
    let no_current = sandbox.path("no-current");
    sandbox.install(&no_current, "v1", 0);
    sandbox.launch_json(&no_current, r#"{"previous":"v1"}"#);
    let null_current = sandbox.path("null-current");
    sandbox.install(&null_current, "v1", 0);
    sandbox.launch_json(&null_current, r#"{"current":null}"#);
    let before = [&no_launch_json, &no_current, &null_current].map(|home| listing(home));
    for home in [
        &missing,
        &empty,
        &no_launch_json,
        &no_current,
        &null_current,
    ] {
        let output = sandbox
            .pico()
            .arg("--home")
            .arg(home)
            .arg("version")
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(78), "{}", home.display());
        assert_eq!(
            stderr(&output),
            format!("usepico: no version is installed in {}\n", home.display())
        );
        assert!(output.stdout.is_empty());
    }
    assert!(!missing.exists());
    assert_eq!(fs::read_dir(&empty).unwrap().count(), 0);
    assert_eq!(
        [&no_launch_json, &no_current, &null_current].map(|home| listing(home)),
        before
    );
}

#[test]
fn a_version_whose_runtime_file_is_missing_exits_78_names_the_file_and_creates_nothing() {
    let sandbox = Sandbox::new("no-file");
    let home = sandbox.path("h");
    sandbox.launch_json(&home, r#"{"current":"v1"}"#);
    let before = listing(&home);
    let output = sandbox
        .pico()
        .arg("--home")
        .arg(&home)
        .arg("version")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(78));
    assert_eq!(
        stderr(&output),
        format!(
            "usepico: version 'v1' is not installed in {}: {} does not exist\n",
            home.display(),
            home.join("versions/v1/pico-runtime").display()
        )
    );
    assert_eq!(listing(&home), before);
}

#[test]
fn a_version_that_is_a_file_instead_of_a_folder_exits_78_and_names_the_runtime_file() {
    let sandbox = Sandbox::new("version-file");
    let home = sandbox.path("h");
    sandbox.launch_json(&home, r#"{"current":"v1"}"#);
    fs::create_dir(home.join("versions")).unwrap();
    File::create(home.join("versions/v1")).unwrap();
    let output = sandbox
        .pico()
        .arg("--home")
        .arg(&home)
        .arg("version")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(78));
    assert_eq!(
        stderr(&output),
        format!(
            "usepico: version 'v1' is not installed in {}: {} does not exist\n",
            home.display(),
            home.join("versions/v1/pico-runtime").display()
        )
    );
}

#[test]
fn a_version_folder_that_cannot_be_searched_exits_1_with_the_os_error() {
    let sandbox = Sandbox::new("unsearchable");
    let home = sandbox.installed("h", "v1");
    let version = home.join("versions/v1");
    fs::set_permissions(&version, fs::Permissions::from_mode(0o644)).unwrap();
    let output = sandbox
        .pico()
        .arg("--home")
        .arg(&home)
        .arg("version")
        .output()
        .unwrap();
    fs::set_permissions(&version, fs::Permissions::from_mode(0o755)).unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert_eq!(
        stderr(&output),
        format!(
            "usepico: could not execute {}: Permission denied (os error 13)\n",
            version.join("pico-runtime").display()
        )
    );
}

#[test]
fn a_runtime_that_cannot_be_executed_exits_1_with_the_os_error() {
    let sandbox = Sandbox::new("not-executable");
    let home = sandbox.installed("h", "v1");
    let runtime = home.join("versions/v1/pico-runtime");
    fs::set_permissions(&runtime, fs::Permissions::from_mode(0o644)).unwrap();
    let output = sandbox
        .pico()
        .arg("--home")
        .arg(&home)
        .arg("version")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert_eq!(
        stderr(&output),
        format!(
            "usepico: could not execute {}: Permission denied (os error 13)\n",
            runtime.display()
        )
    );
}

#[test]
fn an_invalid_launch_json_exits_78_and_says_why() {
    let sandbox = Sandbox::new("invalid");
    let home = sandbox.path("h");
    sandbox.install(&home, "v1", 0);
    sandbox.launch_json(&home, r#"{"current":"../v1"}"#);
    let output = sandbox
        .pico()
        .arg("--home")
        .arg(&home)
        .arg("version")
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(78));
    assert_eq!(
        stderr(&output),
        format!(
            "usepico: {}: current \"../v1\" is not a version name: it may use only a-z, 0-9, '.', '_', '+' and '-'\n",
            home.join("state/launch.json").display()
        )
    );
}

#[test]
fn the_runtime_replaces_the_usepico_process() {
    let sandbox = Sandbox::new("exec");
    let home = sandbox.installed("h", "v1");
    let child = sandbox
        .pico()
        .arg("--home")
        .arg(&home)
        .arg("version")
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let pid = child.id();
    let output = child.wait_with_output().unwrap();
    assert_eq!(output.status.code(), Some(0));
    assert_eq!(
        fs::read_to_string(home.join("versions/v1/pid")).unwrap(),
        pid.to_string()
    );
}

#[test]
fn usepico_usage_errors_exit_64_and_name_the_problem() {
    let sandbox = Sandbox::new("usage");
    let home = sandbox.installed("h", "v1");
    let h = home.to_str().unwrap();
    let cases: [(&[&str], &str); 8] = [
        (&["--home"], "option '--home' requires an argument"),
        (&["--home", ""], "option '--home' requires an argument"),
        (
            &["--home", "--verbose"],
            "option '--home' requires an argument",
        ),
        (
            &["version", "--home", "-x"],
            "option '--home' requires an argument",
        ),
        (
            &["--home=", "version"],
            "option '--home' requires an argument",
        ),
        (
            &["--home", h, "--home", h],
            "option '--home' cannot be given twice",
        ),
        (
            &["--home", h, "x", "--home"],
            "option '--home' cannot be given twice",
        ),
        (
            &["--home=/a", "--home=/b"],
            "option '--home' cannot be given twice",
        ),
    ];
    for (args, error) in cases {
        let output = sandbox
            .pico()
            .env("PICO_HOME", &home)
            .args(args)
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(64), "{args:?}");
        assert_eq!(stderr(&output), format!("usepico: {error}\n"), "{args:?}");
        assert!(output.stdout.is_empty());
    }
    assert_eq!(argv(&home, "v1"), None);
}

#[test]
fn the_runtime_gets_the_launcher_beside_usepico_in_pico_launcher_whatever_the_caller_set() {
    let sandbox = Sandbox::new("handoff");
    let home = sandbox.installed("h", "v1");
    fs::create_dir_all(sandbox.path("bin")).unwrap();
    std::os::unix::fs::symlink(PICO, sandbox.path("bin/usepico")).unwrap();
    for pico in [PathBuf::from(PICO), sandbox.path("bin/usepico")] {
        let output = sandbox
            .pico_at(&pico)
            .env("PICO_LAUNCHER", "/inherited/pico-launcher")
            .arg("--home")
            .arg(&home)
            .arg("version")
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(0), "{}", stderr(&output));
        assert_eq!(
            launcher_handed(&home, "v1"),
            launcher_beside_usepico(),
            "{}",
            pico.display()
        );
    }
}
