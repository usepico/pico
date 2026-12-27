# @usepico/host

Decides which plugins start on a home, pico's own and the user's, all from source, and with what settings, has the page built from their page halves, then starts them on the kernel.

Owns: in the home, `user/pico.toml` with its `[plugins."<package>"]` tables and their `enabled` key, which `Host.switching` edits for a client, changing only `enabled` lines, the user's plugins in `user/plugins/`, each plugin's data directory `data/<package>/`, and `state/plugin-faults.json`, which names the user plugin the daemon is loading and those that ended it.

Rules for other plugins:

- A folder in `user/plugins/`, or a link to one, is a plugin when it has a `package.json`: a `name`, and `exports` with the `.ts` or `.tsx` file of `.` and, for a page half, of `./ui`. It runs from source at the next start, its page half in pico's desktop windows. The phone app shows only pico's own page halves for now.
- `effect` and `@usepico/*` come from the release, whatever the folder's `node_modules` holds. The user installs every other npm package in the folder, which `pico plugins install` does for those its `package.json` lists; a start installs none.
- `pico plugins check` runs the start's type check and page build on the plugins `pico.toml` leaves on, runs no plugin, and touches nothing a running pico uses: it keeps its files in `cache/check/<pid>/`, removed when it ends or by the next check once its process is gone.
- Each start type-checks what the `exports` reach, with the release's options and not the folder's `tsconfig.json`. An error in the plugin's code, and none in an npm package, linked ones too, turns that plugin off alone, both halves, as does a page half that does not build.
- pico writes `user/plugins/tsconfig.json`, so an editor that opens the folder there shows the start's errors at the same line and column, unless the folder has a `tsconfig.json` of its own. The editor also shows errors in files no export reaches and in an npm package's own `.ts` files, and has TypeScript's words, not pico's, for an import of a module that pico's `effect` or packages lack.
- Two plugins with one package name are both off. One with the package name of pico's own plugin is always off; one with its plugin name is off unless `pico.toml` sets `enabled = false` for pico's own, also when pico's own is off by default. One of pico's own plugins that is off only because the user turned off one it requires is off by that choice, not for a problem. A plugin waits for a restart when what `pico.toml` chooses now differs from what this start read, which `Host.switching` derives and nothing stores.
- A plugin's settings are its `[plugins."<package>"]` table in `pico.toml`, without `enabled`. A plugin that sets `defaultEnabled: false` starts only with `enabled = true`.
- Edit a plugin or run `pico plugins install` while pico is stopped, or restart after it: a lazy `import()` in a running plugin loads the edited file or the installed package.
- Code outside a plugin finds the plugin's files under `<home>/data/<package>/`, as the desktop app finds `@usepico/server`'s `server.json`.
- A user plugin that ends the daemon is off alone until the user starts pico again (`pico restart`, `pico stop` and `pico start`, `pico update`). That covers `process.exit`, an error or rejection that nothing catches and whose stack names the plugin's folder, and a daemon killed or stuck while the plugin loads.
- With `userPluginsOff`, no folder in `user/plugins/` is type-checked, imported or given a page half: each is off for that reason, or for what `pico.toml` chose for it. Each folder's `package.json` is still read, for its package name.
