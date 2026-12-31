# Using settings and secrets

## A setting

- Declare it with `Setting.define` in `setup`. Read it with `Setting.get`, or `Setting.changes` for each new value, where you use it.
- Setup cannot call actions. A plugin that reads a value once, such as in a `pico/kernel/started` handler, declares `restart: true`. `list` then shows `needsRestart` until the value is the one this start began with.
- A value is Json that its schema accepts. Check more with `Setting.check`, which runs on save.
- Only the plugin that owns a setting reads it, checks it and acts on a change.
- A user plugin may keep a constant in its own code instead of a setting.

## A secret

- A secret, such as an API key a person types, goes in `Secret.define`, never in a setting: every client can list every setting.
- Read it with `Secret.get` where you use it. It answers a `Redacted` value, or `null` while it is not set, and fails while the keychain cannot be read.
- Only the plugin that owns a secret reads it. The person sets it on the Settings page.
- A token that refreshes itself stays with its login plugin.

## Turning the plugin off

A plugin that requires `SettingsApi` is off while `pico.toml` turns `@usepico/settings` off. `pico.toml` holds no other setting than `enabled`.
