# @usepico/host

Decides which plugins start on a home, pico's own from the release and those installed in the home, and with what settings, then starts them on the kernel.

Owns: in the home, `user/pico.toml` with its `[plugins."<package>"]` tables and their `enabled` key, `state/plugins.json`, the plugins that are not pico's own under `plugins/<package>/<version>/`, and each plugin's data directory `data/<package>/`.

Rules for other plugins:

- pico's own plugins are the packages in the release's `plugins/`, loaded from the source their `.` export names. A plugin installed in the home under the package name of one of them is always off. One with its plugin name is off unless `pico.toml` sets `enabled = false` for pico's own, also when pico's own is off by default.
- A plugin's settings are its `[plugins."<package>"]` table in `pico.toml`, without `enabled`. A plugin that sets `defaultEnabled: false` starts only with `enabled = true`.
- Code outside a plugin finds the plugin's files under `<home>/data/<package>/`, as the desktop app finds `@usepico/server`'s `server.json`.
