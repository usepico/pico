# @usepico/settings

Keeps the values of the settings that plugins declare, checks a new value before it saves it, and tells the plugin when its value changes. Secrets such as API keys go in your OS keychain.

A plugin declares a setting with a check, and a secret:

```ts
const days = { key: "acme/notes/days", title: "Days to keep notes", description: "…", schema: Schema.Int, default: 30 } as const;
const token = { key: "acme/notes/token", title: "Sync token", description: "…" } as const;

setup: () =>
  Effect.gen(function* () {
    yield* Setting.define(days);
    yield* Setting.check(days, (value) => Effect.succeed(value > 365 ? "At most 365 days." : null));
    yield* Secret.define(token);
  }),
```

The calls the Settings page makes:

```
save { set: { "acme/notes/days": 400 } } → {"_tag":"Refused","problems":[{"key":"acme/notes/days","path":[],"message":"At most 365 days."}]}
save { set: { "acme/notes/days": 90 } } → {"_tag":"Saved"}
get { key: "acme/notes/days" } → 90
secrets → [{"key":"acme/notes/token","isSet":false}]
secrets after save-secret → [{"key":"acme/notes/token","isSet":true}]
```

## How it behaves

- A key starts with the name of its plugin, as in `pico/relay/url`. Saved values are in `settings.db`. A save does all of it or none.
- A saved value its schema no longer accepts reads as the default, and `list` says why.
- [Using settings and secrets](docs/using.md) has the rules for plugin authors.

## Watch out

- A secret never appears in `list`, `get`, `watch` or `save`, and only its owner reads it.
- `keychain-id` in the data directory names this home's keychain entries. Without it every secret of the home reads as not set.
