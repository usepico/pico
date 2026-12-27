# @usepico/settings

Keeps the values of the settings that plugins declare in a database of its own, checks a new value before it is saved, and tells a plugin when its value changes.

Owns: the term setting, a key such as `pico/relay/url` that starts with the name of the plugin that owns it; the hooks `define` and `check`; the actions `list`, `get`, `watch` and `save`; `settings.db` in its data directory, which holds the saved values; and `Setting` in `@usepico/settings/api`.

Rules for other plugins:

- Declare a setting with `Setting.define` in setup, and read it with `Setting.get` or `Setting.changes` where it is used. Setup cannot call actions, so a plugin that reads a value once, such as in a `pico/kernel/started` handler, declares `restart: true`.
- Only the plugin that owns a setting reads it, checks it with `Setting.check`, and acts on a change. A user plugin may keep a constant in its own code instead of a setting.
- A value is Json that its schema accepts. A saved value that the schema no longer accepts reads as the default, and `list` says why.
- No secret goes in a setting: every client can list every value.
- A plugin that requires `SettingsApi` is off while `pico.toml` turns `@usepico/settings` off. `pico.toml` holds no other setting than `enabled`.
