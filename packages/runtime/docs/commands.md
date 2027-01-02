# Commands

`usepico --home <home> <command>`. `usepico --help` lists the commands.

## pair

`usepico pair` prints what pairs a phone with the pico that runs for the home.

- It calls `pico/devices/offer` of that pico, so it replaces the link before it. It prints a QR code, the link, the host's name and when the link expires, then exits 0 without waiting for a phone.
- It prints nothing on stdout and exits 3 when no pico runs. It exits 1 when pico cannot be reached or `offer` fails.
- The code is drawn in black and white 256-colour escapes even when stdout is not a terminal.

`usepico pair --relay <address>` first turns on `pico/relay`, saves the address as `pico/relay/url`, and then does what `usepico pair` does, so a home needs no app to be reachable.

- It decides a bad address (exit 64) before it asks pico anything.
- It restarts pico, without asking, only when `pico/relay` was not running yet, and says so on stderr. Every progress line of that restart goes to stderr, so stdout holds only what `usepico pair` prints.
- When it saves an address that differs from the one saved before, it says on stderr that phones paired through the old address have to pair again.
- It exits 1 with the reason of the action that refused, such as `pico/daemon/switch` on an `enabled` it cannot change, or `pico/settings/save`.
- A rerun after a crash at any step finishes the work.

## plugins check and plugins install

- `usepico plugins check` runs the start's `package.json` check, type check and page build on the user's plugins. It exits 1 with the start's own lines for each plugin that fails one. It runs no plugin, so it cannot see an error thrown while a plugin loads, or code that ends the daemon. [User plugins](../../host/docs/user-plugins.md) has what a start checks.
- `usepico plugins install` runs the release's Bun in each folder of `user/plugins/` whose `package.json` lists a package, whatever `pico.toml` says. Bun's output goes to the terminal and Bun's cache to `cache/bun-install/`, unless `BUN_INSTALL_CACHE_DIR` is set.
- A start and a check never use the network. An install does.
- Bun runs the install scripts of the packages on its built-in trusted list, such as esbuild, and blocks those of others with "Blocked N postinstalls". To allow one, list the package in `trustedDependencies` in the plugin's `package.json`, which replaces Bun's built-in list for that folder, and run install again.
- A signal ends either command with exit 130, not 0.

## restart and update

- `usepico restart` hands its stop and start to a helper in its own process group. Once the restart has begun to stop pico, a signal to the caller does not end it and pico comes back. A Ctrl-C, a closed terminal or the end of a repl cell's process group is such a signal. Before that point, pico keeps running as it was. `usepico update` does the same.
- While pico runs, `usepico restart` and `usepico update` read `user/pico.toml` first, with the plugins of every release the launcher may start. For `restart` those are the home's current version and a staged one. For `update` they are the current version and the new one. When a start would fail on the file, they exit 78 with the file and the problem, before they stop pico or stage a version, and pico keeps running. With pico stopped they check nothing: `restart` starts pico, which runs restricted when its normal starts fail.
- `start` and `restart` wait while pico-launcher keeps starting: each failed start gives the wait 2 more minutes. When pico-launcher rolls a new version back, they print each start of it with its problems or last lines on stderr once the old version is ready, and exit 0. `update` then exits 1. The record is `state/rolled-back.json`, mode 0600, and a later rollback replaces it.

## update

`usepico update` brings pico to the version that `<PICO_UPDATE_URL>/update/version.json` names (default `https://github.com/usepico/pico/releases/download`). It fetches only the files that changed, from the release's blob by byte range, and restarts pico if it runs.

```sh
usepico update              # download, then restart onto the new version
usepico update --download   # download only; pico and the launcher's versions stay as they are
usepico update --checkout <dir>   # build <dir> and stage that instead
```

- Each run asks for the pointer first and fails when it cannot read it, even if a download is already in the home. A pointer that names the installed version, or an older one, changes nothing and says so. A version rolled back before is tried again.
- The download lies in `<home>/cache/update/<version>/`: the index as fetched (`index.json.gz`) and those of `bin/`, `release/` and `app/` that differ from what is installed. It is built in `<version>.partial` and renamed last, so a folder named by a version that matches `YYYY.MMDD.N` is a complete download, and its name is the version. While an update takes its parts into the home it is renamed back to `<version>.partial`. A part that finished before a failure is kept for the next run. A download of another version is removed when a new one begins.
- The download runs in the command, so Ctrl-C ends it. The rest runs in a helper in its own process group, like `restart`, that the command hands the version it checked: the helper installs that version or says what happened. It takes the update lock again, so it finds the home as another update may have left it: pico already at the version exits 0 with a line, and a download that is gone exits 1 and says to run `usepico update` again. It repeats the `pico.toml` check for what it installs. It takes `bin/` and `app/` into the home, stages the release, restarts pico and drops the old files. What it moves aside waits in `cache/update/old/`. The helper goes on when its stdout or stderr goes away, and `pico-launcher stage` writes to pipes that the helper reads, since a launcher that prints to a closed pipe stops before it stages.
- Every failure after the first change and before the stage (a release that cannot be staged, a full disk, a window that opens between the two checks, a new launcher that cannot run) puts `bin/` and `app/` back in the same run. Pico keeps its pid, and the download is whole again, since the new files go back into it. Only a home whose stage succeeded keeps the new files.
- If the helper is killed, the next `usepico update` reads the disk: when the version is staged, current or running its files stay, otherwise the old ones go back and the download is made again. A new `app/` stays in place while a window is open, since the next update compares `app/` by content. A home that has no `app/` keeps the new one after a way back.
- A pico that runs a staged version when it next starts but is stopped now gets no restart: `usepico update` says that the next start runs it, without asking for an asset.
- One update of a home runs at a time. `state/update.lock` is an SQLite lock that the kernel drops when its holder dies. A second command says `waiting for another update of <home> to finish` and then finds pico at the new version. `--checkout` takes the same lock where it changes the home.
- `app/`: unchanged, it is left alone. Changed only in the window's copy of its code or in version text (`Info.plist`, `_CodeSignature/CodeResources`, `MacOS/pico`, `Resources/app/package.json` and `Resources/app/window/` on macOS; `resources/app/package.json` and `window/` on Windows), it is replaced when no window is open and left alone when one is, since the window then gets the code with the page. Any other change (Electron, the loader) with a window open exits 1 before anything changes, and the download is kept.
- When the new version does not run, `bin/` and `app/` go back, pico starts again with the old launcher, and the command exits 1 with the reasons of each start. The old launcher is the one that stops what the new one started, since the new one may be what is broken. A new launcher that is not running after the start goes back too, even when its version is staged. When the version that runs or starts next is the new one after all, and its launcher runs, its files stay.
- The old files are dropped once the new version is ready, not after a further wait. A version that fails later, or at its first start after an update with pico stopped, is rolled back by the launcher and leaves the new `bin/` and `app/` in place until the next update. On Windows `usepico.exe` is renamed twice, and for an instant neither name holds it; `install.ps1` is the way out of a home that an interruption left in that instant.
- On Windows a running program can be renamed but not deleted, so the old `usepico.exe` and `pico-launcher.exe` wait in `cache/update/old/bin/` until the next `usepico update` removes them.
- A 404 for the pointer means the version is not known right now (a release run replaces the file): the message says to try again in a few minutes, and names `PICO_UPDATE_URL` only when it is set. A 404 for a version's index means that version has no release for this platform (`<darwin|windows|linux>-<arch>`).
- Exit codes: 0 updated, already current, or downloaded; 1 failure; 64 usage; 78 `user/pico.toml` would fail the new version's start (nothing changed); 130 a signal. Stdout carries one line for each step (`downloading pico <version>`, `downloaded release: ...`, `replacing app`, `staged <version>`, `pico updated to <version> (from <old>)`); on a terminal the download redraws one line with the bytes. Errors go to stderr as `usepico: <what failed>` and `usepico: <what to do>`.
- Nothing is fetched unless a person runs this command. `start`, `restart` and `status` never ask the update server.
