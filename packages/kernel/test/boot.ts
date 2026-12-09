import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Kernel from "@pico/kernel";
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

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const bootDefect = (plugins: ReadonlyArray<Kernel.Enabled>) =>
  Effect.map(Effect.exit(Effect.scoped(booted(plugins))), (exit) =>
    Exit.isSuccess(exit)
      ? "booted"
      : `${Cause.hasDies(exit.cause) ? "died" : "failed"}: ${messageOf(Cause.squash(exit.cause))}`,
  );

export const on = { _tag: "On" } as const;

export const off = <R extends Kernel.OffReason>(reason: R) => ({ _tag: "Off", reason }) as const;

export const settle = Effect.gen(function* () {
  for (let turn = 0; turn < 50; turn++) yield* Effect.yieldNow;
});
