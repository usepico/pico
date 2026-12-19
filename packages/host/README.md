# @usepico/host

Decides which plugins start on a home, builtin or installed, and with what settings, then starts them on the kernel.

Owns: in the home, `user/pico.toml` with its `[plugins."<package>"]` tables and their `enabled` key, `state/plugins.json`, the installed plugins under `plugins/<package>/<version>/`, and each plugin's data directory `data/<package>/`.

Rules for other plugins:

- A plugin's settings are its `[plugins."<package>"]` table in `pico.toml`, without `enabled`. A plugin that sets `defaultEnabled: false` starts only with `enabled = true`.
- Code outside a plugin finds the plugin's files under `<home>/data/<package>/`, as `@usepico/server/client` finds `@usepico/server`'s `server.json`.
