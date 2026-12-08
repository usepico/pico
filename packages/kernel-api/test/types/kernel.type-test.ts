import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { Hooks, Kernel, KernelApi, Plugin } from "@pico/kernel-api";
import { Caller, callerHandlers, Declared, streamsText } from "./plugins.ts";

const callByName = Kernel.call("test/declared/query", { text: "text" });
const followByName = Stream.runDrain(Kernel.subscribe("test/declared/stream", {}));
const readCatalog = Effect.asVoid(Kernel.catalog);
const takeKernel = Effect.asVoid(Effect.service(Kernel));
const callThroughServiceOption = Effect.gen(function* () {
  const kernel = yield* Effect.serviceOption(Kernel);
  if (Option.isNone(kernel)) return "no kernel";
  const outcome = yield* kernel.value.call("test/declared/query", { text: "text" });
  return outcome._tag;
});
const followThroughServiceOption = Stream.unwrap(
  Effect.map(Effect.serviceOption(Kernel), (kernel) =>
    Option.isSome(kernel)
      ? Stream.map(kernel.value.subscribe("test/declared/stream", {}), () => "text")
      : Stream.empty,
  ),
);

// @effect-diagnostics missingEffectContext:off

// A handler's run reaches Kernel only when the plugin requires pico/kernel.
export const runCallsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in run: Kernel.call
    Effect.succeed({ command: { run: () => Effect.as(callByName, "text") }, stream: streamsText }),
});
export const runFollowsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in run: Kernel.subscribe
    Effect.succeed({
      command: { run: () => Effect.as(followByName, "text") },
      stream: streamsText,
    }),
});
export const runReadsCatalog = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in run: Kernel.catalog
    Effect.succeed({ command: { run: () => Effect.as(readCatalog, "text") }, stream: streamsText }),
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
    Effect.succeed({ command: { run: () => callThroughServiceOption }, stream: streamsText }),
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
      Hooks.on(Declared.hooks.text, (text) => Effect.as(callThroughServiceOption, text)),
      callerHandlers,
    ),
});

// A handler of a plugin's hook reaches Kernel only when the plugin requires pico/kernel.
export const hookHandlerCallsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a hook handler: Kernel.call
    Effect.as(
      Hooks.on(Declared.hooks.text, (text) => Effect.as(callByName, text)),
      callerHandlers,
    ),
});
export const hookHandlerFollowsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a hook handler: Kernel.subscribe
    Effect.as(
      Hooks.on(Declared.hooks.text, (text) => Effect.as(followByName, text)),
      callerHandlers,
    ),
});
export const hookHandlerReadsCatalog = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a hook handler: Kernel.catalog
    Effect.as(
      Hooks.on(Declared.hooks.text, (text) => Effect.as(readCatalog, text)),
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
      Hooks.on(KernelApi.hooks["action-call"], (value) => Effect.as(callByName, value)),
      callerHandlers,
    ),
});
export const actionCallHandlerFollowsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in an action-call handler: Kernel.subscribe
    Effect.as(
      Hooks.on(KernelApi.hooks["action-call"], (value) => Effect.as(followByName, value)),
      callerHandlers,
    ),
});
export const actionCallHandlerReadsCatalog = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in an action-call handler: Kernel.catalog
    Effect.as(
      Hooks.on(KernelApi.hooks["action-call"], (value) => Effect.as(readCatalog, value)),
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
      Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(callByName)),
      callerHandlers,
    ),
});
export const startedHandlerFollowsByName = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a started handler: Kernel.subscribe
    Effect.as(
      Hooks.on(KernelApi.hooks.started, () => followByName),
      callerHandlers,
    ),
});
export const startedHandlerReadsCatalog = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a started handler: Kernel.catalog
    Effect.as(
      Hooks.on(KernelApi.hooks.started, () => readCatalog),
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
  setup: () => Effect.asVoid(callByName),
});
export const setupCallsByNameRequiringKernel = Plugin.define(Caller, {
  requires: [KernelApi],
  setup: () =>
    // @ts-expect-error setup: requiring pico/kernel, a call by name
    Effect.as(callByName, callerHandlers),
});

// @effect-diagnostics missingEffectContext:error

// pico/kernel is the kernel's own plugin, which no plugin defines.
// @ts-expect-error reserved id: KernelApi
export const definesKernel = Plugin.define(KernelApi, { setup: () => Effect.void });
const ClaimsKernelId = Plugin.api("pico/kernel", {});
// @ts-expect-error reserved id: an api built with pico/kernel
export const definesKernelId = Plugin.define(ClaimsKernelId, { setup: () => Effect.void });
