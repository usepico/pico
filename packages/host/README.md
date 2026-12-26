# @usepico/host

Decides which plugins start on a home, pico's own from the release, the user's from source and those installed in the home, and with what settings, then starts them on the kernel.

Owns: in the home, `user/pico.toml` with its `[plugins."<package>"]` tables and their `enabled` key, the user's plugins in `user/plugins/`, `state/plugins.json`, the prebuilt plugins under `plugins/<package>/<version>/`, and each plugin's data directory `data/<package>/`.

Rules for other plugins:

- A folder in `user/plugins/`, or a link to one, is a plugin when it has a `package.json`: a `name`, and `exports` with the `.ts` or `.tsx` file of `.` and, for a page half, of `./ui`. It runs from source at the next start. A page half is checked but not shown yet.
- `effect` and `@usepico/*` come from the release, whatever the folder's `node_modules` holds. The user installs every other npm package in the folder; pico installs none.
- Each start type-checks what the `exports` reach, with the release's options and not the folder's `tsconfig.json`. An error in the plugin's code, and none in an npm package, linked ones too, turns that plugin off alone.
- pico writes `user/plugins/tsconfig.json`, so an editor that opens the folder there shows the start's errors at the same line and column, unless the folder has a `tsconfig.json` of its own. The editor also shows errors in files no export reaches and in an npm package's own `.ts` files, and has TypeScript's words, not pico's, for an import of a module that pico's `effect` or packages lack.
- Two plugins with one package name are both off. One with the package name of pico's own plugin is always off; one with its plugin name is off unless `pico.toml` sets `enabled = false` for pico's own, also when pico's own is off by default.
- A plugin's settings are its `[plugins."<package>"]` table in `pico.toml`, without `enabled`. A plugin that sets `defaultEnabled: false` starts only with `enabled = true`.
- Edit a plugin while pico is stopped, or restart after it: a lazy `import()` in a running plugin loads the edited file.
- Code outside a plugin finds the plugin's files under `<home>/data/<package>/`, as the desktop app finds `@usepico/server`'s `server.json`.
