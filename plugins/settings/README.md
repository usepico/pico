# @usepico/settings

Keeps the values of the settings that plugins declare, checks a new value before it saves it, and tells the plugin when its value changes. Secrets such as API keys go in your OS keychain.

A plugin declares a setting with a check (an excerpt of its code), and the Settings page saves values:

```ts
const days = {
  key: "acme/notes/days",
  title: "Days to keep notes",
  description: "Notes older than this are deleted.",
  schema: Schema.Int,
  default: 30,
} as const;

const notes = Plugin.define(Plugin.api("acme/notes", {}), {
  requires: [SettingsApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Setting.define(days);
      yield* Setting.check(days, (value) =>
        Effect.succeed(value > 365 ? "At most 365 days." : null),
      );
    }),
});
```

```
save { set: { "acme/notes/days": 400 }, reset: [] }
  → Refused: acme/notes/days "At most 365 days."
save { set: { "acme/notes/days": 90 }, reset: [] }
  → Saved
get { key: "acme/notes/days" }
  → 90
```

## How it behaves

- A key starts with the name of its plugin, as in `pico/relay/url`. Saved values are in `settings.db`. A save does all of it or none.
- A saved value its schema no longer accepts reads as the default, and `list` says why.
- A secret is declared with `Secret.define` and saved with `save-secret`. It never appears in `list`, `get`, `watch` or `save`, and only its owner reads it.
- [Using settings and secrets](docs/using.md) has the rules for plugin authors.

## Watch out

- Losing `keychain-id` in the data directory makes every secret of the home read as not set from the next start, because a new id names new keychain entries. A running pico keeps the name it read.
