// Compiled by `bun run typecheck` and never run.
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { ActionFailed, Actions, Hooks, Kernel, KernelApi, Plugin } from "@usepico/kernel-api";
import {
  answersText,
  Caller,
  callerHandlers,
  Declared,
  failOnFailure,
  recordByName,
  recordOrFail,
  streamsText,
} from "./plugins.ts";

// record answers with {}, so a case that records has no answer to use.
const recordDeclared = (entry: string) => Actions.call(Declared.actions.record, { entry });
const followTexts = Effect.map(
  Kernel.subscribe("test/declared/stream", {}),
  Stream.filter(Schema.is(Schema.String)),
);
const recordFollowedTexts = Effect.scoped(
  Effect.flatMap(followTexts, (texts) => Stream.runForEach(texts, recordDeclared)),
);
const recordCatalogSize = Effect.flatMap(Kernel.catalog, (entries) =>
  recordDeclared(`${entries.length} actions`),
);
// These cases only take Kernel: a method call would add Uses<pico/kernel> itself, and the case
// would fail without the service check it proves.
const takeKernel = Effect.asVoid(Effect.service(Kernel));
const recordThroughServiceOption = (text: string) =>
  Effect.gen(function* () {
    const kernel = yield* Effect.serviceOption(Kernel);
    if (Option.isNone(kernel))
      return yield* Effect.fail(ActionFailed.failed("no Kernel to record with"));
    const outcome = yield* kernel.value.call("test/declared/record", { entry: text });
    yield* failOnFailure("test/declared/record")(outcome);
  });
const followThroughServiceOption = Effect.flatMap(Effect.serviceOption(Kernel), (kernel) =>
  Option.isSome(kernel)
    ? Effect.map(
        kernel.value.subscribe("test/declared/stream", {}),
        Stream.filter(Schema.is(Schema.String)),
      )
    : Effect.succeed(Stream.empty),
);

// @effect-diagnostics missingEffectContext:off

// A handler's run reaches Kernel only when the plugin requires pico/kernel.
export const runCallsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in run: Kernel.call
    Effect.succeed({
      command: { run: () => Effect.as(recordOrFail("text"), "recorded") },
      stream: streamsText,
    }),
});
export const runFollowsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in run: Kernel.subscribe
    Effect.succeed({ command: answersText, stream: { run: () => followTexts } }),
});
export const runReadsCatalog = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in run: Kernel.catalog
    Effect.succeed({
      command: { run: () => Effect.map(Kernel.catalog, (entries) => `${entries.length} actions`) },
      stream: streamsText,
    }),
});
// Only takes Kernel, for the reason given at takeKernel.
export const runTakesKernel = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in run: the Kernel service
    Effect.succeed({ command: { run: () => Effect.as(takeKernel, "text") }, stream: streamsText }),
});

// A Kernel found with serviceOption calls and follows by name only when the plugin requires
// pico/kernel.
export const runCallsThroughServiceOption = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in run: serviceOption, then call
    Effect.succeed({
      command: { run: () => Effect.as(recordThroughServiceOption("text"), "recorded") },
      stream: streamsText,
    }),
});
export const streamFollowsThroughServiceOption = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a stream handler: serviceOption, then subscribe
    Effect.succeed({
      command: callerHandlers.command,
      stream: { run: () => followThroughServiceOption },
    }),
});
export const hookHandlerCallsThroughServiceOption = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a hook handler: serviceOption, then call
    Effect.as(
      Hooks.on(Declared.hooks.text, (text) => Effect.as(recordThroughServiceOption(text), text), {
        stage: "extend",
      }),
      callerHandlers,
    ),
});

// A handler of a plugin's hook reaches Kernel only when the plugin requires pico/kernel.
export const hookHandlerCallsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a hook handler: Kernel.call
    Effect.as(
      Hooks.on(Declared.hooks.text, (text) => Effect.as(recordByName(text), text), {
        stage: "extend",
      }),
      callerHandlers,
    ),
});
export const hookHandlerFollowsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a hook handler: Kernel.subscribe
    Effect.as(
      Hooks.on(Declared.hooks.text, (text) => Effect.as(recordFollowedTexts, text), {
        stage: "extend",
      }),
      callerHandlers,
    ),
});
export const hookHandlerReadsCatalog = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a hook handler: Kernel.catalog
    Effect.as(
      Hooks.on(Declared.hooks.text, (text) => Effect.as(recordCatalogSize, text), {
        stage: "extend",
      }),
      callerHandlers,
    ),
});
// Only takes Kernel, for the reason given at takeKernel.
export const hookHandlerTakesKernel = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a hook handler: the Kernel service
    Effect.as(
      Hooks.on(Declared.hooks.text, (text) => Effect.as(takeKernel, text), { stage: "extend" }),
      callerHandlers,
    ),
});

// A pico/kernel/action-call handler reaches Kernel only when the plugin requires pico/kernel.
export const actionCallHandlerCallsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in an action-call handler: Kernel.call
    Effect.as(
      Hooks.on(
        KernelApi.hooks["action-call"],
        (value) => Effect.as(recordByName(value.call.action), value),
        { stage: "extend" },
      ),
      callerHandlers,
    ),
});
export const actionCallHandlerFollowsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in an action-call handler: Kernel.subscribe
    Effect.as(
      Hooks.on(KernelApi.hooks["action-call"], (value) => Effect.as(recordFollowedTexts, value), {
        stage: "extend",
      }),
      callerHandlers,
    ),
});
export const actionCallHandlerReadsCatalog = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in an action-call handler: Kernel.catalog
    Effect.as(
      Hooks.on(KernelApi.hooks["action-call"], (value) => Effect.as(recordCatalogSize, value), {
        stage: "extend",
      }),
      callerHandlers,
    ),
});
// Only takes Kernel, for the reason given at takeKernel.
export const actionCallHandlerTakesKernel = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in an action-call handler: the Kernel service
    Effect.as(
      Hooks.on(KernelApi.hooks["action-call"], (value) => Effect.as(takeKernel, value), {
        stage: "extend",
      }),
      callerHandlers,
    ),
});

// A pico/kernel/started handler reaches Kernel only when the plugin requires pico/kernel.
export const startedHandlerCallsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a started handler: Kernel.call
    Effect.as(
      Hooks.on(KernelApi.hooks.started, () => recordByName("started"), { stage: "extend" }),
      callerHandlers,
    ),
});
// A started handler forks the follow into the setup's scope, as the docs tell authors to do with
// long work.
export const startedHandlerFollowsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a started handler: Kernel.subscribe
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      yield* Hooks.on(
        KernelApi.hooks.started,
        () => Effect.asVoid(Effect.forkIn(recordFollowedTexts, scope)),
        { stage: "extend" },
      );
      return callerHandlers;
    }),
});
export const startedHandlerReadsCatalog = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a started handler: Kernel.catalog
    Effect.as(
      Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(recordCatalogSize), {
        stage: "extend",
      }),
      callerHandlers,
    ),
});
// Only takes Kernel, for the reason given at takeKernel.
export const startedHandlerTakesKernel = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a started handler: the Kernel service
    Effect.as(
      Hooks.on(KernelApi.hooks.started, () => takeKernel, { stage: "extend" }),
      callerHandlers,
    ),
});

// A setup cannot call by name, with or without pico/kernel in requires.
const NoActions = Plugin.api("test/no-actions", {});
export const setupCallsByName = Plugin.define(NoActions, {
  // @ts-expect-error setup: a call by name
  setup: () => recordByName("set up"),
});
export const setupCallsByNameRequiringKernel = Plugin.define(Caller, {
  requires: [KernelApi],
  setup: () =>
    // @ts-expect-error setup: requiring pico/kernel, a call by name
    Effect.as(recordByName("set up"), callerHandlers),
});

// @effect-diagnostics missingEffectContext:error

// pico/kernel is the kernel's own plugin, which no plugin defines.
// @ts-expect-error reserved name: KernelApi
export const definesKernel = Plugin.define(KernelApi, { setup: () => Effect.void });
const ClaimsKernelName = Plugin.api("pico/kernel", {});
// @ts-expect-error reserved name: an api built with pico/kernel
export const definesKernelName = Plugin.define(ClaimsKernelName, { setup: () => Effect.void });
