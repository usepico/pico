# pico kernel

This document is the target for the pico kernel. pico is moving from `packages/core`, which runs
the agent loop, the transcript and sessions itself, to a microkernel that knows only plugins,
actions, calls and hooks. The loop, the transcript, sessions and model providers become ordinary
plugins. The user agreed to this design; a change to it needs the user's agreement, the same as
`docs/design.md`.

The kernel is built beside the old code. `packages/core`, `packages/plugin-api` and
`plugins/models` stay untouched until the switch PR at the end of the migration deletes them (see
[PR order](#pr-order)). Until then `docs/design.md` describes the code that runs, and this document
describes the kernel that will replace it. Where the two disagree about the kernel, this document
wins.

Code that exists is linked by file path and symbol. Code that does not exist yet is a sketch, and
the PR that builds it replaces the sketch with a link.

## Packages

- `packages/kernel-api` (`@pico/kernel-api`): the contract between the kernel and plugins. Types,
  service tags and the pure binding helpers `Plugin.api`, `Plugin.define`, `Action.query`,
  `Action.command`, `Hook.define` and `Decision`. It imports no other pico package
  (`scripts/check-deps.ts`, layer `kernel-api`). Its public entry is
  [packages/kernel-api/src/index.ts](../packages/kernel-api/src/index.ts).
- `packages/kernel` (`@pico/kernel`): the runtime. It imports only `kernel-api`. It does not exist
  yet; PRs 2 to 4 build it.

## What the kernel knows

The kernel knows four things:

1. **Plugins**: it orders them by `requires`, runs their setup, turns them off, and stops them.
2. **Actions**: the named capabilities plugins define, each a query or a command.
3. **Calls**: one execution of an action, its place in a call chain, its timeout and its one
   outcome.
4. **Hooks**: `action.call`, the only hook the kernel defines, and the hooks plugins define.

It knows no session, model, transcript, context, message or recovery. Those belong to plugins
(`pico/loop`, `pico/transcript`, `pico/sessions`, `pico/models`), which reach each other through
actions like any other plugin.

## The plugin API

A plugin has two entries: an `/api` entry with data only, which other plugins import, and a main
entry with its setup.

```ts
// acme/todo/api.ts
export const TodoApi = Plugin.api("acme/todo", {
  actions: {
    add: Action.command({
      description: "Add a todo.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ id: Schema.Int }),
    }),
    list: Action.query({ description: "List todos.", output: Schema.Array(Todo) }),
    changes: Action.query({ description: "Follow todo changes.", output: Todo, stream: true }),
  },
  hooks: { added: Hook.define(Todo) },
});
// TodoApi.actions.add.name === "todo_add"; TodoApi.hooks.added.name === "todo.added"
```

- `Plugin.api` binds names: an action is `<name>_<key>` unless its spec names itself, a hook is
  `<name>.<key>`, where `<name>` is the part of the plugin id after `/`. It rejects an id, key or
  name that breaks these rules, and an input whose JSON Schema root is not an object
  ([plugin.ts](../packages/kernel-api/src/plugin.ts), `Plugin.api`).
- An action spec has `description`, `name`, `timeout`, `input`, `output` and, for a query,
  `stream`. Any other field is a type error, the old agent fields `expose`, `session`,
  `replaySafe` and `delegates` among them ([action.ts](../packages/kernel-api/src/action.ts),
  `Action`). What the model sees is the loop's decision; recovery reruns queries and never
  commands.
- `Plugin.define(api, { defaultEnabled?, settings?, requires?, setup })` returns the definition the
  kernel runs. `setup` gets the decoded settings and returns one handler per action
  ([plugin.ts](../packages/kernel-api/src/plugin.ts), `Plugin.define`). There is no `optional`.

Services the kernel provides:

| Where the code runs                                 | Services                                    | Type                                                                |
| --------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------- |
| `setup`, and its finalizers                         | `PluginData`, `Hooks`, `Lifecycle`, `Scope` | [`SetupServices`](../packages/kernel-api/src/setup-services.ts)     |
| action handlers, hook handlers, `afterStartup` work | `PluginData`, `Hooks`, `Actions`, `Kernel`  | [`HandlerServices`](../packages/kernel-api/src/handler-services.ts) |

A setup cannot call an action: it has neither `Actions` nor `Kernel`. Work that needs to call
actions is registered with `Lifecycle.afterStartup` and starts after every setup returned.

## Only actions cross plugin boundaries

A plugin offers actions and hooks. It offers no services. Every call one plugin makes into another
goes through the kernel as an action call, so the `action.call` hook sees every call, and no second
channel exists that a policy plugin cannot see.

Listening to another plugin's hook needs only an import of its `/api` entry, and no `requires`.

## `requires` and the compile-time check

`requires` means one thing: without these plugins this plugin cannot run. The kernel uses it in two
places:

- **Setup order**: a plugin's setup runs after the setup of every plugin it requires, and its scope
  closes before theirs.
- **Cascade-off**: when a required plugin is off, this plugin is off too, with the reason
  `Requires`.

`Actions.find(def)` works on any plugin without declaring it, and returns `None` when that plugin
is off. Calls by name (`Kernel.call`) bypass `requires`, because the loop and the server hold only
names that came from the model or the wire.

Forgetting `requires` is a compile error. `Actions.call(def, …)` and `Actions.subscribe(def, …)`
put `Uses<def.plugin>` in the effect's requirements
([uses.ts](../packages/kernel-api/src/uses.ts), `Uses`;
[actions.ts](../packages/kernel-api/src/actions.ts), `Actions`). `Plugin.define` accepts a setup,
handlers, hook handlers and `afterStartup` work only when every `Uses` they carry names the plugin
itself or a plugin in its `requires`:

```ts
export const report = Plugin.define(ReportApi, {
  requires: [TodoApi],
  setup: () =>
    Effect.succeed({
      run: {
        run: () =>
          Effect.gen(function* () {
            const todos = yield* Actions.call(TodoApi.actions.list, {}); // ok: required
            const wait = yield* Actions.find(JobApi.actions.wait); // ok: find needs no requires
            yield* Kernel.call("job_wait", { seconds: 1 }); // ok: by name
            yield* Actions.call(JobApi.actions.wait, { seconds: 1 }); // type error: acme/job is not required
            return { count: todos.length };
          }),
      },
    }),
});
```

- The `Uses` of a hook handler (`Hooks.on`, `Hooks.actionCall.on`) and of `afterStartup` work flow
  into the setup's requirements, where the same check covers them. Those registrations also reject
  a handler that needs a service outside `HandlerServices`
  ([hooks.ts](../packages/kernel-api/src/hooks.ts), `Hooks`;
  [lifecycle.ts](../packages/kernel-api/src/lifecycle.ts), `Lifecycle`).
- TypeScript reports the error where the effect meets its expected type: on the setup's body,
  for a handler or a hook handler inside it. The message names the plugin id that is missing, for
  example ``This Effect requires a service that is missing from the expected Effect context:
  `Uses<"acme/job" & Brand<"PluginId">>` ``.
- An action whose plugin id is only known as `PluginId` matches no plugin's `requires`, so calling
  it through `Actions.call` does not compile.
- `Uses` is compile-time only. Nothing provides it; the kernel removes it from the requirements
  of the plugin code it runs.
- The same check covers the service instances: `const actions = yield* Actions` then
  `actions.call(…)`, and the `on` and `afterStartup` of a `Hooks` or `Lifecycle` instance, carry the
  same requirements as the static functions.
- `Plugin.define` accepts only what it can check: a plugin id known at compile time, and
  `requires` written as a tuple whose every element has one such id. A wide array such as
  `Array<typeof TodoApi | typeof JobApi>`, a union of tuples such as
  `readonly [] | readonly [typeof JobApi]`, an element whose type is a union of plugin APIs, and
  an API whose id is only a `string` or a pattern such as `` `acme/to${string}` `` are type errors.
  `Plugin.api` also rejects an action or hook map whose type is a union of maps, or whose keys are
  not known at compile time such as `Record<string, …>`, since `Plugin.define` would then ask for
  no handler for the keys it cannot see.
- The check trusts the declared type of `requires`. Two cases escape it: an options object held in
  a variable whose type makes `requires` optional, and a tuple changed after its type was fixed,
  such as `const requires: [typeof JobApi] = [JobApi]; requires.pop()`. The runtime check below
  catches both.
- The runtime check stays (sketch; PR 3 builds it). Bun strips types without checking them, so the
  kernel still fails an `Actions.call` or `Actions.subscribe` to a plugin outside `requires` as a
  defect.

## Boot

The host hands the kernel the plugins it found and turned on, each with whether it yields in a
conflict. The kernel then runs these steps (sketch; PR 2 builds them, porting the rules of
`docs/design.md` sections 13 and 14 minus providers):

1. Check the conflicts that need no setup: two plugins defining one action name, or one plugin
   defined twice (`DuplicateAction`), and a cycle in `requires` (`RequiresCycle`). A plugin that
   yields is turned off; a conflict among plugins that do not yield is a defect and boot fails.
2. Turn off every plugin whose required plugin is off (`Requires`), repeating until nothing
   changes.
3. Run each setup in `requires` order, each in its own `Scope`, with `PluginData` pointing at the
   plugin's data directory. A setup that fails (`SetupFailed`) or runs past 1 minute
   (`SetupTimedOut`) turns its plugin off, and step 2 runs again for the plugins that require it.
   Importing a plugin directory has the same 1-minute limit, in the host.
4. After every setup returned, check the hook order: `before`/`after` constraints no order
   satisfies (`HookOrder`). The plugins that yield in such a conflict are turned off, and every
   plugin that requires one of them, directly or not, is turned off with `Requires`, until no
   conflict is left. These plugins already ran their setup: the kernel removes their actions and
   hook handlers, then stops them in reverse setup order, so a plugin stops before the plugins it
   requires. Each scope gets 1 minute to close; a scope still closing after that keeps closing in a
   fiber of its own, and shutdown waits for it. Their `afterStartup` work never starts.
5. Record one status per plugin: on, or off with exactly one reason.
6. Start each plugin's `afterStartup` work in the plugin's scope.

## Per call

```ts
Kernel.call(name, input, { id?, under?, timeout?, settled? }): Effect<Outcome, E, Kernel>
Actions.call(def, input, { timeout?, under? }): Effect<Output, ActionFailed, Actions | Uses<Plugin>>
```

`Kernel.call` is the one dispatch ([kernel.ts](../packages/kernel-api/src/kernel.ts), `Kernel`).
The typed `Actions.call` wraps it: it checks `requires`, encodes the input, and turns a `Failure`
outcome into an `ActionFailed` with the matching reason (`Failed`, `Invalid`, `Denied`,
`Timeout`), while `interrupted` interrupts the caller
([call.ts](../packages/kernel-api/src/call.ts), `ActionFailed`, `Outcome`). One call runs these
steps (sketch; PR 3):

1. Find the action by name. An unknown name, a stream query called with `call`, or a query that is
   not a stream passed to `subscribe` is `invalid`.
2. Build the call's frame and chain (see [The call chain](#the-call-chain)). A chain deeper than
   16 is `invalid`.
3. Run the `action.call` handlers in order. The first `Block` makes the outcome `denied`;
   `Continue` passes its input to the next handler.
4. Decode the input with the action's schema. Excess fields and values outside the schema are
   `invalid`.
5. Run the handler once, under a timeout chosen in this order: the caller's `timeout`, the
   handler's `timeout(input)` or the spec's `timeout`, the kernel's default of 10 minutes. Past it
   the outcome is `timeout`.
6. Encode the output with the action's schema. The handler's `ActionFailed`, a defect, or an output
   that does not encode is `failed`.
7. Decide the one outcome and run `settled` (see [`settled`](#settled-the-conclusion-contract)).

`Actions.subscribe` and `Kernel.subscribe` run steps 1 to 4 for a stream query, then stream the
handler's items, each encoded with the output schema. `Kernel.catalog` lists every action of every
plugin that is on, with its JSON Schema input and its `render`.

### The call chain

```ts
interface Frame {
  id: CallId;
  action: ActionName;
  by: PluginId;
}
interface Call extends Frame {
  chain: ReadonlyArray<Frame>;
} // outermost first, without itself
```

([call.ts](../packages/kernel-api/src/call.ts), `Frame`, `Call`)

- The root of a chain is `call.chain[0] ?? call`, the parent is `call.chain.at(-1)`, and the depth
  is `call.chain.length + 1`, at most 16.
- `by` is the plugin that made the call. A websocket client reaches pico through a future
  `pico/server` plugin, so every caller is a plugin.
- A call made in the fiber of a handler joins that handler's call as a child without any option.
  A call made in another fiber, such as a repl's IPC listener or a plugin's background work, joins
  with `under: call`. The kernel checks that `under` is a call of the caller's own action that has
  not ended; otherwise the call is `invalid`. A call with neither is a root.
- A parent's end ends its children: when a call returns, fails, times out or is interrupted, every
  child that has not ended ends as `interrupted`, in whatever fiber it runs.

Example: the model asks the repl to run code, and the code calls bash.

```ts
// pico/loop → repl_run
{ id: "r7", action: "repl_run", by: "pico/loop", chain: [] }
// pico/repl → bash, from its IPC listener, with under: the r7 call
{ id: "r7/1", action: "bash", by: "pico/repl", chain: [{ id: "r7", action: "repl_run", by: "pico/loop" }] }
```

### `settled`: the conclusion contract

1. Each call gets exactly one `Outcome`, decided at one point: either the call ended, or the
   kernel stopped it because its caller, its parent or shutdown ended it.
2. When the call ended, `settled(outcome)` runs once at that moment, inside an uninterruptible
   region, on the caller's chain: a call `settled` makes is a sibling of the settled call, not its
   child.
3. A failure of `settled` returns to the caller as the error of `Kernel.call`. It is never dropped.

A call ends with every outcome the kernel decides while the caller still waits for it: the
handler's own outcome (`success` or `failed`), `timeout`, and the outcomes decided before any
handler starts, which are `invalid` (an unknown name, a chain deeper than 16, an input that does
not decode) and `denied`. `settled` runs for each of them. A call is stopped when its caller is
interrupted, its parent ends, or the kernel shuts down. Its outcome is then `interrupted`, and
`settled` does not run, because nobody waits for the result.

`settled` has the type `(outcome: Outcome) => Effect<void, E>`: it needs no service, so it cannot
use the caller's services through its requirements. A caller that calls again from `settled`
captures a `Kernel` before the call and calls by name through it. Because `settled` runs on the
caller's chain, that call is a sibling of the settled call
([examples.ts](../packages/kernel-api/test/examples.ts), `model`):

```ts
run: ({ name, input }, call) =>
  Effect.gen(function* () {
    const kernel = yield* Kernel;
    return yield* kernel.call(name, input, {
      under: call,
      settled: (outcome) => Effect.asVoid(kernel.call("audit_record", { tag: outcome._tag })),
    });
  });
```

The kernel has no transactions. A plugin that must record an outcome, such as the transcript
writing an action result, does it in `settled`. Writes that must land together use that plugin's
own storage transaction.

### Irreversible side effects

The kernel cannot see inside a handler. A handler whose side effect cannot be undone, such as
deleting a file or sending a message, puts the effect and its return in one uninterruptible region
itself:

```ts
run: ({ path }) => Effect.uninterruptible(Effect.as(removeFile(path), { removed: path }));
```

Otherwise an interruption that lands after the effect and before the return makes the outcome
`interrupted` for an effect that took place.

## Per hook

- **`action.call`**: `Hooks.actionCall.on(handler, options?)`. A handler receives every call and
  its input, and returns `Decision.continue(input)` or `Decision.block(message)`
  ([hooks.ts](../packages/kernel-api/src/hooks.ts), `Hooks`, `Decision`). It has no rule language;
  a policy plugin, such as a future guard, decides inside its handler. pico may run with no
  handler at all.
- **Plugin-defined hooks**: a plugin declares a hook in `Plugin.api(id, { hooks })` and runs it with
  `Hooks.run(hook, value)`. Other plugins listen with `Hooks.on(hook, handler, options?)`. The
  value passes from handler to handler, each returning the next value; nothing wraps anything.
- **Order**: `before` and `after` take plugin ids or `"*"`. A constraint no order satisfies turns
  the plugins that yield off at boot (`HookOrder`).
- **Failure**: each handler has a timeout, from its options or the default of 10 seconds. A handler
  that fails or times out is skipped: `Hooks.run` passes on the value it had, and `action.call`
  goes on to the next handler. Running a hook never fails.

PR 4 builds this; PR 3 builds `action.call`.

## Shutdown

Sketch; PR 2 and PR 3 build it.

1. Interrupt every call whose handler has not ended. Their outcome is `interrupted`.
2. Wait for every `settled` that already started, in whatever fiber its call ran.
3. Close each plugin's scope in reverse setup order, so a plugin closes before the plugins it
   requires. `afterStartup` work runs in the plugin's scope and ends with it.
4. Wait for setups and scopes that boot gave up on, which still run in fibers of their own.

## PR order

1. `packages/kernel-api` and this document: types and the contract, no runtime.
2. `packages/kernel`, plugin assembly: `requires` order, cascade-off, `yields` conflicts, the
   status table, the 1-minute import and setup limits, `PluginData` and `Lifecycle`.
3. `packages/kernel`, action execution: `Actions.call`, `find` and `subscribe`, `Kernel.call`,
   `subscribe` and `catalog`, the `Frame[]` chain with `under`, timeouts, the `action.call` hook,
   and `settled` on the caller's chain.
4. `packages/kernel`, plugin-defined hooks: `Hooks.run` and `Hooks.on`, `before`/`after` order,
   handlers that fail are skipped.
5. New plugins on `kernel-api`: transcript, sessions, loop, and models rewritten. This may take two
   or three PRs.
6. The switch: host, protocol and the daemon move onto the kernel; `packages/core`,
   `packages/plugin-api` and `plugins/models` are deleted.
