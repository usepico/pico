// Compiled by `bun run typecheck` and never run.
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Actions, Hooks, Kernel, KernelApi, Plugin } from "@pico/kernel-api";
import { answersText, Caller, callerHandlers, Declared, streamsText } from "./plugins.ts";

const recordByName = (text: string) => Kernel.call("test/declared/record", { text });
const followTexts = Kernel.subscribe("test/declared/stream", {}).pipe(
  Stream.filter(Schema.is(Schema.String)),
);
const recordFollowedTexts = Stream.runForEach(followTexts, (text) =>
  Actions.call(Declared.actions.record, { text }),
);
const recordCatalogSize = Effect.flatMap(Kernel.catalog, (entries) =>
  Actions.call(Declared.actions.record, { text: `${entries.length} actions` }),
);
const takeKernel = Effect.asVoid(Effect.service(Kernel));
const recordThroughServiceOption = (text: string) =>
  Effect.gen(function* () {
    const kernel = yield* Effect.serviceOption(Kernel);
    if (Option.isNone(kernel)) return "no kernel";
    const outcome = yield* kernel.value.call("test/declared/record", { text });
    return outcome._tag;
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
      command: { run: () => Effect.map(recordByName("text"), (outcome) => outcome._tag) },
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
      command: { run: () => recordThroughServiceOption("text") },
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
      Hooks.on(Declared.hooks.text, (text) => Effect.as(recordFollowedTexts, text)),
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
      Hooks.on(KernelApi.hooks["action-call"], (value) => Effect.as(recordFollowedTexts, value)),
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
      Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(recordByName("started"))),
      callerHandlers,
    ),
});
export const startedHandlerFollowsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a started handler: Kernel.subscribe
    Effect.as(
      Hooks.on(KernelApi.hooks.started, () => recordFollowedTexts),
      callerHandlers,
    ),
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
  setup: () => Effect.asVoid(recordByName("set up")),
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
                  Effect.asVoid(kernel.call("test/declared/record", { text: settled._tag })),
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
