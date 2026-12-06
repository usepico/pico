import * as Arr from "effect/Array";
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
import type { ActionName, HandlerServices, PluginId, SetupServices } from "@pico/plugin-api";
import { actionsFor } from "./actions.ts";
import type { OnBootStep } from "./boot-step.ts";
import { callIds } from "./call-chain.ts";
import { concluding as makeConcluding } from "./concluding.ts";
import { turnedOff } from "./conflict.ts";
import { delegates } from "./delegate.ts";
import { hooksFor } from "./hooks.ts";
import type { Registered } from "./invoke.ts";
import { works as makeWorks } from "./lifecycle.ts";
import { withOwnServices } from "./own-services.ts";
import { pluginData } from "./plugin-data.ts";
import { type Enabled, enter, type Plugin } from "./plugin.ts";
import { setupOrder } from "./plugin-set.ts";
import { type OffReason, offMessage, type PluginStatus } from "./plugin-statuses.ts";
import { providersFor } from "./providers.ts";
import { runs as makeRuns } from "./runs.ts";
import { sessionsFor } from "./sessions.ts";
import { startup as makeStartup } from "./startup.ts";
import { Store } from "./store.ts";
import { transcriptOf } from "./transcript.ts";

const defaultSetupTimeout = Duration.minutes(1);

const closed = (scope: Scope.Closeable, exit: Exit.Exit<unknown, unknown>) =>
  Scope.close(scope, exit).pipe(withOwnServices(Context.empty()));

const warn = (plugin: PluginId, message: string, cause: Cause.Cause<unknown>) =>
  Effect.logWarning(message, cause).pipe(Effect.annotateLogs({ plugin }));

const messageOf = (cause: Cause.Cause<unknown>) =>
  Cause.prettyErrors(cause)
    .map((error) => error.message)
    .join("; ");

export const load = (
  data: string,
  enabled: ReadonlyArray<Enabled>,
  boot: { readonly onBootStep: OnBootStep; readonly setupTimeout: Duration.Duration | undefined },
) =>
  Effect.gen(function* () {
    const setupTimeout = boot.setupTimeout ?? defaultSetupTimeout;
    const plugins = enabled.map(enter);
    const { order, off: early } = yield* setupOrder(plugins);
    const store = yield* Store;
    const transcript = transcriptOf(store);
    const registry = new Map<ActionName, Registered>();
    const statuses = new Map<PluginId, PluginStatus>();
    const on = (plugin: PluginId) => statuses.get(plugin)?._tag === "On";
    const yields = (plugin: PluginId) => plugins.some(({ id, yields }) => id === plugin && yields);
    const startup = makeStartup();
    const works = makeWorks();
    const concluding = yield* makeConcluding;
    const state = { registry, startup, next: callIds(concluding), concluding };
    const off = (plugin: PluginId, reason: OffReason) =>
      Effect.logWarning(`${plugin} is off: ${offMessage(reason)}`).pipe(
        Effect.annotateLogs({ plugin }),
        Effect.andThen(Effect.sync(() => statuses.set(plugin, { _tag: "Off", reason }))),
      );
    const lingering = yield* FiberSet.make();
    yield* Effect.addFinalizer(() => FiberSet.awaitEmpty(lingering));
    const detached = (effect: Effect.Effect<void>) =>
      Effect.asVoid(FiberSet.run(lingering, effect));
    const forkLingering = <A, E>(effect: Effect.Effect<A, E>) =>
      FiberSet.run(lingering, effect, { startImmediately: false });
    const cleanup = (plugin: PluginId, scope: Scope.Closeable, exit: Exit.Exit<unknown, unknown>) =>
      closed(scope, exit).pipe(
        Effect.catchCause((cause) => warn(plugin, `the cleanup of ${plugin} failed`, cause)),
      );
    const stop = (
      plugin: PluginId,
      scope: Scope.Closeable,
      exit: Exit.Exit<unknown, unknown>,
      reason: OffReason,
    ) => Effect.andThen(off(plugin, reason), detached(cleanup(plugin, scope, exit)));
    const setups = yield* Effect.acquireRelease(Scope.make("sequential"), closed);
    yield* Effect.addFinalizer(() => concluding.drained);
    const runs = yield* makeRuns(store, state);
    const delegate = delegates(store, state);
    const offForRequires = (plugin: Plugin) =>
      Effect.suspend(() => {
        const notOn = plugin.requires.filter((id) => !on(id));
        return Arr.isReadonlyArrayNonEmpty(notOn)
          ? Effect.as(off(plugin.id, { _tag: "Requires", plugins: notOn }), true)
          : Effect.succeed(false);
      });
    const setUp: Array<{ readonly id: PluginId; readonly scope: Scope.Closeable }> = [];
    for (const [plugin, reason] of early) yield* off(plugin, reason);
    for (const plugin of order) {
      if (yield* offForRequires(plugin)) continue;
      yield* boot.onBootStep({ _tag: "SetUp", plugin: plugin.id });
      const ownData = yield* Effect.exit(pluginData(data, plugin.id));
      if (Exit.isFailure(ownData)) {
        yield* off(plugin.id, { _tag: "SetupFailed", message: messageOf(ownData.cause) });
        continue;
      }
      const own = yield* Scope.fork(setups, "sequential");
      const hooks = hooksFor(plugin.id, startup.register, () => services);
      const services: Context.Context<HandlerServices> = Context.mergeAll(
        sessionsFor(store, plugin.id, runs),
        transcript,
        actionsFor(plugin.id, plugin.declared, state),
        hooks,
        ownData.value,
      );
      const setupServices: Context.Context<SetupServices> = Context.mergeAll(
        transcript,
        hooks,
        providersFor(plugin.id, startup.register.provider, () => services),
        works.lifecycleFor({ id: plugin.id, scope: own, services }),
        ownData.value,
      );
      const { fiber, ended } = yield* Effect.acquireUseRelease(
        forkLingering(plugin.setup.pipe(Scope.provide(own), withOwnServices(setupServices))),
        (fiber) =>
          Effect.map(Effect.timeoutOption(Fiber.await(fiber), setupTimeout), (ended) => ({
            fiber,
            ended,
          })),
        (fiber) => Effect.sync(() => fiber.interruptUnsafe()),
      );
      if (Option.isNone(ended)) {
        yield* stop(plugin.id, own, Exit.interrupt(), {
          _tag: "SetupTimedOut",
          after: setupTimeout,
        });
        yield* detached(
          Effect.flatMap(Fiber.await(fiber), (late) =>
            Exit.isFailure(late) && !Cause.hasInterruptsOnly(late.cause)
              ? warn(plugin.id, `the setup of ${plugin.id} failed after its deadline`, late.cause)
              : Effect.void,
          ),
        );
        continue;
      }
      const exit = ended.value;
      if (Exit.isFailure(exit)) {
        yield* stop(plugin.id, own, exit, {
          _tag: "SetupFailed",
          message: messageOf(exit.cause),
        });
        continue;
      }
      statuses.set(plugin.id, { _tag: "On" });
      setUp.push({ id: plugin.id, scope: own });
      for (const bound of exit.value)
        registry.set(
          bound.action.name,
          bound.delegates ? { ...bound, services, delegate } : { ...bound, services },
        );
    }
    while (true) {
      const finished = yield* Effect.result(startup.finish(on, yields));
      if (Result.isSuccess(finished)) break;
      for (const [plugin, reason] of yield* turnedOff(finished.failure, yields))
        yield* off(plugin, reason);
      for (const plugin of order) if (on(plugin.id)) yield* offForRequires(plugin);
    }
    const started = yield* startup.started;
    for (const [name, entry] of registry) if (!on(entry.action.plugin)) registry.delete(name);
    for (const { id, scope } of setUp.toReversed()) {
      if (on(id)) continue;
      yield* boot.onBootStep({ _tag: "Stop", plugin: id });
      const closing = yield* FiberSet.run(lingering, cleanup(id, scope, Exit.interrupt()));
      if (Option.isNone(yield* Effect.timeoutOption(Fiber.await(closing), setupTimeout)))
        yield* Effect.logWarning(
          `the cleanup of ${id} still runs after ${Duration.format(setupTimeout)}; the boot goes on without waiting for it`,
        ).pipe(Effect.annotateLogs({ plugin: id }));
    }
    yield* boot.onBootStep({ _tag: "Recover" });
    yield* runs.recovery;
    yield* boot.onBootStep({ _tag: "StartWork" });
    yield* works.start;
    return { statuses, started, state };
  });
