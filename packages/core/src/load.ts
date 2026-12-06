import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import type { ActionName, HandlerServices, PluginId, SetupServices } from "@pico/plugin-api";
import { actionsFor } from "./actions.ts";
import type { OnBootStep } from "./boot-step.ts";
import { callIds } from "./call-chain.ts";
import { concluding as makeConcluding } from "./concluding.ts";
import { delegates } from "./delegate.ts";
import { hooksFor } from "./hooks.ts";
import type { Registered } from "./invoke.ts";
import { works as makeWorks } from "./lifecycle.ts";
import { withOwnServices } from "./own-services.ts";
import { pluginData } from "./plugin-data.ts";
import { type Enabled, enter } from "./plugin.ts";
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
    const order = yield* setupOrder(enabled.map(enter));
    const store = yield* Store;
    const transcript = transcriptOf(store);
    const registry = new Map<ActionName, Registered>();
    const statuses = new Map<PluginId, PluginStatus>();
    const on = (plugin: PluginId) => statuses.get(plugin)?._tag === "On";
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
    const stop = (
      plugin: PluginId,
      scope: Scope.Closeable,
      exit: Exit.Exit<unknown, unknown>,
      reason: OffReason,
    ) =>
      Effect.andThen(
        off(plugin, reason),
        detached(
          closed(scope, exit).pipe(
            Effect.catchCause((cause) => warn(plugin, `the cleanup of ${plugin} failed`, cause)),
          ),
        ),
      );
    const setups = yield* Effect.acquireRelease(Scope.make("sequential"), closed);
    yield* Effect.addFinalizer(() => concluding.drained);
    const runs = yield* makeRuns(store, state);
    const delegate = delegates(store, state);
    for (const plugin of order) {
      const notOn = plugin.requires.filter((id) => !on(id));
      if (Arr.isReadonlyArrayNonEmpty(notOn)) {
        yield* off(plugin.id, { _tag: "Requires", plugins: notOn });
        continue;
      }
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
      for (const bound of exit.value)
        registry.set(
          bound.action.name,
          bound.delegates ? { ...bound, services, delegate } : { ...bound, services },
        );
    }
    yield* startup.finish(on);
    const started = yield* startup.started;
    yield* boot.onBootStep({ _tag: "Recover" });
    yield* runs.recovery;
    yield* boot.onBootStep({ _tag: "StartWork" });
    yield* works.start;
    return { statuses, started, state };
  });
