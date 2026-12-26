import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { ActionFailed, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { AutomationApi } from "./api.ts";
import { runCrons } from "./crons.ts";
import { type Engine, openEngine } from "./engine.ts";
import type { Registration } from "./registration.ts";
import { accepted } from "./accepted.ts";
import { openStore } from "./store.ts";

interface Running {
  readonly registrations: ReadonlyMap<string, Registration>;
  readonly engine: Engine;
}

const Settings = Schema.Struct({
  groups: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Int.check(Schema.isGreaterThan(0))),
  ),
});

export const automation = Plugin.define(AutomationApi, {
  settings: Settings,
  setup: ({ groups = {} }) =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const { sql, store } = yield* openStore(yield* Paths.data);
      // None while no automation is registered: the engine then stays closed and polls nothing.
      const running = yield* Deferred.make<Running | undefined>();
      const open = Effect.gen(function* () {
        const all = yield* Hooks.run(AutomationApi.hooks.define, [], { plugins: "all" });
        const registrations = yield* accepted(all);
        if (registrations.size === 0) return undefined;
        const engine = yield* openEngine(
          sql,
          store,
          registrations,
          new Map(Object.entries(groups)),
        );
        const timed = [...registrations.values()].filter(({ crons }) => crons.length > 0);
        if (timed.length > 0) yield* Effect.forkIn(runCrons(store, engine, timed), scope);
        return { registrations, engine };
      }).pipe(
        Effect.tapCause((cause) => Effect.logError("pico/automation could not start", cause)),
        Effect.orDie,
      );
      yield* Hooks.on(
        KernelApi.hooks.started,
        () => open.pipe(Scope.provide(scope), Deferred.into(running), Effect.forkIn(scope)),
        { stage: "extend" },
      );
      return {
        start: {
          run: ({ id, automation: name, payload }) =>
            Effect.gen(function* () {
              const pico = yield* Deferred.await(running);
              if ((yield* store.find(id)) !== undefined) return { _tag: "Duplicate" } as const;
              const registration = pico?.registrations.get(name);
              if (pico === undefined || registration === undefined)
                return { _tag: "NoAutomation" } as const;
              yield* Schema.decodeEffect(Schema.toCodecJson(registration.workflow.payloadSchema))(
                payload,
              ).pipe(Effect.mapError(({ message }) => ActionFailed.failed(message)));
              const started = yield* Clock.currentTimeMillis;
              const execution = {
                id,
                automation: name,
                parent: null,
                compensates: false,
                payload,
                started,
              };
              const isNew = yield* pico.engine.begin(
                registration.workflow,
                execution,
                store.insert(execution, null),
              );
              return { _tag: isNew ? "Started" : "Duplicate" } as const;
            }),
        },
        get: { run: ({ execution }) => store.get(execution) },
        list: { run: ({ automation: name }) => store.list(name) },
        interrupt: {
          run: ({ execution }) =>
            Effect.gen(function* () {
              const pico = yield* Effect.interruptible(Deferred.await(running));
              const asked = yield* store.interrupt(execution);
              yield* pico?.engine.interrupt(asked) ?? Effect.void;
              if (asked.length > 0) return { _tag: "Interrupting" } as const;
              const found = yield* store.find(execution);
              return found === undefined || found.status === "running"
                ? ({ _tag: "NotFound" } as const)
                : ({ _tag: "AlreadyEnded", status: found.status } as const);
            }).pipe(Effect.uninterruptible),
        },
      };
    }),
});

export default automation;
