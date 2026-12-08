import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Scope from "effect/Scope";
import {
  Action,
  Actions,
  Hook,
  Hooks,
  Kernel,
  KernelApi,
  Plugin,
  type PluginId,
} from "@pico/kernel-api";

const Note = Schema.Struct({ text: Schema.String });

const Notes = Plugin.api("pico/notes", {
  actions: {
    add: Action.command({
      description: "Add a note.",
      input: Note,
      output: Schema.Struct({ count: Schema.Int }),
    }),
    list: Action.query({
      description: "List the notes.",
      output: Schema.Array(Note),
    }),
    lines: Action.query({
      description: "Each note as it is added.",
      stream: true,
      output: Note,
    }),
  },
  hooks: { added: Hook.define(Note) },
});

const Job = Plugin.api("pico/job", {
  actions: {
    wait: Action.query({
      description: "Wait until the running jobs end, or until `seconds` pass.",
      input: Schema.Struct({ seconds: Schema.Int }),
      output: Schema.Array(Schema.String),
    }),
    lines: Action.query({
      description: "Each line the running jobs print.",
      stream: true,
      output: Schema.Struct({ line: Schema.String }),
    }),
  },
  hooks: { ended: Hook.define(Schema.String) },
});

const Digest = Plugin.api("pico/digest", {
  actions: {
    send: Action.command({
      description: "Send the digest.",
      output: Schema.Struct({ sent: Schema.Int }),
    }),
    feed: Action.query({
      description: "Each line of the digest as it is written.",
      stream: true,
      output: Note,
    }),
  },
});

const sent = { run: () => Effect.succeed({ sent: 1 }) };
const feed = { run: () => Stream.make({ text: "buy milk" }) };

const waitForJobs = Actions.call(Job.actions.wait, { seconds: 1 });

// @effect-diagnostics missingEffectContext:off
export const handlerCallsUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, handler) `send` calls pico/job, which is not in requires
    Effect.succeed({ send: { run: () => Effect.as(waitForJobs, { sent: 1 }) }, feed }),
});

export const hookCallsUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, Hooks.on) a hook handler calls pico/job, which is not in requires
    Effect.as(
      Hooks.on(Notes.hooks.added, (note) => Effect.as(waitForJobs, note)),
      { send: sent, feed },
    ),
});

export const actionCallHookCallsUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, action-call) a pico/kernel/action-call handler calls pico/job, which is not in requires
    Effect.as(
      Hooks.on(KernelApi.hooks["action-call"], (value) => Effect.as(waitForJobs, value)),
      { send: sent, feed },
    ),
});

export const startedCallsUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, started) work a pico/kernel/started handler forks calls pico/job, which is not in requires
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      yield* Hooks.on(KernelApi.hooks.started, () =>
        Effect.asVoid(Effect.forkIn(Effect.forever(waitForJobs), scope)),
      );
      return { send: sent, feed };
    }),
});

export const setupCallsUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, setup) a setup that calls pico/job fails, on Actions as well as on requires
    Effect.as(waitForJobs, { send: sent, feed }),
});

export const subscribesUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, subscribe) `feed` follows pico/job's lines, and pico/job is not in requires
    Effect.succeed({
      send: sent,
      feed: {
        run: () =>
          Actions.subscribe(Job.actions.lines, {}).pipe(Stream.map(({ line }) => ({ text: line }))),
      },
    }),
});

declare const widenedWait: Omit<typeof Job.actions.wait, "plugin"> & { readonly plugin: PluginId };
export const callsWidened = Plugin.define(Digest, {
  requires: [Job],
  setup: () =>
    // @ts-expect-error (requires, widened) an action whose plugin id is any PluginId is in no requires
    Effect.succeed({
      send: { run: () => Effect.as(Actions.call(widenedWait, { seconds: 1 }), { sent: 1 }) },
      feed,
    }),
});

export const actionsInstanceCallsUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, Actions instance) `send` calls pico/job through the Actions service
    Effect.succeed({
      send: {
        run: () =>
          Effect.gen(function* () {
            const actions = yield* Actions;
            yield* actions.call(Job.actions.wait, { seconds: 1 });
            return { sent: 1 };
          }),
      },
      feed,
    }),
});

export const actionsInstanceSubscribesUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, Actions instance subscribe) `feed` follows pico/job through the Actions service
    Effect.succeed({
      send: sent,
      feed: {
        run: () =>
          Stream.unwrap(
            Effect.map(Actions, (actions) => actions.subscribe(Job.actions.lines, {})),
          ).pipe(Stream.map(({ line }) => ({ text: line }))),
      },
    }),
});

export const hooksInstanceCallsUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, Hooks instance) a hook handler registered through the Hooks service calls pico/job
    Effect.gen(function* () {
      const hooks = yield* Hooks;
      yield* hooks.on(Notes.hooks.added, (note) => Effect.as(waitForJobs, note));
      return { send: sent, feed };
    }),
});

const callsJob = { run: () => Effect.as(waitForJobs, { sent: 1 }) };
const wideRequires: Array<typeof Notes | typeof Job> = [Notes];
export const requiresWide = Plugin.define(Digest, {
  // @ts-expect-error (requires, wide) an array type cannot say which plugins it holds
  requires: wideRequires,
  setup: () => Effect.succeed({ send: callsJob, feed }),
});

declare const notesOrJob: typeof Notes | typeof Job;
export const requiresUnion = Plugin.define(Digest, {
  // @ts-expect-error (requires, union) an element that may be either plugin proves neither
  requires: [notesOrJob],
  setup: () => Effect.succeed({ send: callsJob, feed }),
});

declare const notesOrBoth: readonly [typeof Notes] | readonly [typeof Notes, typeof Job];
export const requiresTupleUnion = Plugin.define(Digest, {
  // @ts-expect-error (requires, tuple union) a requires that may or may not hold a plugin proves nothing
  requires: notesOrBoth,
  setup: () => Effect.succeed({ send: callsJob, feed }),
});

declare const someId: string;
const Dynamic = Plugin.api(someId, {
  actions: {
    send: Action.command({ description: "Send.", output: Schema.Struct({ sent: Schema.Int }) }),
  },
});
// @ts-expect-error (requires, dynamic id) a plugin whose id is any string could be any plugin
export const dynamicId = Plugin.define(Dynamic, {
  setup: () => Effect.succeed({ send: callsJob }),
});

declare const jobLikeId: `pico/jo${string}`;
const JobLike = Plugin.api(jobLikeId, {
  actions: {
    send: Action.command({ description: "Send.", output: Schema.Struct({ sent: Schema.Int }) }),
  },
});
// @ts-expect-error (requires, id pattern) a plugin whose id is a pattern could be pico/job
export const patternId = Plugin.define(JobLike, {
  setup: () => Effect.succeed({ send: callsJob }),
});
export const requiresPatternId = Plugin.define(Digest, {
  // @ts-expect-error (requires, id pattern) a required plugin whose id is a pattern proves no plugin
  requires: [JobLike],
  setup: () => Effect.succeed({ send: callsJob, feed }),
});
// @effect-diagnostics missingEffectContext:error

const byName = Effect.asVoid(Kernel.call("pico/job/wait", { seconds: 1 }));
const followByName = Stream.runDrain(Kernel.subscribe("pico/job/lines", {}));
const readCatalog = Effect.asVoid(Kernel.catalog);
const viaInstance = Effect.gen(function* () {
  const kernel = yield* Kernel;
  yield* kernel.call("pico/job/wait", { seconds: 1 });
});
const viaServiceOption = Effect.gen(function* () {
  const kernel = yield* Effect.serviceOption(Kernel);
  if (Option.isSome(kernel)) yield* kernel.value.call("pico/job/wait", { seconds: 1 });
});
const followViaServiceOption = Stream.unwrap(
  Effect.map(Effect.serviceOption(Kernel), (kernel) =>
    Option.isSome(kernel)
      ? Stream.map(kernel.value.subscribe("pico/job/lines", {}), () => ({ text: "line" }))
      : Stream.empty,
  ),
);

// @effect-diagnostics missingEffectContext:off
export const kernelHandlerCall = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, handler, Kernel.call) `send` calls pico/job/wait by name, and pico/kernel is not in requires
    Effect.succeed({ send: { run: () => Effect.as(byName, { sent: 1 }) }, feed }),
});
export const kernelHandlerSubscribe = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, handler, Kernel.subscribe) `send` follows pico/job/lines by name, and pico/kernel is not in requires
    Effect.succeed({ send: { run: () => Effect.as(followByName, { sent: 1 }) }, feed }),
});
export const kernelHandlerCatalog = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, handler, Kernel.catalog) `send` reads the catalog, and pico/kernel is not in requires
    Effect.succeed({ send: { run: () => Effect.as(readCatalog, { sent: 1 }) }, feed }),
});
export const kernelHandlerKernelInstance = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, handler, Kernel instance) `send` takes the Kernel service, and pico/kernel is not in requires
    Effect.succeed({ send: { run: () => Effect.as(viaInstance, { sent: 1 }) }, feed }),
});
export const kernelHandlerServiceOption = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, handler, serviceOption) `send` finds the Kernel service with serviceOption and calls by name, and pico/kernel is not in requires
    Effect.succeed({ send: { run: () => Effect.as(viaServiceOption, { sent: 1 }) }, feed }),
});
export const kernelStreamServiceOption = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, stream, serviceOption) `feed` finds the Kernel service with serviceOption and follows by name, and pico/kernel is not in requires
    Effect.succeed({ send: sent, feed: { run: () => followViaServiceOption } }),
});
export const kernelHooksOnCall = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, Hooks.on, Kernel.call) a pico/notes/added handler calls pico/job/wait by name, and pico/kernel is not in requires
    Effect.as(
      Hooks.on(Notes.hooks.added, (note) => Effect.as(byName, note)),
      { send: sent, feed },
    ),
});
export const kernelHooksOnSubscribe = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, Hooks.on, Kernel.subscribe) a pico/notes/added handler follows pico/job/lines by name, and pico/kernel is not in requires
    Effect.as(
      Hooks.on(Notes.hooks.added, (note) => Effect.as(followByName, note)),
      { send: sent, feed },
    ),
});
export const kernelHooksOnCatalog = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, Hooks.on, Kernel.catalog) a pico/notes/added handler reads the catalog, and pico/kernel is not in requires
    Effect.as(
      Hooks.on(Notes.hooks.added, (note) => Effect.as(readCatalog, note)),
      { send: sent, feed },
    ),
});
export const kernelHooksOnKernelInstance = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, Hooks.on, Kernel instance) a pico/notes/added handler takes the Kernel service, and pico/kernel is not in requires
    Effect.as(
      Hooks.on(Notes.hooks.added, (note) => Effect.as(viaInstance, note)),
      { send: sent, feed },
    ),
});
export const kernelHooksOnServiceOption = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, Hooks.on, serviceOption) a pico/notes/added handler finds the Kernel service with serviceOption and calls by name, and pico/kernel is not in requires
    Effect.as(
      Hooks.on(Notes.hooks.added, (note) => Effect.as(viaServiceOption, note)),
      { send: sent, feed },
    ),
});
export const kernelActionCallCall = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, action-call, Kernel.call) a pico/kernel/action-call handler calls pico/job/wait by name, and pico/kernel is not in requires
    Effect.as(
      Hooks.on(KernelApi.hooks["action-call"], (value) => Effect.as(byName, value)),
      { send: sent, feed },
    ),
});
export const kernelActionCallSubscribe = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, action-call, Kernel.subscribe) a pico/kernel/action-call handler follows pico/job/lines by name, and pico/kernel is not in requires
    Effect.as(
      Hooks.on(KernelApi.hooks["action-call"], (value) => Effect.as(followByName, value)),
      { send: sent, feed },
    ),
});
export const kernelActionCallCatalog = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, action-call, Kernel.catalog) a pico/kernel/action-call handler reads the catalog, and pico/kernel is not in requires
    Effect.as(
      Hooks.on(KernelApi.hooks["action-call"], (value) => Effect.as(readCatalog, value)),
      { send: sent, feed },
    ),
});
export const kernelActionCallKernelInstance = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, action-call, Kernel instance) a pico/kernel/action-call handler takes the Kernel service, and pico/kernel is not in requires
    Effect.as(
      Hooks.on(KernelApi.hooks["action-call"], (value) => Effect.as(viaInstance, value)),
      { send: sent, feed },
    ),
});
export const kernelStartedCall = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, started, Kernel.call) a pico/kernel/started handler calls pico/job/wait by name, and pico/kernel is not in requires
    Effect.as(
      Hooks.on(KernelApi.hooks.started, () => byName),
      { send: sent, feed },
    ),
});
export const kernelStartedSubscribe = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, started, Kernel.subscribe) a pico/kernel/started handler follows pico/job/lines by name, and pico/kernel is not in requires
    Effect.as(
      Hooks.on(KernelApi.hooks.started, () => followByName),
      { send: sent, feed },
    ),
});
export const kernelStartedCatalog = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, started, Kernel.catalog) a pico/kernel/started handler reads the catalog, and pico/kernel is not in requires
    Effect.as(
      Hooks.on(KernelApi.hooks.started, () => readCatalog),
      { send: sent, feed },
    ),
});
export const kernelStartedKernelInstance = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (kernel, started, Kernel instance) a pico/kernel/started handler takes the Kernel service, and pico/kernel is not in requires
    Effect.as(
      Hooks.on(KernelApi.hooks.started, () => viaInstance),
      { send: sent, feed },
    ),
});
export const setupReachesKernel = Plugin.define(Digest, {
  requires: [KernelApi],
  setup: () =>
    // @ts-expect-error (setup, Kernel required) a setup cannot call by name, even when it requires pico/kernel
    Effect.as(byName, { send: sent, feed }),
});
// @effect-diagnostics missingEffectContext:error
