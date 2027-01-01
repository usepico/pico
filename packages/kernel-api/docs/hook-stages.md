# Hook stages

A plugin that owns a hook calls `Hooks.run(hook, value, { plugins })`. Each handler gets the value the one before returned, and the last one's value is the result. A handler registers with `Hooks.on(hook, handler, { stage })`.

```ts
// acme/todo-tidy rewrites the text that acme/todo stores
Hooks.on(TodoApi.hooks["before-add"], (text) => Effect.succeed(text.trim()), { stage: "filter" });
```

## Order

The handlers run stage by stage: `init`, `extend`, `filter`, `final`. Within a stage they run in the order of the plugin names, and one plugin's handlers in the order it registered them. There is no other priority.

## What each stage may do

- `init` decides what the value is made of. It may add, remove or change anything. An `init` handler does not rely on another `init` handler's result.
- `extend` only appends to the value and keeps what is there.
- `filter` only removes or changes what is there, whole items or parts of them. It sees all that `init` and `extend` produced. Its result does not depend on what another `filter` handler removed or changed.
- `final` sees the finished value and returns it unchanged, or fails. It may start background work and does not wait for it.

## Who runs

- `plugins` names the plugins whose handlers run: some plugins, or `"all"` for every plugin that is on, the ones `Kernel.plugins` lists. A plugin that is not on adds nothing.
- Register a handler in the plugin's setup: a registration later dies. A handler that fails or throws, runs past its timeout (10 seconds unless it sets one) or returns a value the hook's schema rejects is skipped when the hook has `onFailure: "skip"`. With `"fail"` it stops the hook, and `Hooks.run` fails with `HookFailed`.
