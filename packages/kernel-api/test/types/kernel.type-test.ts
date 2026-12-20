// Compiled by `bun run typecheck` and never run.
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { ActionFailed, Hooks, Kernel, KernelApi, Plugin } from "@usepico/kernel-api";
import {
  Caller,
  callerHandlers,
  Declared,
  failOnFailure,
  recordByName,
  streamsText,
} from "./plugins.ts";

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

// A handler's run reaches Kernel only when the plugin requires pico/kernel. It only takes Kernel,
// for the reason given at takeKernel.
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

// A hook handler reaches Kernel only when the plugin requires pico/kernel. It only takes Kernel,
// for the reason given at takeKernel.
export const hookHandlerTakesKernel = Plugin.define(Caller, {
  requires: [Declared],
  setup: () =>
    // @ts-expect-error kernel in a hook handler: the Kernel service
    Effect.as(
      Hooks.on(Declared.hooks.text, (text) => Effect.as(takeKernel, text), { stage: "extend" }),
      callerHandlers,
    ),
});

// A setup cannot call by name, even with pico/kernel in requires.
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
