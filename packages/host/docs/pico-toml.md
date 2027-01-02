# pico.toml

`<home>/user/pico.toml` turns plugins on and off. It has one table for each plugin package, and a table takes one key, `enabled`.

```toml
[plugins."@me/when"]
enabled = false
```

Every other setting is declared by the plugin that owns it and kept by `pico/settings`.

## Values of `enabled`

A plugin sets `defaultEnabled: false` in its `Plugin.define` options to stay off until the user turns it on.

Where the table says "starts", the plugin is chosen to start. It is still off when a plugin it requires is off, or when its checks or its setup fail.

| `enabled`           | A plugin that starts by default | A plugin with `defaultEnabled: false` |
| ------------------- | ------------------------------- | ------------------------------------- |
| `true`              | starts                          | starts                                |
| `false`             | off: "disabled in pico.toml"    | off: "disabled in pico.toml"          |
| no key, or no table | starts                          | off: "off by default"                 |
| not a boolean       | the start is refused            | the start is refused                  |

- `false` is a choice, not a problem. Another of pico's own plugins that is off only because it requires this one is off by that choice too.
- A value that is not a boolean, such as `"yes"`, fails like a syntax error with the file, the plugin and the key. A start that meets it is refused like any other: the daemon exits 79 and writes the file and the problem to `state/start-refused.json`. `usepico plugins check`, and the `restart` and `update` that check first while pico runs, exit 78. This holds for a plugin that is installed: one of pico's own, or one in `user/plugins/`. A table of a plugin that is not installed is a warning.
- `pico/daemon/switch` and `pico/daemon/switches` read a value that is not a boolean as off, and switching the plugin rewrites the value as a boolean where it can, so the settings page can repair it. Where it cannot, such as a value spanning several lines or one under a dotted key, the switch refuses and the person edits the file.
- Any other key in a table is a warning and changes nothing.

## pico/profiles

A start is refused when `@usepico/profiles` is on and fails its module, its setup or the setup time limit. It is not refused when `pico.toml` turns the plugin off, or when a plugin it requires is off. If a plugin it requires is off and the `@usepico/profiles` module does not load, the start is still refused, because what the module requires is unknown. `enabled = false` on `@usepico/profiles` is never refused.

The host decides this at the boot step before `pico/kernel/started`, so no plugin and no `pico.toml` setting removes it.

## A restricted start

`usepico daemon --restricted`, which `pico-launcher` starts after a normal start is refused with exit 79 or has failed twice, does not read `pico.toml`. It runs `@usepico/daemon` and the plugins in `restrictedPreset` (`packages/daemon/src/restricted-preset.ts`), each on, and no user plugin. Every other plugin is off as a problem, and its module is not imported. `pico.toml` stays as it is for the next normal start. Settings are kept by `pico/settings` and are still read.

## Files in the home

- `data/<package>/` is the data folder of each plugin that starts. Code outside a plugin finds the plugin's files there, as the desktop app finds `server.json` of `@usepico/server`.
- `state/plugin-faults.json` names the user plugin the daemon is loading and those that ended it. [User plugins](user-plugins.md) has the rules.
