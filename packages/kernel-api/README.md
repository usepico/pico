# @usepico/kernel-api

What a plugin is written against: its actions, the hooks other plugins can extend, and the plugin definition that ties them together.

A plugin `acme/todo` runs a hook before it stores a text. A second plugin tidies that text, and a test runs both. The kernel's log lines on stderr are left out:

```ts
const TodoApi = Plugin.api("acme/todo", {
  actions: {
    add: Action.define({
      description: "Add a todo and return the text stored.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.String,
    }),
  },
  hooks: {
    "before-add": Hook.define({
      description: "Runs with a todo's text before it is stored. A handler may rewrite the text.",
      value: Schema.String,
      onFailure: "skip",
    }),
  },
});
const todo = Plugin.define(TodoApi, {
  setup: () =>
    Effect.succeed({
      add: { run: ({ text }) => Hooks.run(TodoApi.hooks["before-add"], text, { plugins: "all" }) },
    }),
});
const tidy = Plugin.define(Plugin.api("acme/todo-tidy", {}), {
  setup: () =>
    Hooks.on(
      TodoApi.hooks["before-add"],
      (text) => Effect.succeed(text.trim().replaceAll(/\s+/gu, " ")),
      {
        stage: "filter",
      },
    ),
});

Effect.gen(function* () {
  const stored = yield* withKernel(
    [
      ["todo", todo],
      ["tidy", tidy],
    ],
    Actions.call(TodoApi.actions.add, { text: "  buy   milk  " }),
  );
  console.log(stored);
});
```

```
buy milk
```

## How it behaves

- A plugin is named `<scope>/<name>`, and its actions and hooks `<scope>/<name>/<key>`, in lowercase kebab.
- A hook runs its handlers in four stages. [Hook stages](docs/hook-stages.md) says their order and what each may do.
- The kernel's own hooks are `pico/kernel/action-call`, `pico/kernel/start-check` and `pico/kernel/started`. Their descriptions in `src/kernel.ts` say how a handler acts on them.
- `withKernel` from `@usepico/kernel/testing` starts plugins in a test.

## Watch out

- Listening to a hook needs no `requires`. If the plugin that owns the hook is off, the handler never runs.
