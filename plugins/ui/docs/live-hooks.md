# Hooks that change while the window runs

A UI hook is a value that passes through the handlers of every loaded plugin. `pico/ui/theme`, `pico/ui/icons`, `pico/ui/links` and `pico/ui/new-tab` are UI hooks, and a plugin may define its own with `UiHook.define`.

## Add handlers

`hooks` of `UiPlugin.define` takes an array of handlers:

```ts
UiPlugin.define(api, {
  hooks: [Theme.on("extend", (tokens) => ({ ...tokens, radius: { light: "0", dark: "0" } }))],
});
```

A handler is pure: the window runs it again each time the value or the list of handlers changes, so it must give the same answer for the same value. It gets its own copy of the value, and what it changes in place reaches nothing else unless it returns that value. So a value of `UiHook.define` holds only data `structuredClone` copies: no functions and no class instances.

## Change handlers while the window runs

`hooks` may also be a `Stream` of whole arrays, each taking the place of the one before. Use it when the handlers depend on something that changes, such as a setting the user saves.

```ts
hooks: Stream.map(settingChanges, (color) => [Theme.on("extend", (tokens) => withAccent(tokens, color))]),
```

- The stream runs in the plugin's own services and starts at once. Whether the window waits for its first list depends on the hook: `pico/ui/theme` waits, and `pico/ui/first-open` never does. The description of each hook says which.
- Each new array runs every hook of the window again. A stream should give one only when its handlers change.
- A stream that ends or dies keeps the last array it gave. A stream that dies logs a warning.
