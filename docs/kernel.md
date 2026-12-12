# pico kernel

This document is the target for the pico kernel. pico is moving from `packages/core`, which runs
the agent loop, the transcript and sessions itself, to a microkernel that knows only plugins,
actions, calls and hooks. The loop, the transcript and model providers become ordinary plugins,
and sessions split between the transcript and `pico/loop`, the plugin that runs the loop. The
user agreed to this design; a change to it needs the user's agreement, the same as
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
  service tags, the kernel's own API `KernelApi`, and the pure binding helpers `Plugin.api`,
  `Plugin.define`, `Action.query`, `Action.command`, `Hook.define` and `Decision`. It imports no
  other pico package
  (`scripts/check-deps.ts`, layer `kernel-api`). Its public entry is
  [packages/kernel-api/src/index.ts](../packages/kernel-api/src/index.ts).
- `packages/kernel` (`@pico/kernel`): the runtime. It imports only `kernel-api`
  (`scripts/check-deps.ts`, layer `kernel`). Its public entry is
  [packages/kernel/src/index.ts](../packages/kernel/src/index.ts), described in
  [The entry](#the-entry). PR 2 built plugin assembly, PR 3 action execution, and PR 4
  plugin-defined hooks and the `pico/kernel/action-call` hook.

## What the kernel knows

The kernel knows four things:

1. **Plugins**: it orders them by `requires`, runs their setup, turns them off, and stops them.
2. **Actions**: the named capabilities plugins define, each a query or a command.
3. **Calls**: one execution of an action, its place in a call chain, its timeout and its one
   outcome.
4. **Hooks**: the two hooks the kernel defines, `pico/kernel/action-call` and
   `pico/kernel/started`, and the hooks plugins define.

It knows no session, model, transcript, context, message or recovery. Those belong to plugins
(`pico/loop`, `pico/transcript`, `pico/models`), which reach each other through actions like any
other plugin.

## The plugin API

A plugin has two entries: an `/api` entry with data only, which other plugins import, and a main
entry with its setup. The example in [packages/kernel-api/example](../packages/kernel-api/example)
shows a whole plugin, `acme/todo`, with its `/api` entry
[todo-api.ts](../packages/kernel-api/example/todo-api.ts) and its main entry
[todo.ts](../packages/kernel-api/example/todo.ts). Two plugins use it and import only its `/api`
entry: [todo-tidy.ts](../packages/kernel-api/example/todo-tidy.ts) listens to its hook, and
[todo-stats.ts](../packages/kernel-api/example/todo-stats.ts) calls its actions. The example
typechecks in CI, and [call.ts](../packages/kernel/demo/call.ts) runs it: `acme/todo/add` stores
the text `acme/todo-tidy` tidied, and `acme/todo/changes` emits the new todo. The `/api` entry:

```ts
export const TodoApi = Plugin.api("acme/todo", {
  actions: {
    add: Action.command({
      description: "Add a todo with the given text, and return the new todo's id.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ id: Schema.Int }),
    }),
    list: Action.query({
      description: "List every todo, oldest first.",
      output: Schema.Array(Todo),
    }),
    changes: Action.query({
      description: "Each todo as it is added, starting with the next one.",
      stream: true,
      output: Todo,
    }),
  },
  hooks: {
    "before-add": Hook.define({
      description:
        "Runs with a new todo's text before the todo is stored. A handler may rewrite the text; the todo is stored with the text the last handler returns.",
      value: Schema.String,
      onFailure: "skip",
    }),
  },
});
// TodoApi.actions.add.name === "acme/todo/add"; TodoApi.hooks["before-add"].name === "acme/todo/before-add"
```

- Every name is lowercase kebab segments joined by `/`. A plugin name is `<scope>/<name>`, two
  segments. An action or a hook is `<plugin name>/<key>`, three segments, where the key is one kebab
  segment. `Plugin.api` binds these names and rejects, at compile time and at runtime, a name or a
  key that breaks these rules (such as `log_entries`, `logEntries`, `log.entries`, `log/entries` or
  an empty key), an action and a hook with the same key, and an input whose JSON Schema root is not
  an object ([plugin.ts](../packages/kernel-api/src/plugin.ts), `Plugin.api`). The `ActionName`
  schema, which decodes the action names in a `Call` and its chain, accepts only the three-segment
  form ([names.ts](../packages/kernel-api/src/names.ts), `ActionName`).
- So a name alone identifies one thing: the plugins the kernel gets have distinct names (see
  [Names and implementations](#names-and-implementations)), a plugin name has two segments and
  every other name three, and one plugin gives an action and a hook different keys. Two plugins
  cannot define the same action name; the only name conflict left is a duplicate plugin name.
- An action spec has `description`, `timeout`, `input`, `output` and, for a query, `stream`. Any
  other field is a type error: `name`, since a spec cannot rename its action, and the old agent
  fields `expose`, `session`, `replaySafe` and `delegates`
  ([action.ts](../packages/kernel-api/src/action.ts), `Action`). What the model sees is the loop's
  decision; recovery reruns queries and never commands.
- A hook spec has a `description`, a `value` schema, the type the hook runs with and each
  handler returns, and `onFailure`, `"skip"` or `"fail"`, which says what a handler that breaks
  does to the hook (see Failure in [Per hook](#per-hook)). All three are required, with no
  default, and any other field is a type error. For a plugin written in JavaScript, which no
  compiler checks, `Hook.define` throws on a missing or unknown `onFailure`, such as `a hook spec
  must have onFailure: "skip" or "fail", but this one has no onFailure`
  ([hooks.ts](../packages/kernel-api/src/hooks.ts), `Hook`). The description says when the hook
  runs and what a handler may change in the value; `Plugin.api` binds it onto the hook with its
  name and plugin, and keeps the policy in the hook's type, `HookDef<A, Name, "skip">` or
  `HookDef<A, Name, "fail">`.
- `Plugin.define(api, { defaultEnabled?, settings?, requires?, setup })` returns the definition the
  kernel runs. `setup` gets the decoded settings and returns one handler per action
  ([plugin.ts](../packages/kernel-api/src/plugin.ts), `Plugin.define`). There is no `optional`.
- A handler has `run` and, for an action whose spec fixes no timeout, `timeout(input)`. Any other
  field, a handler for a key with no action, or a missing handler is a type error. An action's
  output is data; turning it into text for a model is a concern of the loop, in a later PR.
- The `run` of a stream query's handler returns an Effect that sets up the stream and returns it:
  `Effect<Stream<Out, ActionFailed>, ActionFailed, Scope>`, plus the handler's services
  ([action.ts](../packages/kernel-api/src/action.ts), `StreamHandler`). The setup is where the
  handler starts listening, such as a subscription to a `PubSub`, so the stream misses nothing
  published once the setup returns. What the setup acquires in its `Scope` lives as long as the
  subscription. A stream handler has no `timeout`.

Services the kernel provides:

| Where the code runs                             | Services                         | Type                                                                |
| ----------------------------------------------- | -------------------------------- | ------------------------------------------------------------------- |
| `setup`, and its finalizers                     | `PluginData`, `Hooks`, `Scope`   | [`SetupServices`](../packages/kernel-api/src/setup-services.ts)     |
| action handlers and hook handlers               | `PluginData`, `Hooks`, `Actions` | [`HandlerServices`](../packages/kernel-api/src/handler-services.ts) |
| the same, in a plugin that requires `KernelApi` | also `Kernel`                    | [`Kernel`](../packages/kernel-api/src/kernel.ts)                    |

A setup cannot call an action: it has neither `Actions` nor `Kernel`. The kernel runs a setup,
its finalizers, its hook handlers and its action handlers with the plugin's own services plus
Effect's runtime references, such as the clock, the loggers and the tracer, and with no other
service of the caller, so `Effect.serviceOption(Actions)` or `Effect.serviceOption(Kernel)` in a
setup returns `None` ([own-services.ts](../packages/kernel/src/own-services.ts),
`withOwnServices`). An action handler and a hook handler get `Actions`, and `Kernel` when their
plugin requires `KernelApi`, both bound to that plugin as the caller
([caller.ts](../packages/kernel/src/caller.ts), `callerServices`). Work that needs to call
actions once every plugin is set up goes in a handler of the `pico/kernel/started` hook. That
handler follows the rules of every hook handler, including the 10-second default timeout, so long
work is forked into the setup's scope, where it runs until the plugin stops. Here a plugin follows
`acme/todo/changes` to keep the latest todo, which one of its handlers reads. The snippet is a
sketch; `forksIntoSetupScope` in
[accepted.type-test.ts](../packages/kernel-api/test/types/accepted.type-test.ts) checks the same
pattern on a test plugin's stream, and `following` in
[chain.ts](../packages/kernel/test/chain.ts) runs it in
[subscription.test.ts](../packages/kernel/src/subscription.test.ts):

```ts
setup: () =>
  Effect.gen(function* () {
    const scope = yield* Scope.Scope;
    const latest = yield* Ref.make<Option.Option<Todo>>(Option.none());
    const keepLatest = Effect.scoped(
      Effect.flatMap(Actions.subscribe(TodoApi.actions.changes, {}), (todos) =>
        Stream.runForEach(todos, (todo) => Ref.set(latest, Option.some(todo))),
      ),
    );
    yield* Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(Effect.forkIn(keepLatest, scope)));
    return { latest: { run: () => Ref.get(latest) } };
  });
```

## Names and implementations

A plugin name is a contract. An id names one implementation of it. `kernel-api` and the kernel
know only names; the host owns ids.

| By name (contract)                                                | By id (implementation)                                           |
| ----------------------------------------------------------------- | ---------------------------------------------------------------- |
| `Plugin.api("pico/transcript")`                                   | where the code comes from: a builtin package or a user directory |
| action and hook names, such as `pico/transcript/write`            | its `pico.toml` table, with `enabled` and settings               |
| `requires`, `Actions.call`, `Uses<…>`                             | its data directory                                               |
| `Frame.by`, hook `before` and `after`, the reserved `pico/kernel` | its row in the status table                                      |
| the kernel knows only this column                                 | the host owns this column                                        |

The host's part is planned for the switch PR ([PR order](#pr-order)) and is not built yet
(sketch):

- An implementation's id is the package name in its `package.json`, such as `@pico/transcript` or
  `@acme/transcript-pg`. Plugin directories already require a `package.json`
  ([plugin-dirs.ts](../packages/host/src/plugin-dirs.ts), `required`).
- `pico.toml` tables are keyed by id: `[plugins."@acme/transcript-pg"]` holds `enabled` and the
  settings. There is no `use =` key. To swap in your own implementation of a name, turn the
  builtin off and turn yours on.
- Two enabled implementations of the same name are a duplicate-name conflict. Both are turned
  off, each with a reason that names the other implementations' ids. A builtin gets no
  preference. The plugins that require that name are then turned off by the usual `requires`
  cascade ([Boot](#boot), step 2), and the daemon still starts.
- Each id has its own data directory, such as `<data>/@acme/transcript-pg/`; an `@` in a path is
  fine, as in `node_modules` scopes. `PluginData.dir` is the directory of the implementation that
  runs.
- A directory plugin ships as a built bundle. Its maintainer builds it with
  `bun build --target=bun` and marks `effect`, its subpaths and `@pico/kernel-api` as external,
  for example
  `bun build src/index.ts --target=bun --external effect --external 'effect/*' --external '@pico/kernel-api'`.
  The bundle carries its own copy of its npm dependencies and of any other plugin's `/api` it
  imports, such as `@pico/transcript/api`, so pico never manages `node_modules`.
- The host maps only `effect` and `@pico/kernel-api` to the daemon's copies.
- A bundled `/api` copy is fixed when the plugin is built. When it drifts from the implementation
  that runs in a way the running schema rejects, the call fails to decode and concludes `Invalid`,
  so a breaking drift shows. A compatible change still decodes, such as a running implementation
  that added an optional input field, called by a plugin whose bundled copy predates it.
- Where a directory plugin's bundle entry file lives is host work for the switch PR.
- Builtins stay builtins: they ship with the daemon and have npm dependencies that pico never
  installs.

Today the host still identifies a plugin by the `<scope>/<name>` id that `Plugin.define` gives it,
imports a directory plugin's `src/index.ts`
([plugin-dirs.ts](../packages/host/src/plugin-dirs.ts), `required`), and shares `effect` and
`@pico/plugin-api` with plugins ([shared-modules.ts](../packages/host/src/shared-modules.ts),
`sharedPackages`). When a directory plugin has a builtin's id, today's `DuplicateId` turns off the
directory plugin and keeps the builtin (`docs/design.md` section 14;
[plugin-conflict.ts](../packages/host/src/plugin-conflict.ts), `idClashes`); the duplicate-name
conflict above turns both off instead.

## The kernel is a plugin

The kernel has a plugin API of its own, with the name `pico/kernel` and two hooks
([kernel.ts](../packages/kernel-api/src/kernel.ts), `KernelApi`):

```ts
export const KernelApi = Plugin.api("pico/kernel", {
  hooks: {
    "action-call": Hook.define({
      description: "Runs before each action call, …",
      value: ActionCall,
      onFailure: "fail",
    }),
    started: Hook.define({
      description: "Runs once, after every plugin's setup has returned. …",
      value: Schema.Void,
      onFailure: "skip",
    }),
  },
});
```

The block shortens the two descriptions; the full text is in
[kernel.ts](../packages/kernel-api/src/kernel.ts), `KernelApi`. Each hook's description states the
rules in [Per hook](#per-hook), so a plugin author reads them where the hook is defined.

- `pico/kernel` has no `Plugin.define`. It is always on and cannot be turned off. Its name is
  reserved: `Plugin.define` rejects an API with the name `pico/kernel`, at compile time and at
  runtime ([plugin.ts](../packages/kernel-api/src/plugin.ts), `Plugin.define`). A plugin that
  claims `pico/kernel` is a duplicate name, and the kernel turns it off
  ([setup-order.ts](../packages/kernel/src/setup-order.ts), `setupOrder`); the host will too
  (sketch; the switch PR).
- Calling by name needs `requires: [KernelApi]`
  ([dispatch.ts](../packages/kernel-api/example/dispatch.ts) is a plugin that calls by name). `Kernel.call`, `Kernel.subscribe` and
  `Kernel.catalog` carry `Uses<"pico/kernel">`, and so do the methods of a `Kernel` instance,
  however a plugin got it: `yield* Kernel` or `Effect.serviceOption(Kernel)`. The `Kernel`
  service itself is offered only to plugins that require `KernelApi`, so `yield* Kernel` without
  it does not compile either. Because `pico/kernel` is always on, the requirement never turns a
  plugin off.
- `Actions`, `Hooks` and `PluginData` need no `requires`.
- Only the kernel runs its two hooks. A plugin that calls `Hooks.run` on a `pico/kernel/*` hook is
  a defect, as it is on any hook its own API does not define (see [Per hook](#per-hook);
  [hooks.ts](../packages/kernel/src/hooks.ts), `hooksFor`). Plugins listen to them with `Hooks.on`,
  like any other hook.

## Only actions cross plugin boundaries

A plugin offers actions and hooks. It offers no services. Every call one plugin makes into another
goes through the kernel as an action call, so the `pico/kernel/action-call` hook sees every call
and every subscription ([action-call.ts](../packages/kernel/src/action-call.ts), `checkCall`), and
no second channel exists that a policy plugin cannot see.

Listening to another plugin's hook needs only an import of its `/api` entry, and no `requires`.

## `requires` and the compile-time check

`requires` means one thing: without these plugins this plugin cannot run. The kernel uses it in two
places:

- **Setup order**: a plugin's setup runs after the setup of every plugin it requires, and its scope
  closes before theirs.
- **Cascade-off**: when a required plugin is off, this plugin is off too, with the reason
  `Requires`.

`Actions.find(def)` works on any plugin without declaring it, and returns `None` when that plugin
is off. Calls by name (`Kernel.call`) need only `requires: [KernelApi]`, not the callee in
`requires`, because the loop and the server hold only names that came from the model or the wire.

Forgetting `requires` is a compile error. `Actions.call(def, …)` and `Actions.subscribe(def, …)`
put `Uses<def.plugin>` in the effect's requirements
([uses.ts](../packages/kernel-api/src/uses.ts), `Uses`;
[actions.ts](../packages/kernel-api/src/actions.ts), `Actions`). `Plugin.define` accepts a setup,
handlers and hook handlers only when every `Uses` they carry names the plugin itself or a plugin in
its `requires`:

```ts
export const report = Plugin.define(ReportApi, {
  requires: [TodoApi, KernelApi],
  setup: () =>
    Effect.succeed({
      summary: {
        run: () =>
          Effect.gen(function* () {
            // ok: acme/todo is required
            const todos = yield* Actions.call(TodoApi.actions.list, {});
            // ok: find needs no requires, and answers None while acme/job is off
            const pending = yield* Actions.find(JobApi.actions.pending);
            const jobs = Option.isSome(pending) ? (yield* pending.value({})).length : 0;
            // ok: a call by name, with KernelApi required
            const today = yield* Kernel.call("acme/calendar/today", {});
            if (today._tag === "Failure")
              return yield* Effect.fail(ActionFailed.failed(today.message));
            const events = today.output;
            // type error: acme/job is not required
            const failed = yield* Actions.call(JobApi.actions.failed, {});
            return { todos: todos.length, jobs, events, failedJobs: failed.length };
          }),
      },
    }),
});
```

- [todo-stats.ts](../packages/kernel-api/example/todo-stats.ts) calls `acme/todo/list` with
  `requires: [TodoApi]`. Type tests pin the compile-time rules below:
  [requires.type-test.ts](../packages/kernel-api/test/types/requires.type-test.ts) the calls,
  the setup and the shape of `requires`,
  [kernel.type-test.ts](../packages/kernel-api/test/types/kernel.type-test.ts) the calls by name,
  [handlers.type-test.ts](../packages/kernel-api/test/types/handlers.type-test.ts) the services a
  hook handler may use, and
  [specs.type-test.ts](../packages/kernel-api/test/types/specs.type-test.ts) the union and
  open-keyed maps. Three bullets are not compile-time rules: that the kernel removes `Uses`, the
  cases that escape the check, and the runtime check.
  [actions.test.ts](../packages/kernel/src/actions.test.ts) pins the runtime check on a tuple
  changed after its type was fixed.
- `requires` lets handlers and hook handlers call a plugin; it never lets the setup call one. The
  setup gets no `Actions` service, so an `Actions.call` written directly in a setup, in work it
  forks or in its finalizers fails to compile whether or not its target is in `requires`.
- The `Uses` of a hook handler flow into the setup's requirements through `Hooks.on`, where the
  same check covers them. That holds for the kernel's hooks too, and for work a
  `pico/kernel/started` handler forks. A hook handler that uses `Kernel` adds
  `Uses<"pico/kernel">` to the setup's requirements instead of `Kernel`, so the setup itself still
  cannot call by name. `Hooks.on` also rejects a handler that needs a service other than the
  handler services and `Kernel` ([hooks.ts](../packages/kernel-api/src/hooks.ts), `Hooks`).
- TypeScript reports the error where the effect meets its expected type: on the setup's body,
  for a handler or a hook handler inside it. The message names the plugin missing from `requires`,
  for example ``This Effect requires a service that is missing from the expected Effect context:
  `Uses<"acme/job" & Brand<"PluginName">>` ``.
- An action whose plugin name is only known as `PluginName` matches no plugin's `requires`, so
  calling it through `Actions.call` does not compile.
- `Uses` is compile-time only. Nothing provides it; the kernel removes it from the requirements
  of the plugin code it runs ([plugin.ts](../packages/kernel/src/plugin.ts), `enter`;
  [action-table.ts](../packages/kernel/src/action-table.ts), `handlersOf`).
- The same check covers the service instances: `const actions = yield* Actions` then
  `actions.call(…)`, the `on` of a `Hooks` instance, and the methods of a `Kernel` instance carry
  the same requirements as the static functions, however the plugin got the instance.
- `Plugin.define` accepts only what it can check: a plugin name known at compile time, and
  `requires` written as a tuple whose every element has one such name. A wide array such as
  `Array<typeof TodoApi | typeof JobApi>`, a union of tuples such as
  `readonly [] | readonly [typeof JobApi]`, an element whose type is a union of plugin APIs, and
  an API whose name is only a `string` or a pattern such as `` `acme/to${string}` `` are type
  errors. `Plugin.api` also rejects an action or hook map whose type is a union of maps, or whose
  keys are not known at compile time such as `Record<string, …>`, since `Plugin.define` would then
  ask for no handler for the keys it cannot see.
- The check trusts the declared type of `requires`. Two cases escape it: an options object held in
  a variable whose type makes `requires` optional, and a tuple changed after its type was fixed,
  such as `const requires: [typeof JobApi] = [JobApi]; requires.pop()`. The runtime check below
  catches both.
- The runtime check stays. Bun strips types without checking them, so the kernel still fails an
  `Actions.call` or `Actions.subscribe` to a plugin outside `requires` as a defect
  ([actions.ts](../packages/kernel/src/actions.ts), `actionsFor`). It offers `Kernel` only to a
  plugin whose `requires` holds `KernelApi`, so a use of `Kernel` by any other plugin is a defect
  too: Effect's own for a missing service ([caller.ts](../packages/kernel/src/caller.ts),
  `callerServices`). In a handler, either defect makes the call conclude `failed`.

## Boot

The host hands the kernel the plugins it found and turned on. No plugin is preferred, and no
conflict among them is a defect: a conflict turns off the plugins whose own name, `requires` or
`before`/`after` form it, the plugins that require them follow by the `Requires` cascade, and boot
goes on. The kernel runs these steps, porting the rules of `docs/design.md` sections 13 and 14 minus
providers ([boot.ts](../packages/kernel/src/boot.ts), `boot`):

1. Check the conflicts that need no setup. A plugin whose name another plugin handed in also has,
   and a plugin that claims `pico/kernel`, is turned off with `DuplicateName`. The host turns off
   duplicate names before it hands the plugins over (planned for the switch PR; see
   [Names and implementations](#names-and-implementations)), so this catches what reaches the
   kernel anyway. Then every plugin on a cycle in `requires` among the plugins left, a plugin that
   requires itself included, is turned off with `RequiresCycle`. Its reason names the shortest
   cycle through it, the first by plugin name among cycles of that length, so the reasons do not
   depend on the order the plugins were handed in
   ([setup-order.ts](../packages/kernel/src/setup-order.ts), `setupOrder`;
   [topo-sort.ts](../packages/kernel/src/topo-sort.ts), `shortestCycle`). A plugin that requires a
   plugin on a cycle without being on one is turned off in step 2. Action names cannot conflict,
   since each starts with its plugin's name.
2. Turn off every plugin whose required plugin is off (`Requires`), repeating until nothing
   changes. `pico/kernel` is always on, so `requires: [KernelApi]` never turns a plugin off.
3. Run each setup in `requires` order, and by plugin name where `requires` leaves the order open,
   each in its own `Scope`, with `PluginData` pointing at the data directory of the
   implementation that runs, which the host chooses by its id. A setup that fails (`SetupFailed`)
   or runs past 1 second (`SetupTimedOut`) turns its plugin off, its scope closes at once, and step
   2 runs again for the plugins that require it. A setup that runs past 1 second is interrupted;
   if it ignores the interruption it keeps running in a fiber of its own, and shutdown waits for
   it. A setup only opens what it needs and registers its handlers and hook handlers; slow work,
   such as migrating old data, is the plugin's own to move into the background (see
   [Slow setup work](#slow-setup-work)). The kernel registers the handler a setup returns for each
   of its plugin's action keys; the types enforce the handler's shape
   ([action-table.ts](../packages/kernel/src/action-table.ts), `handlersOf`). `Hooks.on` works only
   while its plugin's setup runs; a call after the setup returned is a defect
   ([hook-registry.ts](../packages/kernel/src/hook-registry.ts), `hookRegistry`). Importing a
   plugin directory has a 1-minute limit, in the host.
4. After every setup returned, check the hook order of every hook, the kernel's and those plugins
   define: `before`/`after` constraints no order satisfies (`HookOrder`). A conflict turns off
   the plugins whose own `before`/`after` constraints form it; a plugin only named in a
   constraint stays on. In a cycle of constraints, that is each plugin whose handler's `before`
   or `after` makes one of the cycle's links; the order a plugin registered its handlers in
   counts against nobody. A handler that asks for both `before: "*"` and `after: "*"` turns its
   own plugin off, and a constraint that a group (`"*"`) contradicts turns off the plugin that
   set it. A plugin in several conflicts keeps the first, by hook name, with group conflicts
   before cycles ([hook-order.ts](../packages/kernel/src/hook-order.ts), `hookOrder`). Every
   plugin that requires one of them, directly or not, is turned off with `Requires`, and the
   check runs again until no conflict is left. These plugins already ran their setup: the kernel
   removes their actions and hook handlers, then stops them in reverse setup order, so a plugin
   stops before the plugins it requires. Each scope gets 1 second to close; a scope still closing
   after that keeps closing in a fiber of its own, and shutdown waits for it. Their
   `pico/kernel/started` handlers never run.
5. Record one status per plugin: on, or off with exactly one reason
   ([plugin-statuses.ts](../packages/kernel/src/plugin-statuses.ts), `OffReason`).
6. Run the `pico/kernel/started` hook once, with no value
   ([run-hook.ts](../packages/kernel/src/run-hook.ts), `runHook`). A handler past its timeout is
   interrupted; if it ignores the interruption it keeps running in a fiber of its own, the hook
   goes on, and shutdown waits for it. When the boot is interrupted, the handler that runs is
   interrupted too, even when the interruption comes as the handler starts.

### Slow setup work

A setup that needs slow work before its handlers can answer forks that work into its scope and
returns at once. It completes a `Deferred` when the work ends, and each handler waits for it
([notes.ts](../packages/kernel/test/notes.ts), `notes`):

```ts
export const notes = (migrate: Effect.Effect<Db, ActionFailed>) =>
  Plugin.define(NotesApi, {
    setup: () =>
      Effect.gen(function* () {
        const ready = yield* Deferred.make<Db, ActionFailed>();
        yield* Effect.forkScoped(Deferred.into(migrate, ready));
        return {
          list: {
            run: () =>
              Effect.gen(function* () {
                const db = yield* Deferred.await(ready);
                return db.notes;
              }),
          },
        };
      }),
  });
```

A call that arrives before the work ends waits for it. When the work fails, the calls that wait
for it fail with its error, and the plugin stays on. The work ends with the plugin's scope. The
kernel offers nothing for this on purpose: the pattern is a few lines of plain Effect.

### The entry

The host boots the kernel through one scoped layer
([layer.ts](../packages/kernel/src/layer.ts), `layer`). It is host-facing: no plugin imports
`@pico/kernel`.

```ts
import { layer } from "@pico/kernel";

layer({ plugins, onBootStep? }): Layer<PluginStatuses | ActionTable>

// one entry per plugin the host turned on (plugin.ts, Enabled)
{
  definition: todo,                    // a Plugin.define value
  settings: {},                        // decoded by the host; setup gets this value unchanged
  dataDir: "/home/me/.pico/data/@acme/todo", // PluginData.dir, used as given
}
```

- `dataDir` is used as given. The kernel never touches the filesystem; the host creates the
  directory.
- `PluginStatuses` holds one row per plugin handed in, in the order they were handed in:
  `{ plugin, status }`, where `plugin` is the entry itself and `status` is `{ _tag: "On" }` or
  `{ _tag: "Off", reason }`. Two entries with one name get two rows.
  `offMessage(reason)` words a reason, such as `it requires acme/todo, which is not on`
  ([plugin-statuses.ts](../packages/kernel/src/plugin-statuses.ts), `PluginStatuses`,
  `offMessage`).
- `ActionTable` maps each action name of a plugin that is on to its handler, which calls run
  ([action-table.ts](../packages/kernel/src/action-table.ts), `ActionTable`; see
  [Per call](#per-call)). The layer offers no way to call an action: every caller is a plugin, and
  the switch PR decides how the server calls.
- `onBootStep` hears `SetUp` before each setup, `Stop` before each plugin step 4 stops, and
  `Started` before the `pico/kernel/started` hook runs, so the daemon can print boot progress
  ([boot-step.ts](../packages/kernel/src/boot-step.ts), `BootStep`).
- Building the layer runs Boot. Closing its scope runs Shutdown.

[packages/kernel/demo/boot.ts](../packages/kernel/demo/boot.ts) boots the example plugins and
fixtures for each conflict through this entry and prints what happened:
`bun packages/kernel/demo/boot.ts`.

## Per call

```ts
Kernel.call(name, input, { id?, under?, timeout? }): Effect<Outcome, never, Kernel | Uses<"pico/kernel">>
Actions.call(def, input, { timeout?, under? }): Effect<Output, ActionFailed, Actions | Uses<def.plugin>>
```

`Kernel.call` is the one dispatch ([kernel.ts](../packages/kernel-api/src/kernel.ts), `Kernel`;
[dispatch.ts](../packages/kernel/src/dispatch.ts), `dispatcher`). The typed `Actions.call` wraps
it: it checks `requires`, encodes the input, and turns a `Failure` outcome into an `ActionFailed`
with the matching reason (`Failed`, `Invalid`, `Denied`, `Timeout`). It turns an `interrupted`
outcome into the caller's own interruption once the kernel has concluded, and decodes a `Success`
output with the caller's copy of the output schema; an output that does not decode is `Invalid`
([call.ts](../packages/kernel-api/src/call.ts), `ActionFailed`, `Outcome`;
[actions.ts](../packages/kernel/src/actions.ts), `actionsFor`; see
[One outcome per call](#one-outcome-per-call)). `ActionFailed` has no `Interrupted` reason: a
caller that needs the `interrupted` outcome as a value calls by name with `Kernel.call`. A call by
name never fails: every result, a failure too, comes back as an `Outcome` value. One call runs
these steps ([admission.ts](../packages/kernel/src/admission.ts), `admit`, steps 1 to 4;
[run-call.ts](../packages/kernel/src/run-call.ts), `runCall`, steps 5 to 7):

1. Find the action by name. An unknown name, a stream query called with `call`, or a query that is
   not a stream passed to `subscribe` is `invalid`. The kernel copies the input into its JSON form
   and drops each object key whose value is `undefined`, at any depth, as `JSON.stringify` does, so
   `{ text: "x", note: undefined }` goes on as `{ text: "x" }`; the caller's value stays as it was.
   An input that JSON cannot represent even then is `invalid`, and the hook in step 3 never sees
   it: one that holds `NaN`, which a typed caller's input schema may encode, `undefined` in an
   array, a value that is not a plain object, array, string, finite number, boolean or null, or a
   circular reference, a value that contains itself. A value two branches share is not circular.
   The copy walks the input without recursion, so its depth has no limit of its own
   ([json-form.ts](../packages/kernel/src/json-form.ts), `jsonForm`). A call made after shutdown
   began is `interrupted` and does not run.
2. Build the call's frame and chain (see [The call chain](#the-call-chain)). A chain deeper than
   16, an `under` the kernel rejects, and a call whose id a call that has not ended holds are
   `invalid`.
3. Run the `pico/kernel/action-call` hook (see [Per hook](#per-hook);
   [action-call.ts](../packages/kernel/src/action-call.ts), `checkCall`). A `Block` makes the
   outcome `denied`, with the `Block`'s message as the outcome's message. A handler that fails,
   runs past its timeout, or returns a value the hook's schema rejects makes the outcome `denied`
   too, with a message that names the handler's plugin and says the call did not run. Otherwise the
   input of the last `Continue` goes on to step 4.
4. Decode the input with the action's schema. Excess fields and values outside the schema are
   `invalid`. When the caller is interrupted, the call's parent ends, or shutdown starts while the
   hook of step 3 runs or the input decodes, the call concludes `interrupted` at once, says that it
   did not run, and frees its id; the kernel interrupts the hook's handler or the decoding and does
   not wait for it. For the caller's interruption the message is
   `<name> did not run, because its caller was interrupted`, and a subscriber's `subscribe` ends
   with that interruption.
   So a hook handler that times out while it waits in step 3 of a call it made stops that call's
   own hook handlers too. A decoding that interrupts itself makes the call `interrupted` without
   running it, and makes `subscribe` return an empty stream.
5. Run the handler once, under a timeout chosen in this order: the caller's `timeout`, the
   handler's `timeout(input)` or the spec's `timeout`, the kernel's default of 5 seconds. The
   default fails fast, so an action that legitimately runs longer, such as a model call, a shell
   command or a long job, declares its own `timeout` on its spec or handler. Past the timeout the
   kernel interrupts the handler, waits for it to end, and the outcome is `timeout`, unless the
   handler ends with a result of its own instead of the interruption, such as a failure it reaches
   inside `Effect.uninterruptible`: that result is the outcome.
6. Encode the output with the action's schema
   ([output-encoding.ts](../packages/kernel/src/output-encoding.ts), `encodeOutput`). The handler's
   `ActionFailed`, a defect, an output that does not encode, or one that encodes to a value JSON
   cannot represent, such as `NaN` or `Infinity`, is `failed`. A defect's outcome says only that
   the action failed with an unexpected error; the kernel logs the defect with its cause. An
   encoding that interrupts itself makes the outcome `interrupted`, with a message that says the
   action ran and its output is lost.
7. Decide the one outcome and return it (see [One outcome per call](#one-outcome-per-call)).

`Actions.subscribe` and `Kernel.subscribe` run steps 1 to 4 for a stream query, then run the
handler's setup, and return the stream once the setup has returned it, so the subscription is
live when `subscribe` returns. Both return
`Effect<Stream<Out, ActionFailed>, ActionFailed, Scope>`; `Kernel.subscribe` streams JSON items
([actions.ts](../packages/kernel-api/src/actions.ts), `Actions`;
[kernel.ts](../packages/kernel-api/src/kernel.ts), `Kernel`). A subscriber that subscribes and then
reads the current state misses nothing published in between:

```ts
Effect.scoped(
  Effect.gen(function* () {
    const todos = yield* Actions.subscribe(TodoApi.actions.changes, {}); // the handler listens now
    const known = yield* Actions.call(TodoApi.actions.list, {}); // a todo added since is in todos
    // ...
  }),
);
```

The stream holds the handler's items, each encoded with the output schema; `Actions.subscribe`
decodes each item with the caller's copy of the schema
([subscription.ts](../packages/kernel/src/subscription.ts), `subscription`). A subscription is a
call with a frame of its own. It lives until the caller's `Scope` closes, its parent call ends,
shutdown stops it, or its stream ends; the setup's `Scope` closes then.

`subscribe` itself fails, and the caller gets no stream, when a step rejects the subscription:
with `Invalid`, or with `Denied` when step 3 denies it; a `Continue` with a changed input reaches
the handler as it does for a call. The setup's `ActionFailed` and a defect in the setup or while
the input decodes fail `subscribe` with `Failed`; a defect's message says only that the action
failed with an unexpected error, and the kernel logs the defect. The setup runs under the kernel's
default timeout of 5 seconds, which neither the spec nor the caller can change; past it the kernel
interrupts the setup, waits for it to end, and `subscribe` fails with `Timeout`, unless the setup
ends with a failure of its own instead of the interruption, such as one it reaches inside
`Effect.uninterruptible`: `subscribe` fails with that failure, as step 5 does for a call. A setup
that returns its stream past the timeout still makes `subscribe` fail with `Timeout`. A caller
interrupted while the setup runs stops the subscription, and the setup's `Scope` closes.

Once `subscribe` has returned, the items have no timeout. The handler's `ActionFailed` in the
stream, a defect in the stream or in a finalizer of the setup's `Scope`, or an item that does not
encode or that JSON cannot represent fails the stream with `Failed`; the kernel logs a defect. When
its parent call ends or shutdown interrupts it, the stream ends without an error, also when the
handler waits for the subscriber to take an item. A subscription made after shutdown began, or whose
setup shutdown or its parent's end stops, is an empty stream.
`Kernel.catalog` lists every action of every plugin that is on, sorted by name, as plain data: its
name, plugin, kind, description, JSON Schema input, and whether it streams
([kernel.ts](../packages/kernel-api/src/kernel.ts), `CatalogEntry`;
[catalog.ts](../packages/kernel/src/catalog.ts), `catalogOf`). The order does not depend on the
order the host handed the plugins in, so the list the loop sends a model stays the same.

`Actions.find(def)` returns `None` exactly when `def.plugin` is off. A key that the running plugin
does not define, such as one from a drifted `/api` copy, still gives `Some`, and calling it
concludes `Invalid` as an unknown name.

### The call chain

```ts
interface Frame {
  id: CallId;
  action: ActionName;
  by: PluginName;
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
- The kernel freezes each `Call` it hands out, with its `chain` and the chain's frames, when it
  admits the call ([call-registry.ts](../packages/kernel/src/call-registry.ts), `callRegistry`).
  An action handler or a hook handler that writes to one throws, and the kernel's own copy, which
  it uses to free the id and to skip the caller's action-call handlers, stays as it was.
- A call made in the fiber of a handler joins that handler's call as a child without any option,
  and so does a call made in a fiber that the handler's fiber forked. A call made in another
  fiber, such as a repl's IPC listener or a plugin's background work, joins with `under: call`.
  The kernel checks that an `under` the caller passes is a call of the caller's own action that
  has not ended; otherwise the call is `invalid`. It matches `under` against the `Call` value it
  handed the handler, not against the id alone, so a later call that takes an ended call's id does
  not make the ended call a parent again. A copy of that value, even one equal field for field, is
  `invalid` too, with a message that asks for the value the kernel handed out. The same holds for
  a call that joins its handler's call without `under`, such as work the handler forked into its
  setup's scope that runs on after the handler ended. A call with neither is a root.
- A call made in a hook handler, or in a fiber it forked, joins the call the kernel runs the hook
  under, without any option. For a hook that `Hooks.run` runs inside a call's handler, that is the
  handler's call. For `pico/kernel/action-call`, it is the parent of the call the hook checks, so
  the handler's calls sit at that call's depth; when the checked call is a root, they are roots
  too. `pico/kernel/started` handlers run under no call, so their calls are roots. The kernel binds
  a hook handler's `Actions`, `Kernel` and `Hooks` to that call for each run, so the call may be one
  of another plugin's actions; the check above holds only for an `under` the caller passes. Such a
  call gets a child id and the chain, counts toward the depth of 16, and ends as `interrupted` when
  that call ends. A call an action-call handler makes runs through action-call too, without the
  handlers of the handler's own plugin, so a policy plugin's calls do not run through itself
  ([hooks.ts](../packages/kernel/src/hooks.ts), `hooksFor`;
  [run-hook.ts](../packages/kernel/src/run-hook.ts), `runHandler`).
- A call takes the caller's `id`. Without one, a root takes the kernel's next one, `c1`, `c2` and
  on, and a child takes `<parent id>/<n>`, where `n` counts the children of that parent the kernel
  named, from 1. A call whose `id` a call that has not ended holds is `invalid`, so `under` finds
  one call. The kernel holds the id from step 2 on, while the action-call hook runs and the input
  decodes, and frees it when the call concludes before its handler starts.
- A parent's end ends its children: when a call returns, fails, times out or is interrupted, every
  child that has not ended ends as `interrupted`, in whatever fiber it runs, and a child whose
  action-call hook still runs or whose input still decodes ends at once without running (steps 3
  and 4 of [Per call](#per-call)).
- The kernel keeps a registry of the calls it admitted whose handler has not ended, each with its
  handler's fiber once it starts, and its children
  ([call-registry.ts](../packages/kernel/src/call-registry.ts), `callRegistry`). A handler's fiber
  runs there, not in its plugin's scope and not in the caller's fiber. The registry checks `under`,
  ends a parent's children, and lets shutdown interrupt every call.

Example: the model asks the repl to run code, and the code calls bash.

```ts
// pico/agent calls pico/repl/run
{ id: "r7", action: "pico/repl/run", by: "pico/agent", chain: [] }
// pico/repl calls pico/shell/bash from its IPC listener, with under: the r7 call
{ id: "r7/1", action: "pico/shell/bash", by: "pico/repl", chain: [{ id: "r7", action: "pico/repl/run", by: "pico/agent" }] }
```

### One outcome per call

[run-call.ts](../packages/kernel/src/run-call.ts), `runCall`, and
[dispatch.ts](../packages/kernel/src/dispatch.ts), `dispatcher`, and
[actions.ts](../packages/kernel/src/actions.ts), `actionsFor`, build these points;
[run-call.test.ts](../packages/kernel/src/run-call.test.ts) and
[actions.test.ts](../packages/kernel/src/actions.test.ts) run them.

1. A call has exactly one `Outcome`, and the kernel decides it at one point. It is the handler's own
   outcome (`success` or `failed`), `timeout`, or an outcome decided before any handler starts:
   `invalid` (an unknown name, a chain deeper than 16, an input that does not decode) or `denied`
   (step 3 of [Per call](#per-call)). A call ends as `interrupted` when its caller is interrupted,
   its parent ends, or shutdown stops it while its action-call hook runs, its input decodes, or the
   kernel waits for the handler (steps 3 to 5 of [Per call](#per-call)). Once the handler's result
   is in, that result is the outcome, even when the caller, the parent or shutdown ends the call
   during the conclusion, because the kernel concludes without interruption (point 2).
2. `Kernel.call` and `Actions.call` can be interrupted only while the action-call hook runs, the
   input decodes, or they wait for the handler. The kernel waits for each with
   `Effect.interruptible`, so this holds even when the caller runs the call inside
   `Effect.uninterruptible`. An interruption during the hook or the decoding concludes the call
   `interrupted` at once, without running it (step 4 of [Per call](#per-call)). `Actions.call`
   encodes the input and decodes the output without interruption, so an interruption that comes
   while it does either takes effect once it is done. The kernel's output encoding and these two run
   each in a fiber of their own that the caller's interruption does not reach, so a schema transform
   that opens an interruptible region cannot let it in
   ([isolated.ts](../packages/kernel/src/isolated.ts), `isolated`). An interruption during the wait
   stops the handler, and the kernel waits for the handler to end, however long it ignores the
   interruption; a result the handler ends with instead of the interruption is the outcome, as it is
   past a timeout (step 5 of [Per call](#per-call)). Once the handler's result is in, the kernel
   concludes without interruption and returns that result. `Kernel.call` returns `interrupted` as an
   `Outcome` value. When the caller itself is interrupted, it sees that value only inside its own
   `Effect.uninterruptible`; otherwise it is interrupted as soon as the call returns. A call that
   ends `interrupted` for another reason, such as a handler that interrupts itself, a parent that
   ends, or shutdown, returns the value to any caller. The typed `Actions.call` turns an
   `interrupted` outcome into the caller's own interruption once the kernel has concluded. So a
   caller that must record every outcome calls by name with `Kernel.call`, as the loop does.
3. Such a caller wraps the call and the record in its own `Effect.uninterruptible`. The record is
   an ordinary call by name on the caller's chain, made with `under: call` from a fiber of its own
   that the caller forks and joins inside the region (`Effect.forkChild`, then `Fiber.join`). A
   call made from the interrupted fiber would itself be interrupted at once by the wait in point 2,
   while a fresh fiber has no pending interruption. The record is a child of the caller's call,
   which has not ended while its handler is in the region, so the parent's end does not cut the
   record short. When an interruption came in meanwhile, the caller ends interrupted after the
   record finishes.
4. Shutdown has no step that waits for recording: a record call that runs when shutdown starts
   may be interrupted, and its record lost (rule 1 below).

A caller that records the outcome of each call it makes by name. It requires `KernelApi`, and
`acme/call-log` is a sketch and not part of the example; the `test/log` plugin in
[run-call.test.ts](../packages/kernel/src/run-call.test.ts) runs the same pattern:

```ts
run: ({ name, input }, call) =>
  Effect.uninterruptible(
    Effect.gen(function* () {
      const outcome = yield* Kernel.call(name, input);
      const record = Kernel.call("acme/call-log/record", { name, outcome }, { under: call });
      const recorded = yield* Effect.flatMap(Effect.forkChild(record), Fiber.join);
      if (recorded._tag === "Failure") return yield* ActionFailed.failed(recorded.message);
      return outcome;
    }),
  );
```

Rules decided for PR 3:

1. Shutdown has no grace step for recording. A record call in flight when shutdown starts may be
   interrupted and its record lost. A crash or `kill -9` loses it too, so recovering a call that
   has no recorded result belongs to the agent plugin (PR 5), not to shutdown.
2. A record call runs `under` the same parent as the call it records, so it sits at the same
   depth. Only a call that is itself too deep, and so already `invalid`, cannot be recorded by a
   call.
3. A handler's fiber runs in the kernel's call registry (see [The call chain](#the-call-chain)),
   not in its plugin's scope and not in the caller's fiber. Shutdown step 1 interrupts every call
   in the registry, and step 3 waits for those that ignore the interruption (see
   [Shutdown](#shutdown)).
4. `ActionFailed` has no `Interrupted` reason; a caller that needs the `interrupted` outcome as a
   value uses `Kernel.call`.
5. No handler option opts out of interruption for now, so a caller that sees `interrupted` cannot
   tell whether an irreversible effect took place (see
   [Irreversible side effects](#irreversible-side-effects)). PR 5 decides this when it ports the
   first irreversible action, such as shell or file delete.

The kernel has no transactions. A plugin that must record an outcome, such as the transcript
writing an action result, does it as points 2 and 3 say. Writes that must land together use that
plugin's own storage transaction.

### Irreversible side effects

The kernel cannot see inside a handler. A handler whose side effect cannot be undone, such as
deleting a file or sending a message, puts the effect and its return in one uninterruptible region
itself:

```ts
run: ({ path }) => Effect.uninterruptible(Effect.as(removeFile(path), { removed: path }));
```

An interruption cannot stop the handler inside the region, so it waits until the region ends. A
failure or a crash inside the region can still leave the effect partly done, and the region does
not make the effect and any record of it land together. The outcome is still `interrupted` when
the interruption arrived meanwhile: Effect 4.2 interrupts the handler as the region ends, and the
return is lost. So a caller that sees `interrupted` cannot tell whether such an effect took place.
An action whose effect must be known records it itself inside the region, in its own storage
(sketch).

## Per hook

- **Plugin-defined hooks**: a plugin declares a hook in `Plugin.api(name, { hooks })` with
  `Hook.define({ description, value, onFailure })` and runs it with `Hooks.run(hook, value)`. Other plugins
  listen with `Hooks.on(hook, handler, options?)`. In the example, `acme/todo` runs
  `acme/todo/before-add` before it stores a todo, and `acme/todo-tidy` rewrites the text in a
  handler without `requires`. The hook declares `onFailure: "skip"`, so a tidy handler that breaks
  never stops a todo ([todo-api.ts](../packages/kernel-api/example/todo-api.ts),
  [todo.ts](../packages/kernel-api/example/todo.ts),
  [todo-tidy.ts](../packages/kernel-api/example/todo-tidy.ts)). The value passes from handler to
  handler: each handler gets the value the previous one returned, and `Hooks.run` returns the value
  the last one returned, or the value it was given when no handler ran
  ([run-hook.ts](../packages/kernel/src/run-hook.ts), `runHook`). Nothing wraps anything. The
  kernel passes the value by reference and copies nothing, so a handler returns a new value rather
  than change the one it got: a handler that changes its value in place and then fails leaves
  that change in the value the next handler gets.
- **Who runs a hook**: only the plugin whose API defines it. `Hooks.run` looks the hook up by name
  in the API the running plugin was defined with, and a hook it does not find there is a defect: a
  hook of another plugin, a `pico/kernel/*` hook, or a hook of a drifted copy of the plugin's own
  API ([hooks.ts](../packages/kernel/src/hooks.ts), `hooksFor`). It is a defect as well when the
  hook it finds there declares another `onFailure` than the hook `Hooks.run` gets, because the
  caller's type promised a policy the hook does not run by: a `"skip"` copy of a `"fail"` hook
  would let `HookFailed` reach a caller whose type says `Hooks.run` cannot fail. `Hooks.run` before
  the kernel ordered the hook handlers, once every setup returned (step 4 of [Boot](#boot)), is a
  defect too, because not every handler is registered yet: a setup that runs its own hook fails,
  and its plugin is off (`SetupFailed`). As a setup cannot call an action, a plugin runs its hooks
  from a handler, or from work a `pico/kernel/started` handler starts.
- **`pico/kernel/started`**: the kernel runs it once, with no value, after every setup returned
  (see [Boot](#boot)). The kernel discards what its handlers return and does not check it. It
  declares `onFailure: "skip"`.
- **`pico/kernel/action-call`**: the kernel runs it for every call and subscription, before it
  decodes the input (step 3 of [Per call](#per-call);
  [action-call.ts](../packages/kernel/src/action-call.ts), `checkCall`). The value is
  `{ call, decision }`: the `Call` and `Decision.continue(input)` with the call's input. A handler
  returns the value with `Decision.continue(input)`, possibly with a changed input, or
  `Decision.block(message)` ([action-call.ts](../packages/kernel-api/src/action-call.ts),
  `Decision`). It has no rule language; a policy plugin, such as a future guard, decides inside its
  handler, and pico may run with no handler at all. It declares `onFailure: "fail"`, and Failure
  below says what a handler that breaks does to the call. Rules that hold only for this hook:
  - Once a handler returns `Block`, the kernel runs no later handler, and the outcome is `denied`
    with the `Block`'s message, such as `Decision.block("rm -rf is not allowed")` giving
    `{ code: "denied", message: "rm -rf is not allowed" }`.
  - Each handler gets the call the kernel admitted, frozen (see [The call chain](#the-call-chain)),
    and the input of the last `Continue`, in a new `{ call, decision }` value. A `call` the handler
    returns is ignored, and a handler that writes to the call it got throws, so it fails.
  - The handlers of the plugin that made the call are skipped, so a policy plugin's own calls do
    not run through itself.
- **Order**: `before` and `after` take plugin names or `"*"`. `before: "*"` handlers form the
  first group and `after: "*"` handlers the last, and constraints order handlers within a group.
  Where no constraint orders two handlers of one group, they run by plugin name, and those of one
  plugin in the order it registered them, as in `docs/design.md` section 10, "排序". When no
  order satisfies the constraints, the plugins whose own constraints form the conflict are off at
  boot (`HookOrder`), and a plugin only named in a constraint stays on
  ([hook-order.ts](../packages/kernel/src/hook-order.ts), `hookOrder`).
- **Returned values**: the kernel checks each value a handler returns with the hook's value
  schema from the API of the plugin that defines the hook, `KernelApi` for
  `pico/kernel/action-call`, and not with the listener's `/api` copy, which may have drifted. It
  checks the schema's type side, and passes on the value the handler returned, not a decoded copy,
  so a key the schema does not define stays. A value the schema rejects counts as the handler
  failing ([hooks.ts](../packages/kernel/src/hooks.ts), `checkedBy`). The kernel does not check
  what `pico/kernel/started` handlers return.
- **Failure**: each handler has a timeout, from its options or the default of 10 seconds. Past it,
  the kernel interrupts the handler and does not wait for it; a handler that ignores the
  interruption runs on in a fiber of its own, and shutdown waits for it. A handler that fails, runs
  past its timeout, or returns a value the schema rejects is broken, and the hook's `onFailure`
  decides what follows. The kernel reads `onFailure` from the API of the plugin that defines the
  hook, `KernelApi` for the kernel's own, as it reads the value schema, and a hook `Hooks.run`
  gets with another `onFailure` is a defect (see Who runs a hook above)
  ([run-hook.ts](../packages/kernel/src/run-hook.ts), `runHook`):

  | A handler breaks | `"skip"`                                          | `"fail"`                                         |
  | ---------------- | ------------------------------------------------- | ------------------------------------------------ |
  | that handler     | logged and skipped                                | logged, and the hook stops                       |
  | later handlers   | run, the next one with the value the hook had     | do not run                                       |
  | `Hooks.run`      | returns the folded value; its type is `Effect<A>` | fails with `HookFailed`: `Effect<A, HookFailed>` |

  `HookFailed` holds the hook's name, the plugin whose handler broke, and a message that says
  both and why, such as `the hook acme/notes/before-save failed, because the handler of
  acme/redact ran longer than 10s` ([hooks.ts](../packages/kernel-api/src/hooks.ts),
  `HookFailed`). An action handler fails only with `ActionFailed`, so a handler that runs a
  `"fail"` hook and leaves `HookFailed` unhandled does not compile. A handler that maps it with
  `Effect.mapError(Hooks.run(hook, value), (error) => ActionFailed.failed(error.message))` makes
  the call's outcome `failed` with that message, as `acme/notes/save` does in
  [call.ts](../packages/kernel/demo/call.ts). When every handler returns, a `"fail"` hook returns
  the folded value as a `"skip"` hook does.

  `pico/kernel/started` is a `"skip"` hook. `pico/kernel/action-call` is a `"fail"` hook, and the
  kernel turns its stop into the outcome `denied`, with a message that names the handler's plugin
  and says the call did not run, such as `acme/todo/add did not run, because the
  pico/kernel/action-call handler of acme/guard ran longer than 10s`
  ([action-call.ts](../packages/kernel/src/action-call.ts), `checkCall`). A policy that fails open
  lets a call through that the policy would have denied, so the kernel fails closed; turning the
  broken policy plugin off lets calls run again.

- **Registration**: `Hooks.on` works only while its plugin's setup runs; a later call is a defect.
  `Hooks.run` works only once boot ordered the handlers (see Who runs a hook above).

`Hooks.on`, the order check and the registry are in
[hook-registry.ts](../packages/kernel/src/hook-registry.ts), `hookRegistry`; the runner, its
timeout and the fold in [run-hook.ts](../packages/kernel/src/run-hook.ts), `runHandler` and
`runHook`. Hook handlers get `Actions` and `Kernel` as [The plugin API](#the-plugin-api) says,
bound to the call the hook runs under (see [The call chain](#the-call-chain)).

## Shutdown

Closing the scope of the kernel's layer runs these steps ([boot.ts](../packages/kernel/src/boot.ts),
`boot`).

1. Interrupt every call whose handler has not ended; their outcome is `interrupted`. A call whose
   action-call hook still runs or whose input still decodes concludes `interrupted` at once and does
   not run (steps 3 and 4 of [Per call](#per-call)); the kernel interrupts the hook's handler or the
   decoding and does not wait for it. A subscription whose setup still runs gets an empty stream.
   A call or a subscription made from then on does not run: the call concludes `interrupted`, and
   the subscription's stream is empty. Wait up to 1 second for the
   interrupted handlers to end, then go on; a handler that still runs, such as one inside an
   uninterruptible region, is left to step 3, as boot leaves the setups it gave up on
   ([call-registry.ts](../packages/kernel/src/call-registry.ts), `callRegistry`).
2. Close each plugin's scope in reverse setup order, so a plugin closes before the plugins it
   requires. Work a plugin forked into its scope ends with it. A scope whose work waits for such a
   handler, as a caller does after its interruption, closes once the handler ends.
3. Wait for the setups, scopes, hook handlers and action handlers that boot or step 1 gave up
   on, which still run in fibers of their own.

## PR order

1. `packages/kernel-api` and this document: types and the contract, no runtime.
2. `packages/kernel`, plugin assembly: `requires` order, cascade-off, conflicts that turn plugins
   off, the status table, the 1-second setup limit, `PluginData`, the reserved `pico/kernel` name,
   `Hooks.on` with the order check, and running the `pico/kernel/started` hook. The 1-minute
   import limit is host work and moves to the switch PR.
3. `packages/kernel`, action execution: `Actions.call`, `find` and `subscribe`, `Kernel.call`,
   `subscribe` and `catalog`, the `Frame[]` chain with `under`, timeouts, the interruptible wait
   for the handler, the uninterruptible conclusion, shutdown step 1, the runtime `requires` check,
   and `Actions` and `Kernel` in hook handlers.
4. `packages/kernel`, plugin-defined hooks: `Hooks.run`, on the registration, order and runner
   PR 2 built, and the `pico/kernel/action-call` hook, which needs the fold `Hooks.run` adds to
   the runner.
5. New plugins on `kernel-api`, one plugin per PR, in this order. There is no sessions plugin:
   today's `Sessions.create`, `exists` and `delete` move into the transcript, and starting a run on
   send and `interrupt` move into the loop. The loop's first version keeps no session in memory
   between runs, so `cached` and `evict` have no counterpart in it.
   1. Transcript, `pico/transcript` ([plugins/transcript](../plugins/transcript), `TranscriptApi`
      in [api.ts](../plugins/transcript/src/api.ts)): a generic store of sessions and their entries
      in its own `transcript.db`, with `create`, `session`, `delete`, `list`, `read`, `tail` and
      `write`. A session has no parent; a plugin that needs one, such as subagents, keeps its own
      table, and `delete` removes one session. An entry has a `kind`, an optional `key` that is
      unique in its session, and JSON `data`. The transcript gives no kind a meaning and knows no
      input, run or model. `write` appends its entries all or none: it answers `Duplicate` when the
      session already holds one of their keys, and with `expect: { last }` it writes only while the
      seq of the session's newest entry of any kind is `last`, answering `Conflict` otherwise.
      `read` filters entries with `where` (only `In` on `kind` for now) and answers `last`, the
      session's newest seq, from the same snapshot as the entries.
   2. Models, `pico/models` ([plugins/models-next](../plugins/models-next), `ModelsApi` in
      [api.ts](../plugins/models-next/src/api.ts)): one action, `reply`, that sends one request to
      one model and answers its `Reply` or its `Error` (`Transient`, `Overflow` or `Rejected`). It
      is stateless: it knows no session, role, transcript or action, keeps no database and
      registers no hook. `model` is a `ModelRef` struct (`provider`, `model`, optional `effort`),
      never text and never a role; a model outside pi-catalog's catalog, one models does not
      support, or an effort the model does not list is invalid input, refused before any
      credential read or request. `CatalogModelName` in `/api` decodes `provider/model#effort`
      text into a `ModelRef` with the same check. A tool name must match
      `^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$`, or the call is invalid; models passes tool names through
      unchanged and never renames them. `cacheKey` reaches pi-ai as its `sessionId`, which
      providers use as a prompt cache key. The only setting is `authFile`. The model each session
      uses belongs to `pico/loop` and the session's transcript; the default model and roles belong
      to a later model-catalog plugin; which actions a model sees and the mapping between action
      names and tool names belong to a later `pico/tools` plugin. The old `plugins/models` keeps
      running the daemon until step 6.
   3. Loop, `pico/loop` ([plugins/loop](../plugins/loop), `LoopApi` in
      [api.ts](../plugins/loop/src/api.ts)): runs a session's runs. Chat and other UIs call
      `pico/loop`, which is the only writer of the transcript and calls `pico/models/reply`. It
      knows no prompt, tool, action name or default model. Its actions are `create { id, cwd,
      model }`, which writes the session's `model` entry with key `model` (a repeat `create`
      answers `Exists` and keeps the model, and writes the entry if a crash left the session
      without one), `send { session, id, text }`, `interrupt { session }` and
      `delete { session }`. `model` is a `CatalogModelRef`, so a model outside the catalog is
      invalid at `create`. The loop owns the entry kinds and their data schemas, exported from
      `/api`: `model`, `input` (key: the input id; `from`: the plugin that called `send`),
      `run-start`, `model-result` (the models `Reply` or `Error` plus `seen`, the session's last
      seq when the request was built), `resume` and `run-end` (`Done`, `Interrupted` or
      `Failed { error }`). The first version offers the model no tools, defines no hooks and has
      no settings, so it writes no action-result: a reply that calls a tool ends the run
      `Failed`. Tools come later through a `pico/tools` plugin on two hooks the loop gains then,
      `request` and `tool-call`; the default model and roles come through a later model-catalog
      plugin.

      It applies each run rule as a compare-and-swap: read the session, decide in its own code,
      write with `expect.last` set to the `last` that read answered, and on `Conflict` read again
      and decide again. `expect` compares against the newest entry of any kind, not only
      run-start and run-end: a run that read the session and is about to write its run-end must
      conflict when an input arrived meanwhile, or that input is left with no run. The rules:

      - A session's run is open when its newest run-start or run-end is a run-start; the run's id
        is that run-start's seq.
      - `send` writes `[input]` when a run is open, and `[input, run-start]` otherwise. An input
        is written before its run-start, in the same write: inputs written before a run-start
        count as taken by that run, so a run that fails before any model call does not reopen on
        the same input ([design.md](design.md), section 9, waiting inputs).
      - A waiting input has a seq above both the run-start and the `seen` of the run's newest
        model-result. A run ends with one write, `[run-end]`, or `[run-end, run-start]` when an
        input is waiting.
      - `interrupt` writes `[run-end Interrupted]` and stops the run's fiber; it never starts the
        next run. `delete` deletes the session, then stops the session's run fibers.
      - A run calls the model with the session's messages and `cacheKey` set to the session id.
        A `Transient` error waits its `after`, or 2 s doubling up to 30 s, and calls again; five
        stalls in a row, counting `Error` model-results and `resume` entries, end the run
        `Failed`. `Overflow`, `Rejected` and a failed reply call end it `Failed` too.
      - On `pico/kernel/started` the loop writes `resume` for each open run and continues it.
        A run left on a `Transient` error calls again at once, without the wait; the `resume`
        counts as a stall, so restarts stay within the five-stall cap. A session whose open run
        cannot be read is logged and skipped; the others still resume. `send` waits until the
        loop has looked at every session, so only a run from before the restart gets `resume`.
      - A run that breaks, because an entry does not decode or the loop's own code fails, ends
        `Failed` with the cause, and with the next run-start when an input is waiting. It reads
        only the run marks, the `seen` of the run's newest model-result and the inputs after it,
        and writes `[run-end]` alone when even those reads fail.
      - Each session has at most one run fiber that drives a run; a new run's fiber first stops
        every older fiber of the session and waits for them. No other session waits for it.
        `interrupt`, `Idle` included, and `delete` answer once every fiber of a run they closed has
        stopped; `delete` deletes the session first, so a racing `send`'s run calls no model. A
        `send` that fails asks the loop to drive the session's open run if no fiber does.

      Run fibers start from work forked in the `pico/kernel/started` handler, not from the `send`
      handler, so their calls are roots and outlive the `send` call
      ([The call chain](#the-call-chain)). That handler registers with `before: "*"`, so a
      plugin that sends from its own `started` handler finds the recovery already running.
6. The switch: host, protocol and the daemon move onto the kernel; `packages/core`,
   `packages/plugin-api` and `plugins/models` are deleted, and `plugins/models-next` is renamed to
   `plugins/models` with the package name `@pico/plugin-models`. The host changes how it handles
   implementations (see [Names and implementations](#names-and-implementations)): it takes an
   implementation's id from its `package.json`, keys `pico.toml` tables by id with no `use =` key,
   turns off both implementations of a duplicate name, gives each id its own data directory,
   loads a directory plugin from its built bundle (where the bundle's entry file lives is decided
   here), and maps only `effect` and `@pico/kernel-api` to the daemon's copies.
