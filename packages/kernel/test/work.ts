import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, ActionFailed, Kernel, KernelApi, Plugin } from "@usepico/kernel-api";
import type { Lines } from "./plugins.ts";

export const WorkApi = Plugin.api("test/work", {
  actions: {
    echo: Action.query({
      description: "Return the text.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ text: Schema.String }),
    }),
    fail: Action.command({ description: "Fail.", output: Schema.String }),
    crash: Action.command({ description: "Die.", output: Schema.String }),
    odd: Action.query({ description: "Return a fraction as an integer.", output: Schema.Int }),
    // @effect-diagnostics-next-line schemaNumber:off -- this action returns Infinity
    huge: Action.query({ description: "Return Infinity.", output: Schema.Number }),
    hold: Action.command({ description: "Run until interrupted.", output: Schema.String }),
    quit: Action.command({ description: "Interrupt itself.", output: Schema.String }),
    slow: Action.command({
      description: "Run until interrupted, with a timeout of 2 seconds.",
      timeout: Duration.seconds(2),
      output: Schema.String,
    }),
    paced: Action.command({
      description: "Run until interrupted, with a timeout of the given seconds.",
      input: Schema.Struct({ seconds: Schema.Int }),
      output: Schema.String,
    }),
    fussy: Action.command({
      description: "Throw while it picks its timeout.",
      output: Schema.String,
    }),
    stubborn: Action.command({
      description: "Run 5 seconds without interruption.",
      output: Schema.String,
    }),
    nest: Action.command({
      description: "Call itself until left is 0.",
      input: Schema.Struct({ left: Schema.Int }),
      output: Schema.String,
    }),
    ticks: Action.query({
      description: "Stream 1, 2 and 3 as strings.",
      stream: true,
      output: Schema.FiniteFromString,
    }),
  },
});

export const work = (lines: Lines) => {
  const held = (name: string) =>
    Effect.andThen(
      Effect.sync(() => lines.push(`${name} started`)),
      Effect.never,
    ).pipe(Effect.onInterrupt(() => Effect.sync(() => lines.push(`${name} interrupted`))));
  return Plugin.define(WorkApi, {
    requires: [KernelApi],
    setup: () =>
      Effect.as(
        Effect.addFinalizer(() => Effect.sync(() => lines.push("close test/work"))),
        {
          echo: { run: ({ text }) => Effect.succeed({ text }) },
          fail: { run: () => Effect.fail(ActionFailed.failed("the disk is full")) },
          crash: { run: () => Effect.die(new Error("the handler crashed")) },
          odd: { run: () => Effect.succeed(1.5) },
          huge: { run: () => Effect.succeed(Number.POSITIVE_INFINITY) },
          hold: { run: () => held("hold") },
          quit: { run: () => Effect.interrupt },
          slow: { run: () => held("slow") },
          paced: { run: () => held("paced"), timeout: ({ seconds }) => Duration.seconds(seconds) },
          fussy: {
            run: () => Effect.succeed("never runs"),
            timeout: () => {
              throw new Error("the timeout is unreadable");
            },
          },
          stubborn: {
            run: () =>
              Effect.uninterruptible(
                Effect.sleep("5 seconds").pipe(
                  Effect.andThen(Effect.sync(() => lines.push("stubborn ended"))),
                  Effect.as("done"),
                ),
              ),
          },
          nest: {
            run: ({ left }, call) =>
              Effect.gen(function* () {
                const depth = call.chain.length + 1;
                if (left === 0) return `reached ${depth}`;
                const inner = yield* Kernel.call(WorkApi.actions.nest.name, { left: left - 1 });
                if (inner._tag === "Failure") {
                  lines.push(`call ${depth + 1}: ${inner.code}: ${inner.message}`);
                  return yield* ActionFailed.failed(inner.message);
                }
                return typeof inner.output === "string" ? inner.output : "not a string";
              }),
          },
          ticks: { run: () => Effect.succeed(Stream.make(1, 2, 3)) },
        },
      ),
  });
};
