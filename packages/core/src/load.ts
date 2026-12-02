import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import type { ActionName, HandlerServices, PluginId } from "@pico/plugin-api";
import { actionsFor } from "./actions.ts";
import { callIds } from "./call-chain.ts";
import { delegate } from "./delegate.ts";
import { hooksFor } from "./hooks.ts";
import type { Registered } from "./invoke.ts";
import { keys } from "./keys.ts";
import { LoadFailed, SetupFailed } from "./load-failed.ts";
import { pluginData } from "./plugin-data.ts";
import { type Enabled, enter } from "./plugin.ts";
import { setupOrder } from "./plugin-set.ts";
import { sessionsFor } from "./sessions.ts";
import { type Startup, startup as makeStartup } from "./startup.ts";
import { Store } from "./store.ts";
import { transcriptOf } from "./transcript.ts";

const setupFailed = (plugin: PluginId, error: unknown) =>
  new LoadFailed({ reason: new SetupFailed({ plugin, error }) });

const run = (enabled: ReadonlyArray<Enabled>, startup: Startup) =>
  Effect.gen(function* () {
    const order = yield* setupOrder(enabled.map(enter));
    const store = yield* Store;
    const transcript = transcriptOf(store);
    const registry = new Map<ActionName, Registered>();
    const state = {
      registry,
      owners: new Map(
        order.flatMap((plugin) => plugin.actions.map((action) => [action.name, action.plugin])),
      ),
      startup,
      next: callIds(),
    };
    const setups = yield* Scope.fork(yield* Effect.scope, "sequential");
    for (const plugin of order) {
      const services: Context.Context<HandlerServices> = Context.mergeAll(
        sessionsFor(store, plugin.id),
        transcript,
        actionsFor(plugin.id, plugin.declared, state),
        hooksFor(plugin.id, startup, () => services),
        keys,
        pluginData,
      );
      const own = yield* Scope.fork(setups, "sequential");
      const handlers = yield* startup.setUp(plugin.id, plugin.setup).pipe(
        Effect.provideContext(services),
        Scope.provide(own),
        Effect.mapError((error) => setupFailed(plugin.id, error)),
        Effect.catchDefect((defect) => Effect.fail(setupFailed(plugin.id, defect))),
      );
      for (const { action, handler } of handlers)
        registry.set(action.name, {
          action,
          handler,
          services: Context.merge(services, delegate),
        });
    }
    yield* startup.finish;
  });

export const load = (enabled: ReadonlyArray<Enabled>) =>
  Effect.flatMap(makeStartup, (startup) =>
    Effect.onError(run(enabled, startup), () => startup.abort),
  );
