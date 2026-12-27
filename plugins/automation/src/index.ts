import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { AutomationApi, defaultRetentionDays, logLimit } from "./api.ts";
import { nextDue, runCrons, wakeAtDue } from "./crons.ts";
import { labelOf } from "./label.ts";
import { type Engine, openEngine } from "./engine.ts";
import type { Registration } from "./registration.ts";
import { accepted } from "./accepted.ts";
import { timeOf } from "./retention/id-time.ts";
import { runRetention } from "./retention/retention.ts";
import { openStore } from "./store.ts";

interface Running {
  readonly registrations: ReadonlyMap<string, Registration>;
  readonly engine: Engine;
}

const Settings = Schema.Struct({
  groups: Schema.optionalKey(
    Schema.Record(Schema.String, Schema.Int.check(Schema.isGreaterThan(0))),
  ),
  retentionDays: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThan(0))),
});

const jsonSchema = (payload: Schema.Constraint) => {
  const { schema, definitions } = Schema.toJsonSchemaDocument(payload);
  const whole = Object.keys(definitions).length === 0 ? schema : { ...schema, $defs: definitions };
  // Effect types a JSON Schema as a record of unknown.
  return whole as Readonly<Record<string, Schema.Json>>;
};

export const automation = Plugin.define(AutomationApi, {
  settings: Settings,
  setup: ({ groups = {}, retentionDays = defaultRetentionDays }) =>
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
        yield* Effect.forkIn(runRetention(store, engine, retentionDays), scope);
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
        automations: {
          run: () =>
            Effect.map(Deferred.await(running), (pico) =>
              [...(pico?.registrations.values() ?? [])].map(({ workflow, description, crons }) => ({
                name: workflow._tag,
                description,
                payload: jsonSchema(workflow.payloadSchema),
                crons: crons.map(({ expression }) => expression),
              })),
            ),
        },
        start: {
          run: ({ id, automation: name, payload }) =>
            Effect.gen(function* () {
              const pico = yield* Deferred.await(running);
              if ((yield* store.find(id)) !== undefined) return { _tag: "Duplicate" } as const;
              if (yield* store.isExpired(timeOf(id))) return { _tag: "Expired" } as const;
              const registration = pico?.registrations.get(name);
              if (pico === undefined || registration === undefined)
                return { _tag: "NoAutomation" } as const;
              const checked = yield* Effect.result(
                Schema.decodeEffect(Schema.toCodecJson(registration.workflow.payloadSchema))(
                  payload,
                ),
              );
              if (Result.isFailure(checked))
                return { _tag: "InvalidPayload", message: checked.failure.message } as const;
              const started = yield* Clock.currentTimeMillis;
              const execution = {
                id,
                automation: name,
                parent: null,
                label: yield* labelOf(registration, checked.success, id),
                compensates: false,
                payload,
                started,
              };
              const isNew = yield* pico.engine.begin(
                registration.workflow,
                execution,
                store.insert(execution),
              );
              return { _tag: isNew ? "Started" : "Duplicate" } as const;
            }),
        },
        get: { run: ({ execution }) => store.get(execution) },
        list: { run: ({ automation: name }) => store.list(name) },
        overview: {
          run: () =>
            Effect.gen(function* () {
              const pico = yield* Deferred.await(running);
              if (pico === undefined) return Stream.concat(Stream.succeed([]), Stream.never);
              const timed = [...pico.registrations.values()].filter(
                ({ crons }) => crons.length > 0,
              );
              return Stream.unwrap(
                Effect.as(
                  // Only while a reader is there, so that nothing runs for nobody.
                  Effect.forkScoped(wakeAtDue(timed, store.due)),
                  store.watchOverview([...pico.registrations.keys()], (name, now) =>
                    nextDue(pico.registrations.get(name)?.crons ?? [], now),
                  ),
                ),
              );
            }),
        },
        watch: { run: ({ automation: name }) => Effect.succeed(store.watchList(name)) },
        follow: { run: ({ execution }) => Effect.succeed(store.follow(execution)) },
        tail: { run: ({ execution, after = 0 }) => Effect.succeed(store.tail(execution, after)) },
        wait: {
          timeout: ({ timeout }) => Duration.seconds(timeout + 5),
          run: ({ execution, timeout }) =>
            store.outcomes(execution).pipe(
              Stream.map((found) => {
                if (found === undefined) return { _tag: "NotFound" } as const;
                const { status, result, error } = found;
                return status === "running"
                  ? undefined
                  : ({ _tag: "Ended", status, result, error } as const);
              }),
              Stream.filter((answer) => answer !== undefined),
              Stream.runHead,
              Effect.timeoutOption(Duration.seconds(timeout)),
              Effect.map((answered) =>
                Option.getOrElse(Option.flatten(answered), () => ({ _tag: "TimedOut" }) as const),
              ),
            ),
        },
        log: {
          run: ({ execution, after = 0, limit = logLimit.default }) =>
            Effect.map(store.log(execution, after, limit + 1), (lines) => ({
              lines: lines.slice(0, limit),
              more: lines.length > limit,
            })),
        },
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
