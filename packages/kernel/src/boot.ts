import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as Option from "effect/Option";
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
import { checkCall } from "./action-call.ts";
import { callRegistry } from "./call-registry.ts";
import { callerServices } from "./caller.ts";
import { dispatcher } from "./dispatch.ts";
import { hookRegistry } from "./hook-registry.ts";
import { type HookOwner, hooksFor } from "./hooks.ts";
import { withOwnServices } from "./own-services.ts";
import { pluginData } from "./plugin-data.ts";
import { type Enabled, enter, type Plugin } from "./plugin.ts";
import { type OffReason, offMessage, type PluginStatus } from "./plugin-statuses.ts";
import { runHook } from "./run-hook.ts";
import { setupOrder } from "./setup-order.ts";

const setupTimeout = Duration.seconds(1);
const closeTimeout = Duration.seconds(1);

const warn = (plugin: PluginName, message: string, cause: Cause.Cause<unknown>) =>
  Effect.logWarning(message, cause).pipe(Effect.annotateLogs({ plugin }));

const messageOf = (cause: Cause.Cause<unknown>) =>
  Cause.prettyErrors(cause)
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
    const { order, off: early } = setupOrder(plugins);
    const byName = new Map(order.map((plugin) => [plugin.name, plugin] as const));
    const statuses = new Map<Plugin, PluginStatus>();
    const isOn = (plugin: Plugin | undefined) =>
      plugin !== undefined && statuses.get(plugin)?._tag === "On";
    const on = (name: PluginName) => name === KernelApi.name || isOn(byName.get(name));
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
    const calls = callRegistry(lingering);
    yield* Effect.addFinalizer(() => calls.shutdown);
    const dispatch = dispatcher(
      actions,
      calls,
      (call, parent, input) =>
        checkCall(
          lingering,
          registry.handlers(KernelApi.hooks["action-call"].name),
          call,
          parent,
          input,
        ),
      on,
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
      const data = pluginData(plugin.entry.dataDir);
      const owner: HookOwner = {
        name: plugin.name,
        hooks: plugin.hooks,
        services: (current) =>
          Context.mergeAll(
            data,
            hooksFor(owner, registry, lingering, current),
            callerServices(plugin, dispatch, current),
          ),
      };
      const services: Context.Context<PluginData | Hooks> = Context.merge(
        data,
        hooksFor(owner, registry, lingering, undefined),
      );
      const own: Opened = { plugin, scope, services };
      opened.push(own);
      yield* registry.open(plugin.name);
      const since = yield* Clock.currentTimeMillis;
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
      yield* Effect.logInfo(
        `${plugin.name} set up in ${(yield* Clock.currentTimeMillis) - since} ms`,
      ).pipe(Effect.annotateLogs({ plugin: plugin.name }));
      const exit = ended.value;
      if (Exit.isFailure(exit)) {
        yield* stop(own, exit, { _tag: "SetupFailed", message: messageOf(exit.cause) });
        continue;
      }
      statuses.set(plugin, { _tag: "On" });
      setUp.push(own);
      for (const [action, handler] of handlersOf(plugin.entry.definition.api.actions, exit.value))
        actions.set(action.name, { action, handler, services: owner.services });
    }
    for (let conflicts = yield* registry.order(on); conflicts.length > 0;) {
      const turned = new Map<PluginName, OffReason>();
      for (const [plugin, reason] of conflicts) if (!turned.has(plugin)) turned.set(plugin, reason);
      for (const plugin of order) {
        const reason = turned.get(plugin.name);
        if (reason !== undefined) yield* off(plugin, reason);
      }
      for (const plugin of order) if (isOn(plugin)) yield* offForRequires(plugin);
      conflicts = yield* registry.order(on);
    }
    for (const [name, { action }] of actions) if (!on(action.plugin)) actions.delete(name);
    for (const stopping of setUp.toReversed()) {
      const { plugin } = stopping;
      if (isOn(plugin)) continue;
      yield* onBootStep({ _tag: "Stop", plugin: plugin.name });
      const closing = yield* FiberSet.run(lingering, cleanup(stopping, Exit.interrupt()));
      if (Option.isNone(yield* Effect.timeoutOption(Fiber.await(closing), closeTimeout)))
        yield* Effect.logWarning(
          `the cleanup of ${plugin.name} still runs after ${Duration.format(closeTimeout)}; the boot goes on without waiting for it`,
        ).pipe(Effect.annotateLogs({ plugin: plugin.name }));
    }
    const recorded = [...statuses]
      .toSorted(([a], [b]) => a.index - b.index)
      .map(([plugin, status]) => ({ plugin: plugin.entry, status }));
    yield* onBootStep({ _tag: "Started" });
    yield* runHook(
      {
        lingering,
        under: undefined,
        check: () => Effect.void,
        onFailure: KernelApi.hooks.started.onFailure,
      },
      registry.handlers(KernelApi.hooks.started.name),
      undefined,
    );
    return { statuses: recorded, actions };
  });
