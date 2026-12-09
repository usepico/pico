// Compiled by `bun run typecheck` and never run.
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { Actions, Hooks, Kernel, KernelApi, Plugin } from "@pico/kernel-api";
import {
  answersText,
  Caller,
  callerHandlers,
  Declared,
  recordByName,
  streamsText,
  warnOnFailure,
} from "./plugins.ts";

// record answers with {}, so a case that records has no answer to use.
const recordDeclared = (entry: string) => Actions.call(Declared.actions.record, { entry });
const followTexts = Kernel.subscribe("test/declared/stream", {}).pipe(
  Stream.filter(Schema.is(Schema.String)),
);
const recordFollowedTexts = Stream.runForEach(followTexts, recordDeclared);
const recordFirstFollowedText = Stream.runForEach(Stream.take(followTexts, 1), recordDeclared);
const recordCatalogSize = Effect.flatMap(Kernel.catalog, (entries) =>
  recordDeclared(`${entries.length} actions`),
);
// These cases only take Kernel: a method call would add Uses<pico/kernel> itself, and the case
// would fail without the service check it proves.
const takeKernel = Effect.asVoid(Effect.service(Kernel));
const recordThroughServiceOption = (text: string) =>
  Effect.gen(function* () {
    const kernel = yield* Effect.serviceOption(Kernel);
    if (Option.isNone(kernel)) return yield* Effect.logWarning("no Kernel to record with");
    const outcome = yield* kernel.value.call("test/declared/record", { entry: text });
    yield* warnOnFailure("test/declared/record")(outcome);
  });
const followThroughServiceOption = Stream.unwrap(
  Effect.map(Effect.serviceOption(Kernel), (kernel) =>
    Option.isSome(kernel)
      ? Stream.filter(kernel.value.subscribe("test/declared/stream", {}), Schema.is(Schema.String))
      : Stream.empty,
  ),
);

// @effect-diagnostics missingEffectContext:off

// A handler's run reaches Kernel only when the plugin requires pico/kernel.
export const runCallsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in run: Kernel.call
    Effect.succeed({
      command: { run: () => Effect.as(recordByName("text"), "recorded") },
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
      Hooks.on(Declared.hooks.text, (text) => Effect.as(recordThroughServiceOption(text), text)),
      callerHandlers,
    ),
});

// A handler of a plugin's hook reaches Kernel only when the plugin requires pico/kernel.
export const hookHandlerCallsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a hook handler: Kernel.call
    Effect.as(
      Hooks.on(Declared.hooks.text, (text) => Effect.as(recordByName(text), text)),
      callerHandlers,
    ),
});
export const hookHandlerFollowsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a hook handler: Kernel.subscribe
    Effect.as(
      Hooks.on(Declared.hooks.text, (text) => Effect.as(recordFirstFollowedText, text)),
      callerHandlers,
    ),
});
export const hookHandlerReadsCatalog = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a hook handler: Kernel.catalog
    Effect.as(
      Hooks.on(Declared.hooks.text, (text) => Effect.as(recordCatalogSize, text)),
      callerHandlers,
    ),
});
// Only takes Kernel, for the reason given at takeKernel.
export const hookHandlerTakesKernel = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a hook handler: the Kernel service
    Effect.as(
      Hooks.on(Declared.hooks.text, (text) => Effect.as(takeKernel, text)),
      callerHandlers,
    ),
});

// A pico/kernel/action-call handler reaches Kernel only when the plugin requires pico/kernel.
export const actionCallHandlerCallsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in an action-call handler: Kernel.call
    Effect.as(
      Hooks.on(KernelApi.hooks["action-call"], (value) =>
        Effect.as(recordByName(value.call.action), value),
      ),
      callerHandlers,
    ),
});
export const actionCallHandlerFollowsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in an action-call handler: Kernel.subscribe
    Effect.as(
      Hooks.on(KernelApi.hooks["action-call"], (value) =>
        Effect.as(recordFirstFollowedText, value),
      ),
      callerHandlers,
    ),
});
export const actionCallHandlerReadsCatalog = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in an action-call handler: Kernel.catalog
    Effect.as(
      Hooks.on(KernelApi.hooks["action-call"], (value) => Effect.as(recordCatalogSize, value)),
      callerHandlers,
    ),
});
// Only takes Kernel, for the reason given at takeKernel.
export const actionCallHandlerTakesKernel = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in an action-call handler: the Kernel service
    Effect.as(
      Hooks.on(KernelApi.hooks["action-call"], (value) => Effect.as(takeKernel, value)),
      callerHandlers,
    ),
});

// A pico/kernel/started handler reaches Kernel only when the plugin requires pico/kernel.
export const startedHandlerCallsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a started handler: Kernel.call
    Effect.as(
      Hooks.on(KernelApi.hooks.started, () => recordByName("started")),
      callerHandlers,
    ),
});
// Following a stream is long work, so the started handler forks it into the setup's scope.
export const startedHandlerFollowsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a started handler: Kernel.subscribe
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      yield* Hooks.on(KernelApi.hooks.started, () =>
        Effect.asVoid(Effect.forkIn(recordFollowedTexts, scope)),
      );
      return callerHandlers;
    }),
});
export const startedHandlerReadsCatalog = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a started handler: Kernel.catalog
    Effect.as(
      Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(recordCatalogSize)),
      callerHandlers,
    ),
});
// Only takes Kernel, for the reason given at takeKernel.
export const startedHandlerTakesKernel = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a started handler: the Kernel service
    Effect.as(
      Hooks.on(KernelApi.hooks.started, () => takeKernel),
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

// A call by name from settled needs the Uses<pico/kernel> context the caller captured before the
// call, since settled itself takes no services.
export const settledCallsWithoutCapturedContext = Plugin.define(Caller, {
  requires: [KernelApi],
  setup: () =>
    Effect.succeed({
      command: {
        run: () =>
          Effect.gen(function* () {
            const kernel = yield* Kernel;
            const outcome = yield* kernel.call(
              "test/declared/query",
              { text: "text" },
              {
                // @ts-expect-error settled: a call by name without the captured context
                settled: (settled) =>
                  Effect.flatMap(
                    kernel.call("test/declared/record", { entry: settled }),
                    warnOnFailure("test/declared/record"),
                  ),
              },
            );
            return outcome._tag;
          }),
      },
      stream: streamsText,
    }),
});

// @effect-diagnostics missingEffectContext:error

// pico/kernel is the kernel's own plugin, which no plugin defines.
// @ts-expect-error reserved id: KernelApi
export const definesKernel = Plugin.define(KernelApi, { setup: () => Effect.void });
const ClaimsKernelId = Plugin.api("pico/kernel", {});
// @ts-expect-error reserved id: an api built with pico/kernel
export const definesKernelId = Plugin.define(ClaimsKernelId, { setup: () => Effect.void });
