import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Scope from "effect/Scope";
import {
  type ActionName,
  type Hooks,
  KernelApi,
  type PluginData,
  type PluginName,
} from "@pico/kernel-api";
import { handlersOf, type Registered } from "./action-table.ts";
import type { OnBootStep } from "./boot-step.ts";
import { turnedOff } from "./conflict.ts";
import { hookRegistry } from "./hook-registry.ts";
import { hooksFor } from "./hooks.ts";
import { withOwnServices } from "./own-services.ts";
import { pluginData } from "./plugin-data.ts";
import { type Enabled, enter, type Plugin } from "./plugin.ts";
import { type OffReason, offMessage, type PluginStatus } from "./plugin-statuses.ts";
import { printable } from "./printable.ts";
import { runHook } from "./run-hook.ts";
import { setupOrder } from "./setup-order.ts";

const setupTimeout = Duration.minutes(1);

const warn = (plugin: PluginName, message: string, cause: Cause.Cause<unknown>) =>
  Effect.logWarning(message, printable(cause)).pipe(Effect.annotateLogs({ plugin }));

const messageOf = (cause: Cause.Cause<unknown>) =>
  Cause.prettyErrors(printable(cause))
    .map((error) => error.message)
    .join("; ");

interface Opened {
  readonly plugin: Plugin;
  readonly scope: Scope.Closeable;
  readonly services: Context.Context<PluginData | Hooks>;
}

export const boot = (enabled: ReadonlyArray<Enabled>, onBootStep: OnBootStep) =>
  Effect.gen(function* () {
    const plugins = enabled.map(enter);
    const { order, off: early } = yield* setupOrder(plugins);
    const byName = new Map(order.map((plugin) => [plugin.name, plugin] as const));
    const statuses = new Map<Plugin, PluginStatus>();
    const isOn = (plugin: Plugin | undefined) =>
      plugin !== undefined && statuses.get(plugin)?._tag === "On";
    const on = (name: PluginName) => name === KernelApi.name || isOn(byName.get(name));
    const yields = (name: PluginName) => byName.get(name)?.yields === true;
    const registry = hookRegistry();
    const actions = new Map<ActionName, Registered>();
    const off = (plugin: Plugin, reason: OffReason) =>
      Effect.logWarning(`${plugin.name} is off: ${offMessage(reason)}`).pipe(
        Effect.annotateLogs({ plugin: plugin.name }),
        Effect.andThen(Effect.sync(() => statuses.set(plugin, { _tag: "Off", reason }))),
      );
    const lingering = yield* FiberSet.make();
    yield* Effect.addFinalizer(() => FiberSet.awaitEmpty(lingering));
    const detached = (effect: Effect.Effect<void>) =>
      Effect.asVoid(FiberSet.run(lingering, effect));
    const cleanup = (opened: Opened, exit: Exit.Exit<unknown, unknown>) =>
      Scope.close(opened.scope, exit).pipe(
        withOwnServices(opened.services),
        Effect.catchCause((cause) =>
          warn(opened.plugin.name, `the cleanup of ${opened.plugin.name} failed`, cause),
        ),
      );
    const stop = (opened: Opened, exit: Exit.Exit<unknown, unknown>, reason: OffReason) =>
      Effect.andThen(off(opened.plugin, reason), detached(cleanup(opened, exit)));
    const opened: Array<Opened> = [];
    yield* Effect.addFinalizer((exit) =>
      Effect.forEach(opened.toReversed(), (each) => cleanup(each, exit), { discard: true }),
    );
    const offForRequires = (plugin: Plugin) =>
      Effect.suspend(() => {
        const [first, ...rest] = plugin.requires.filter((name) => !on(name));
        return first === undefined
          ? Effect.succeed(false)
          : Effect.as(off(plugin, { _tag: "Requires", plugins: [first, ...rest] }), true);
      });
    const setUp: Array<Opened> = [];
    for (const [plugin, reason] of early) yield* off(plugin, reason);
    for (const plugin of order) {
      if (yield* offForRequires(plugin)) continue;
      yield* onBootStep({ _tag: "SetUp", plugin: plugin.name });
      const scope = yield* Scope.make("sequential");
      const services: Context.Context<PluginData | Hooks> = Context.merge(
        pluginData(plugin.entry.dataDir),
        hooksFor(plugin.name, registry, () => services),
      );
      const own: Opened = { plugin, scope, services };
      opened.push(own);
      yield* registry.open(plugin.name);
      const { fiber, ended } = yield* Effect.acquireUseRelease(
        FiberSet.run(
          lingering,
          plugin.setup.pipe(Scope.provide(scope), withOwnServices(services)),
          { startImmediately: false },
        ),
        (fiber) =>
          Effect.map(Effect.timeoutOption(Fiber.await(fiber), setupTimeout), (ended) => ({
            fiber,
            ended,
          })),
        (fiber) =>
          Effect.andThen(
            registry.close(plugin.name),
            Effect.sync(() => fiber.interruptUnsafe()),
          ),
      );
      if (Option.isNone(ended)) {
        yield* stop(own, Exit.interrupt(), { _tag: "SetupTimedOut", after: setupTimeout });
        yield* detached(
          Effect.flatMap(Fiber.await(fiber), (late) =>
            Exit.isFailure(late) && !Cause.hasInterruptsOnly(late.cause)
              ? warn(
                  plugin.name,
                  `the setup of ${plugin.name} failed after its deadline`,
                  late.cause,
                )
              : Effect.void,
          ),
        );
        continue;
      }
      const exit = ended.value;
      if (Exit.isFailure(exit)) {
        yield* stop(own, exit, { _tag: "SetupFailed", message: messageOf(exit.cause) });
        continue;
      }
      const handlers = handlersOf(plugin.entry.definition.api.actions, exit.value);
      if (Result.isFailure(handlers)) {
        yield* stop(own, Exit.fail(handlers.failure), {
          _tag: "SetupFailed",
          message: handlers.failure,
        });
        continue;
      }
      statuses.set(plugin, { _tag: "On" });
      setUp.push(own);
      for (const [action, handler] of handlers.success)
        actions.set(action.name, { action, handler, services });
    }
    while (true) {
      const ordered = yield* Effect.result(registry.order(on));
      if (Result.isSuccess(ordered)) break;
      const turned = new Map(yield* turnedOff(ordered.failure, yields));
      for (const plugin of order) {
        const reason = turned.get(plugin.name);
        if (reason !== undefined) yield* off(plugin, reason);
      }
      for (const plugin of order) if (isOn(plugin)) yield* offForRequires(plugin);
    }
    for (const [name, { action }] of actions) if (!on(action.plugin)) actions.delete(name);
    for (const stopping of setUp.toReversed()) {
      const { plugin } = stopping;
      if (isOn(plugin)) continue;
      yield* onBootStep({ _tag: "Stop", plugin: plugin.name });
      const closing = yield* FiberSet.run(lingering, cleanup(stopping, Exit.interrupt()));
      if (Option.isNone(yield* Effect.timeoutOption(Fiber.await(closing), setupTimeout)))
        yield* Effect.logWarning(
          `the cleanup of ${plugin.name} still runs after ${Duration.format(setupTimeout)}; the boot goes on without waiting for it`,
        ).pipe(Effect.annotateLogs({ plugin: plugin.name }));
    }
    const recorded = [...statuses]
      .toSorted(([a], [b]) => a.index - b.index)
      .map(([plugin, status]) => ({ plugin: plugin.entry, status }));
    yield* onBootStep({ _tag: "Started" });
    yield* runHook(lingering, registry.handlers(KernelApi.hooks.started.name), undefined);
    return { statuses: recorded, actions };
  });
