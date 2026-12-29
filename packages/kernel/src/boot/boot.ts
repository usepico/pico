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
  type Paths,
  type PluginName,
} from "@usepico/kernel-api";
import { handlersOf, type Registered } from "../calls/action-table.ts";
import type { OnBootStep } from "./boot-step.ts";
import { checkCall } from "../hooks/action-call.ts";
import { callRegistry } from "../calls/call-registry.ts";
import { callerServices } from "../calls/caller.ts";
import { dispatcher } from "../calls/dispatch.ts";
import { hookRegistry } from "../hooks/hook-registry.ts";
import { checkedBy, type HookOwner, hooksFor } from "../hooks/hooks.ts";
import { withOwnServices } from "../own-services.ts";
import { pathsOf } from "./paths.ts";
import { type Enabled, enter, type Plugin } from "./plugin.ts";
import { type OffReason, offMessage, type PluginStatus } from "./plugin-statuses.ts";
import { runHook } from "../hooks/run-hook.ts";
import { StartRefused } from "./start-refused.ts";
import { setupOrder } from "./setup-order.ts";

const setupTimeout = Duration.seconds(10);

const warn = (plugin: PluginName, message: string, cause: Cause.Cause<unknown>) =>
  Effect.logWarning(message, cause).pipe(Effect.annotateLogs({ plugin }));

const messageOf = (cause: Cause.Cause<unknown>) =>
  Cause.prettyErrors(cause)
    .map((error) => error.message)
    .join("; ");

interface Opened {
  readonly plugin: Plugin;
  readonly scope: Scope.Closeable;
  readonly services: Context.Context<Paths | Hooks>;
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
      () => order.filter(isOn).map(({ name }) => name),
    );
    const offForRequires = (plugin: Plugin) =>
      Effect.suspend(() => {
        const [first, ...rest] = plugin.requires.filter((name) => !on(name));
        return first === undefined
          ? Effect.succeed(false)
          : Effect.as(off(plugin, { _tag: "Requires", plugins: [first, ...rest] }), true);
      });
    for (const [plugin, reason] of early) yield* off(plugin, reason);
    for (const plugin of order) {
      if (yield* offForRequires(plugin)) continue;
      yield* onBootStep({ _tag: "SetUp", plugin: plugin.name });
      const scope = yield* Scope.make("sequential");
      const paths = pathsOf(plugin.entry.paths);
      const owner: HookOwner = {
        name: plugin.name,
        hooks: plugin.hooks,
        services: (current) =>
          Context.mergeAll(
            paths,
            hooksFor(owner, registry, lingering, current),
            callerServices(plugin, dispatch, current),
          ),
      };
      const services: Context.Context<Paths | Hooks> = Context.merge(
        paths,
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
      for (const [action, handler] of handlersOf(plugin.entry.definition.api.actions, exit.value))
        actions.set(action.name, { action, handler, services: owner.services });
    }
    yield* registry.order(on);
    const recorded = [...statuses]
      .toSorted(([a], [b]) => a.index - b.index)
      .map(([plugin, status]) => ({ plugin: plugin.entry, status }));
    const { problems } = yield* runHook(
      {
        lingering,
        under: undefined,
        check: checkedBy(KernelApi.hooks["start-check"].value),
        onFailure: KernelApi.hooks["start-check"].onFailure,
      },
      registry.handlers(KernelApi.hooks["start-check"].name),
      { problems: [] },
    );
    if (problems.length > 0) {
      yield* onBootStep({ _tag: "Refused", problems });
      return yield* Effect.die(new StartRefused({ problems }));
    }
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
