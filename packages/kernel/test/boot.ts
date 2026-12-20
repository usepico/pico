import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as Kernel from "@usepico/kernel";
import type { Lines } from "./plugins.ts";

const stepLine = (step: Kernel.BootStep) =>
  step._tag === "Started" ? "step Started" : `step ${step._tag} ${step.plugin}`;

export const booted = (plugins: ReadonlyArray<Kernel.Enabled>, steps?: Lines) =>
  Layer.build(
    Kernel.layer({
      plugins,
      ...(steps === undefined
        ? {}
        : { onBootStep: (step) => Effect.sync(() => steps.push(stepLine(step))) }),
    }),
  );

export const statusesIn = (context: Context.Context<Kernel.PluginStatuses>) =>
  Context.get(context, Kernel.PluginStatuses).map(
    ({ plugin, status }) => [plugin.definition.api.name, status] as const,
  );

export const statusesOf = (plugins: ReadonlyArray<Kernel.Enabled>, steps?: Lines) =>
  Effect.scoped(Effect.map(booted(plugins, steps), statusesIn));

export const on = { _tag: "On" } as const;

export const off = <R extends Kernel.OffReason>(reason: R) => ({ _tag: "Off", reason }) as const;

export const settle = Effect.gen(function* () {
  for (let turn = 0; turn < 50; turn++) yield* Effect.yieldNow;
});

export const untilSleeps = (...millis: ReadonlyArray<number>) =>
  TestClock.testClockWith((clock) => {
    const now = clock.currentTimeMillisUnsafe();
    const asleep = () => {
      const left = clock.stateUnsafe().sleeps.map(([at]) => at - now);
      return millis.every(
        (at) =>
          left.filter((other) => other === at).length >=
          millis.filter((other) => other === at).length,
      );
    };
    const check: Effect.Effect<void> = Effect.suspend(() =>
      asleep() ? Effect.void : Effect.andThen(Effect.yieldNow, check),
    );
    return check;
  });
