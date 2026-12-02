import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Scope from "effect/Scope";
import type { ActionName, HandlerServices, PluginId, SetupServices } from "@pico/plugin-api";
import { actionsFor } from "./actions.ts";
import { callIds } from "./call-chain.ts";
import { delegate } from "./delegate.ts";
import { hooksFor } from "./hooks.ts";
import type { Registered } from "./invoke.ts";
import { keys } from "./keys.ts";
import { works as makeWorks } from "./lifecycle.ts";
import { pluginData } from "./plugin-data.ts";
import { type Enabled, enter } from "./plugin.ts";
import { setupOrder } from "./plugin-set.ts";
import { type OffReason, offMessage, type PluginStatus } from "./plugin-statuses.ts";
import { sessionsFor } from "./sessions.ts";
import { startup as makeStartup } from "./startup.ts";
import { Store } from "./store.ts";
import { transcriptOf } from "./transcript.ts";

const setupTimeout = Duration.minutes(1);

export const load = (enabled: ReadonlyArray<Enabled>) =>
  Effect.gen(function* () {
    const order = yield* setupOrder(enabled.map(enter));
    const store = yield* Store;
    const transcript = transcriptOf(store);
    const registry = new Map<ActionName, Registered>();
    const statuses = new Map<PluginId, PluginStatus>();
    const on = (plugin: PluginId) => statuses.get(plugin)?._tag === "On";
    const startup = makeStartup();
    const works = makeWorks();
    const state = { registry, startup, next: callIds() };
    const off = (plugin: PluginId, reason: OffReason) =>
      Effect.logWarning(`${plugin} is off: ${offMessage(reason)}`).pipe(
        Effect.annotateLogs({ plugin }),
        Effect.andThen(Effect.sync(() => statuses.set(plugin, { _tag: "Off", reason }))),
      );
    const setups = yield* Scope.fork(yield* Effect.scope, "sequential");
    for (const plugin of order) {
      const notOn = plugin.requires.filter((id) => !on(id));
      if (Arr.isReadonlyArrayNonEmpty(notOn)) {
        yield* off(plugin.id, { _tag: "Requires", plugins: notOn });
        continue;
      }
      const own = yield* Scope.fork(setups, "sequential");
      const hooks = hooksFor(plugin.id, startup.register, () => services);
      const services: Context.Context<HandlerServices> = Context.mergeAll(
        sessionsFor(store, plugin.id),
        transcript,
        actionsFor(plugin.id, plugin.declared, state),
        hooks,
        keys,
        pluginData,
      );
      const setupServices: Context.Context<SetupServices> = Context.mergeAll(
        transcript,
        hooks,
        works.lifecycleFor({ id: plugin.id, scope: own, services }),
        keys,
        pluginData,
      );
      const exit = yield* plugin.setup.pipe(
        Effect.provideContext(setupServices),
        Scope.provide(own),
        Effect.timeoutOption(setupTimeout),
        Effect.exit,
      );
      if (Exit.isFailure(exit) || Option.isNone(exit.value)) {
        yield* Scope.close(own, exit);
        yield* off(
          plugin.id,
          Exit.isFailure(exit)
            ? {
                _tag: "SetupFailed",
                message: Cause.prettyErrors(exit.cause)
                  .map((error) => error.message)
                  .join("; "),
              }
            : { _tag: "SetupTimedOut", after: setupTimeout },
        );
        continue;
      }
      statuses.set(plugin.id, { _tag: "On" });
      for (const { action, handler } of exit.value.value)
        registry.set(action.name, {
          action,
          handler,
          services: Context.merge(services, delegate),
        });
    }
    yield* startup.finish(on);
    yield* works.start;
    return statuses;
  });
