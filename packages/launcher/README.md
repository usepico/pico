# @usepico/launcher

Keeps pico running on a home, the folder with pico's data (`~/.pico-next` by default): it starts the daemon, restarts it after a crash or a restart request, and tries a new version first. It builds two programs, `pico-launcher` and `usepico`.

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
- When the daemon ends, its exit code says what happens next. In a normal run, neither on trial nor restricted, 0, 64 and 78 end the launcher with that code, and 3 starts the daemon again at once.
- In a normal run, 79 starts the daemon with `--restricted`, shown as `restricted=true` in its line of `state/launch.log`. Any other exit, or a signal, starts it again after a wait.
- A version on trial is retried or dropped instead. A restricted daemon that exits 79 ends the launcher. `src/exit.rs` has the full list.
- A staged version runs on trial. It becomes current after it has run 60 seconds from being ready. After 3 attempts that did not, it is dropped: it is no longer staged, and the current version runs.
- `src/home.rs` names the files of `state/`: the versions, the launcher's process, and the locks.

## Watch out

- A release is put into `versions/<version>/` whole, by `pico-launcher stage`. Do not copy one in by hand.
