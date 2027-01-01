# @usepico/kernel-api

What a plugin is written against: its actions, the hooks other plugins can extend, and the plugin definition that ties them together.

A plugin `acme/todo` has an action `clean`, which runs its hook `trim` on a text. A second plugin registers a handler that trims the text, and a test runs both. The kernel's log lines are left out:

```ts
const str = Schema.String;
const Todo = Plugin.api("acme/todo", {
  actions: {
    clean: Action.define({
      description: "Return the cleaned text.",
      input: Schema.Struct({ text: str }),
      output: str,
    }),
  },
  hooks: { trim: Hook.define({ description: "Rewrite the text.", value: str, onFailure: "skip" }) },
});
const todo = Plugin.define(Todo, {
  setup: () =>
    Effect.succeed({
      clean: { run: ({ text }) => Hooks.run(Todo.hooks.trim, text, { plugins: "all" }) },
    }),
});
const trim = Plugin.define(Plugin.api("acme/trimmer", {}), {
  setup: () =>
    Hooks.on(Todo.hooks.trim, (text) => Effect.succeed(text.trim()), { stage: "filter" }),
});
Effect.gen(function* () {
  const call = Actions.call(Todo.actions.clean, { text: "  buy milk  " });
  console.log(JSON.stringify(yield* withKernel(Object.entries({ todo, trim }), call)));
});
```

```
"buy milk"
```

## How it behaves

- A plugin is named `<scope>/<name>`, and its actions and hooks `<scope>/<name>/<key>`, in lowercase kebab.
- A hook runs its handlers in four stages: `init`, `extend`, `filter` and `final`. [Hook stages](docs/hook-stages.md) says their order and what each may do.
- The kernel's own hooks are `pico/kernel/action-call`, `pico/kernel/start-check` and `pico/kernel/started`. Their descriptions in `src/kernel.ts` say how a handler acts on them.
- `withKernel` from `@usepico/kernel/testing` starts plugins in a test.

## Watch out

- Listening to a hook needs no `requires`. If the plugin that owns the hook is off, the handler never runs.
