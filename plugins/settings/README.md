# @usepico/settings

Keeps the values of the settings that plugins declare in a database of its own, checks a new value before it is saved, and tells a plugin when its value changes. It also keeps the secrets that plugins declare in the OS keychain.

Owns: the term setting, a key such as `pico/relay/url` that starts with the name of the plugin that owns it; the hooks `define` and `check`; the actions `list`, `get`, `watch` and `save`; `settings.db` in its data directory, which holds the saved values; the term secret, a key of the same form that is not a setting, with the hook `define-secret`, the actions `secrets`, `save-secret` and `read-secret`, and `keychain-id` in its data directory, the random id that names this home's keychain entries; and `Setting` and `Secret` in `@usepico/settings/api`.

Rules for other plugins:

- Declare a setting with `Setting.define` in setup, and read it with `Setting.get` or `Setting.changes` where it is used. Setup cannot call actions, so a plugin that reads a value once, such as in a `pico/kernel/started` handler, declares `restart: true`.
- Only the plugin that owns a setting reads it, checks it with `Setting.check`, and acts on a change. A user plugin may keep a constant in its own code instead of a setting.
- A value is Json that its schema accepts. A saved value that the schema no longer accepts reads as the default, and `list` says why.
- A secret, such as an API key a person types, goes in `Secret.define`, never in a setting: every client can list every setting. Read it with `Secret.get` where it is used, which answers `Redacted` or null while it is not set and fails while the keychain cannot be read. Only the owning plugin reads it. The person sets it on the Settings page.
- A token that refreshes itself stays with its login plugin.
- A plugin that requires `SettingsApi` is off while `pico.toml` turns `@usepico/settings` off. `pico.toml` holds no other setting than `enabled`.
