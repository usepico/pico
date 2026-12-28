import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { Setting, SettingsApi } from "@usepico/settings/api";
import { AutomationApi, defaultRetentionDays, logLimit } from "./api.ts";
import { type CronsLoop, openCrons } from "./crons.ts";
import { labelOf } from "./label/label.ts";
import { type Engine, openEngine } from "./engine.ts";
import type { Registration } from "./registration.ts";
import { accepted } from "./accepted.ts";
import { timeOf } from "./retention/id-time.ts";
import { runRetention } from "./retention/retention.ts";
import { openStore } from "./store.ts";

interface Running {
  readonly registrations: ReadonlyMap<string, Registration>;
  readonly engine: Engine;
  readonly crons: CronsLoop;
}

const groupsSetting = {
  key: "pico/automation/groups",
  title: "Slot groups",
  description:
    'How many slots each group has, such as { "ci-tests": 2 }. A group that is left out has one. Raising a number lets waiting executions in at once, and lowering it takes no slot away from an execution that holds one.',
  schema: Schema.Record(Schema.String, Schema.Int.check(Schema.isGreaterThan(0))),
  default: {},
} as const;

const retentionDaysSetting = {
  key: "pico/automation/retentionDays",
  title: "Days to keep executions",
  description:
    "After how many days an execution that ended is deleted. Old executions are cleaned once a day, so a new value deletes nothing at once and counts at the next clean.",
  schema: Schema.Int.check(Schema.isGreaterThan(0)),
  default: defaultRetentionDays,
} as const;

const groupsOf = (groups: Readonly<Record<string, number>>): ReadonlyMap<string, number> =>
  new Map(Object.entries(groups));

const sizesText = (groups: ReadonlyMap<string, number>) => JSON.stringify([...groups]);

const jsonSchema = (payload: Schema.Constraint) => {
  const { schema, definitions } = Schema.toJsonSchemaDocument(payload);
  const whole = Object.keys(definitions).length === 0 ? schema : { ...schema, $defs: definitions };
  // Effect types a JSON Schema as a record of unknown.
  return whole as Readonly<Record<string, Schema.Json>>;
};

export const automation = Plugin.define(AutomationApi, {
  requires: [SettingsApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Setting.define(groupsSetting);
      yield* Setting.define(retentionDaysSetting);
      const scope = yield* Scope.Scope;
      const { sql, store } = yield* openStore(yield* Paths.data);
      // None while no automation is registered: the engine then stays closed and polls nothing.
      const running = yield* Deferred.make<Running | undefined>();
      const open = Effect.gen(function* () {
        const all = yield* Hooks.run(AutomationApi.hooks.define, [], { plugins: "all" });
        const registrations = yield* accepted(all);
        if (registrations.size === 0) return undefined;
        // The kept values are read where the workflows run, which may be another plugin's body that
        // has no right to call pico/settings.
        const groups = yield* Ref.make(groupsOf(yield* Setting.get(groupsSetting)));
        const days = yield* Ref.make(yield* Setting.get(retentionDaysSetting));
        const engine = yield* openEngine(sql, store, registrations, Ref.get(groups));
        // The first item may be newer than the value read above, when a save landed between the two, so
        // every item that differs from the value held wakes the line.
        yield* Stream.runForEach(yield* Setting.changes(groupsSetting), (changed) =>
          Ref.getAndSet(groups, groupsOf(changed)).pipe(
            Effect.flatMap((held) =>
              sizesText(held) === sizesText(groupsOf(changed)) ? Effect.void : engine.slotsChanged,
            ),
          ),
        ).pipe(Effect.forkIn(scope));
        yield* Stream.runForEach(yield* Setting.changes(retentionDaysSetting), (changed) =>
          Ref.set(days, changed),
        ).pipe(Effect.forkIn(scope));
        const crons = yield* openCrons(store, engine, registrations);
        if (crons.timed) yield* Effect.forkIn(crons.run, scope, { startImmediately: true });
        yield* Effect.forkIn(runRetention(store, engine, Ref.get(days)), scope);
        return { registrations, engine, crons };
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
            Effect.gen(function* () {
              const pico = yield* Deferred.await(running);
              if (pico === undefined) return [];
              const now = yield* Clock.currentTimeMillis;
              const chosen = yield* store.chosen;
              return [...pico.registrations.values()].map(({ workflow, description }) => {
                const { crons, cronsOn } = pico.crons.schedule(
                  workflow._tag,
                  chosen.get(workflow._tag),
                  now,
                );
                return {
                  name: workflow._tag,
                  description,
                  payload: jsonSchema(workflow.payloadSchema),
                  crons,
                  cronsOn,
                };
              });
            }),
        },
        "set-crons": {
          run: ({ automation: name, on }) =>
            Effect.gen(function* () {
              const pico = yield* Deferred.await(running);
              const saved = pico !== undefined && (yield* pico.crons.setCrons(name, on));
              return saved ? ({ _tag: "Saved" } as const) : ({ _tag: "NoAutomation" } as const);
            }),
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
                label: labelOf(registration, checked.success, id),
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
              return Stream.unwrap(
                Effect.as(
                  pico.crons.timed
                    ? Effect.forkScoped(pico.crons.wakeAtDue(store.due))
                    : Effect.void,
                  store.watchOverview([...pico.registrations.keys()], pico.crons.schedule),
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
