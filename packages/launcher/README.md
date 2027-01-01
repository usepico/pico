# @usepico/launcher

Keeps pico running on a home: it starts the daemon, starts it again when it ends, and tries a new version before it becomes the current one. It builds two programs, `pico-launcher` and `usepico`.

`usepico start` starts a `pico-launcher` for the home. `status` before and after it, with `…` for what differs on every run:

```sh
pico-launcher status --home "$home"
usepico --home "$home" start
pico-launcher status --home "$home"
```

```
{"current":"…","previous":null,"staged":null,"running":null,"launcher":null,"exited":null}
starting pico for …
waiting for the daemon to be ready
pico is running: launcher pid …, daemon pid …, version …
{"current":"…","previous":null,"staged":null,"running":"…","launcher":{"daemon":{"pid":…,"ready":true},"pid":…,"stopping":false},"exited":null}
```

## How it behaves

- `usepico` hands each command to the release the home runs, or else its current one, from `versions/`. [runtime](../runtime/README.md) is that release's command line.
- When the daemon ends, its exit code says what happens next: `src/exit.rs` has the codes. Exit 79 starts a daemon with `--restricted`, and its line in `state/launch.log` carries `restricted=true`.
- A staged version runs on trial. It becomes current after it has run 60 seconds from being ready. After 3 attempts that did not, it is dropped and the current version runs.
- `src/home.rs` names the files of `state/`: the versions, the launcher's process, and the locks.

## Watch out

- A release is put into `versions/<version>/` whole, by `pico-launcher stage`. Do not copy one in by hand.
