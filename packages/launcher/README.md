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
- When the daemon ends, its exit code decides whether it starts again at once, after a wait or not at all. `src/exit.rs` lists the codes.
- A normal start that exits 79, or a second one that ends by itself, is followed by `daemon --restricted`, shown as `restricted=true` in `state/launch.log`. A stop, a restart and exit 3 start that count over.
- A staged version runs on trial and becomes current after it has run 60 seconds from being ready. If its restricted start fails too, it is dropped and the current version runs.
- `state/rolled-back.json` (mode 0600) then lists each start of the dropped version: whether it was restricted, how it ended, and its problems or last lines.
- `src/home.rs` names the files of `state/`: the versions, the launcher's process, and the locks.

## Watch out

- A release is put into `versions/<version>/` whole, by `pico-launcher stage`. Do not copy one in by hand.
