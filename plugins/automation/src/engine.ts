import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as ClusterError from "effect/cluster/ClusterError";
import * as ClusterWorkflowEngine from "effect/cluster/ClusterWorkflowEngine";
import * as MessageStorage from "effect/cluster/MessageStorage";
import * as RunnerHealth from "effect/cluster/RunnerHealth";
import * as Runners from "effect/cluster/Runners";
import * as RunnerStorage from "effect/cluster/RunnerStorage";
import * as Sharding from "effect/cluster/Sharding";
import * as ShardingConfig from "effect/cluster/ShardingConfig";
import * as SqlMessageStorage from "effect/cluster/SqlMessageStorage";
import * as Digest from "effect/crypto/Digest";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlError from "effect/sql/SqlError";
import * as Activity from "effect/workflow/Activity";
import * as DurableClock from "effect/workflow/DurableClock";
import * as Workflow from "effect/workflow/Workflow";
import * as WorkflowEngine from "effect/workflow/WorkflowEngine";
import { encode, endOf } from "./end.ts";
import type { AnyWorkflow, PlainSchema, Registration } from "./registration.ts";
import type { Open, Saved, Store } from "./store.ts";

type EffectEngine = WorkflowEngine.WorkflowEngine["Service"];
type Instance = WorkflowEngine.WorkflowInstance["Service"];
type AnyActivity = Activity.Activity<PlainSchema, PlainSchema>;

interface ChildOptions {
  readonly executionId: string;
  readonly payload: object;
  readonly discard?: boolean;
  readonly detached?: boolean;
}

type Retried = <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;

// Effect's SingleRunner, except that saving a reply is retried: Effect gives up after a second, and the
// execution then stands still until pico restarts.
const cluster = (sql: SqlClient.SqlClient, retried: Retried) =>
  ClusterWorkflowEngine.layer.pipe(
    Layer.provideMerge(
      Layer.updateService(Sharding.layer, MessageStorage.MessageStorage, (storage) => ({
        ...storage,
        saveReply: (reply) => retried(Effect.orDie(storage.saveReply(reply))),
      })),
    ),
    Layer.provideMerge(Runners.layerNoop),
    Layer.provideMerge(SqlMessageStorage.layer),
    Layer.provide([
      RunnerStorage.layerMemory,
      RunnerHealth.layerNoop,
      ShardingConfig.layer({
        // A DurableClock wakes late by up to this; Effect's default is 10 s.
        entityMessagePollInterval: Duration.millis(500),
        // A stop waits this long for running steps; pico-launcher kills the daemon after 10 s.
        entityTerminationTimeout: Duration.seconds(1),
      }),
    ]),
    Layer.provide([Digest.layerWebCrypto, Layer.succeed(SqlClient.SqlClient, sql)]),
    Layer.orDie,
  );

// Tells the body of an Activity that it compensates: the Activity has an instance of its own.
const Compensating = Context.Reference("pico/automation/Compensating", {
  defaultValue: () => false,
});

// The compensations of a run start once its body has ended.
const isCompensating = ({ scope }: Instance) =>
  Effect.map(Compensating, (inActivity) => inActivity || scope.state._tag === "Closed");

const isSuspended = (result: Workflow.Result<unknown, unknown>) => result._tag === "Suspended";

const isStorageFailure = (cause: Cause.Cause<unknown>) =>
  cause.reasons.some(
    (reason) =>
      Cause.isDieReason(reason) &&
      (reason.defect instanceof ClusterError.PersistenceError ||
        reason.defect instanceof SqlError.SqlError),
  );

const unstarted = ({ name, successSchema, errorSchema }: AnyActivity): AnyActivity =>
  Activity.make({
    name,
    success: successSchema,
    error: errorSchema,
    execute: Effect.flatMap(WorkflowEngine.WorkflowInstance, Workflow.suspend),
  });

const placeholder = (automation: string) =>
  Workflow.make(automation, { payload: {}, idempotencyKey: () => "" });

export const openEngine = (
  sql: SqlClient.SqlClient,
  store: Store,
  registrations: ReadonlyMap<string, Registration>,
) =>
  Effect.gen(function* () {
    const scope = yield* Effect.scope;
    const outside = yield* Effect.context<never>();

    // What fails in a run becomes the result of its execution for good, so a failure of our storage
    // has to wait here until it is over. A stop of pico cuts the wait, also in a compensation, which
    // is uninterruptible.
    const retried: Retried = (effect) => {
      const again: typeof effect = Effect.suspend(() =>
        scope.state._tag === "Closed"
          ? Effect.interruptible(Effect.never)
          : Effect.sleep("1 second"),
      ).pipe(Effect.andThen(Effect.catchCauseIf(effect, isStorageFailure, () => again)));
      return Effect.catchCauseIf(effect, isStorageFailure, (cause) =>
        Effect.andThen(
          Effect.logWarning("pico/automation cannot use its database, retrying", cause),
          again,
        ),
      );
    };

    const services = yield* Layer.build(cluster(sql, retried));
    const effect = Context.get(services, WorkflowEngine.WorkflowEngine);
    // Closed in parallel, so that a stop waits for the steps of all workflows at once.
    const workflows = yield* Scope.fork(scope, "parallel");

    // An engine keeps the first schemas it gets for a name, so the placeholders have one of their own.
    const absent = yield* Effect.provideContext(ClusterWorkflowEngine.make, services);
    const known = new Set(registrations.keys());

    // Effect fails an execution for good when nothing registers its workflow for a minute.
    const holdPlace = (automation: string) =>
      Effect.suspend(() => {
        if (known.has(automation)) return Effect.void;
        known.add(automation);
        return absent
          .register(placeholder(automation), () => Effect.never)
          .pipe(Scope.provide(workflows), Effect.setContext(outside));
      });

    const fork = (task: Effect.Effect<void, unknown>) =>
      Effect.orDie(task).pipe(
        Effect.tapDefect((defect) =>
          Effect.logError("pico/automation lost track of an execution until pico restarts", defect),
        ),
        Effect.setContext(outside),
        Effect.forkIn(scope),
        Effect.asVoid,
      );

    const resultOf = (workflow: AnyWorkflow, id: string) =>
      retried(
        Effect.map(
          effect.poll(workflow, id),
          Option.getOrElse(() => new Workflow.Suspended({})),
        ),
      );

    // The end as Effect saved it: the wait also breaks off when storage fails or pico stops.
    const endSaved = (workflow: AnyWorkflow, execution: ChildOptions) =>
      Effect.gen(function* () {
        while (true) {
          yield* Effect.exit(effect.execute(workflow, execution));
          const result = yield* resultOf(workflow, execution.executionId);
          if (result._tag === "Complete") return yield* result.exit;
          yield* Effect.sleep("1 second");
        }
      }).pipe(Effect.setContext(outside));

    // Records the end of an execution, also of one saved before a crash stopped it from starting.
    const follow = (workflow: AnyWorkflow, id: string, json: Schema.Json) =>
      fork(
        Effect.gen(function* () {
          const exit = yield* Effect.gen(function* () {
            const payload = yield* Effect.orDie(
              Schema.decodeEffect(Schema.toCodecJson(workflow.payloadSchema))(json),
            );
            const execution = { executionId: id, payload };
            yield* retried(
              Effect.gen(function* () {
                yield* effect.execute(workflow, { ...execution, discard: true });
                if (yield* store.isInterrupting(id)) yield* effect.interrupt(workflow, id);
              }),
            );
            return yield* endSaved(workflow, execution);
          }).pipe(Effect.exit);
          const end = yield* endOf(workflow.successSchema, workflow.errorSchema, exit);
          const at = yield* Clock.currentTimeMillis;
          yield* retried(store.end(id, end, at));
        }).pipe(Effect.annotateLogs("execution", id)),
      );

    // An execution that is saved and not followed would stay running until pico restarts.
    const begin = (workflow: AnyWorkflow, { id, payload }: Saved, save: Effect.Effect<boolean>) =>
      Effect.uninterruptible(
        Effect.tap(save, (isNew) => (isNew ? follow(workflow, id, payload) : Effect.void)),
      );

    const child = (workflow: AnyWorkflow, options: ChildOptions) =>
      Effect.gen(function* () {
        const { executionId: id, payload, discard = false, detached = false } = options;
        const parent = yield* WorkflowEngine.WorkflowInstance;
        // Effect's own two refusals, in its words.
        if (detached && !discard)
          return yield* Effect.die(`${workflow._tag}.execute: detached requires discard`);
        if (!discard && id === parent.executionId)
          return yield* Effect.die(
            `${workflow._tag}.execute: execution "${id}" cannot await itself`,
          );
        const compensating = yield* isCompensating(parent);
        const execution = {
          id,
          automation: workflow._tag,
          parent: detached ? null : parent.executionId,
          compensates: compensating,
          payload: yield* encode(workflow.payloadSchema, payload),
          started: yield* Clock.currentTimeMillis,
        };
        yield* holdPlace(workflow._tag);
        const save = store.insert(execution, compensating ? null : parent.executionId);
        const isSaved = yield* retried(
          Effect.gen(function* () {
            return (
              (yield* begin(workflow, execution, save)) || (yield* store.find(id)) !== undefined
            );
          }),
        );
        if (!isSaved) return yield* Workflow.suspend(parent);
        // Effect would interrupt the child of any interrupted parent; our record says which ones stop.
        yield* effect.execute(workflow, { executionId: id, payload, discard: true, detached }).pipe(
          Effect.provideService(WorkflowEngine.WorkflowInstance, {
            ...parent,
            interrupted: false,
          }),
        );
        if (discard) return id;
        // A run that compensates is not replayed, so it waits in place, in an Activity since a stop
        // of pico cuts nothing else in a compensation.
        if (compensating)
          yield* Effect.provideService(
            effect.activityExecute(
              Activity.make({
                name: `wait for ${id}`,
                execute: Effect.exit(endSaved(workflow, { executionId: id, payload })),
              }),
              1,
            ),
            WorkflowEngine.WorkflowInstance,
            { ...parent, interrupted: true },
          );
        // Effect cannot interrupt a parent that waits for a child, so the parent suspends and the
        // child's end starts it again.
        const result = yield* Workflow.wrapActivityResult(
          Effect.gen(function* () {
            const found = yield* resultOf(workflow, id);
            if (
              isSuspended(found) ||
              Exit.isSuccess(found.exit) ||
              !Cause.hasInterruptsOnly(found.exit.cause)
            )
              return found;
            return !compensating && (yield* retried(store.isInterrupting(parent.executionId)))
              ? new Workflow.Suspended({})
              : new Workflow.Complete({
                  exit: Exit.die(new Error(`${workflow._tag} execution ${id} was interrupted`)),
                });
          }),
          isSuspended,
        );
        return result._tag === "Suspended" ? yield* Workflow.suspend(parent) : yield* result.exit;
      });

    const step = (activity: AnyActivity, attempt: number) =>
      Effect.gen(function* () {
        const instance = yield* WorkflowEngine.WorkflowInstance;
        const key = { execution: instance.executionId, name: activity.name, attempt };
        const compensating = yield* isCompensating(instance);
        // An interrupted run is replayed only to find the compensations of the steps it finished.
        const stopping = !compensating && (yield* store.isInterrupting(instance.executionId));
        if (!stopping) yield* store.startStep(key, yield* Clock.currentTimeMillis);
        const result = yield* effect
          .activityExecute(stopping ? unstarted(activity) : activity, attempt)
          .pipe(
            // Effect refuses new steps to an interrupted run unless it says so, and a failed run whose
            // compensations it refuses is replayed forever.
            Effect.provideService(WorkflowEngine.WorkflowInstance, {
              ...instance,
              interrupted: instance.interrupted || compensating,
            }),
            Effect.provideService(Compensating, compensating),
          );
        if (result._tag === "Complete") {
          const end = yield* endOf(activity.successSchema, activity.errorSchema, result.exit);
          yield* store.endStep(key, end, yield* Clock.currentTimeMillis);
        }
        return result;
      }).pipe(retried);

    const recording = WorkflowEngine.WorkflowEngine.of({
      ...effect,
      execute: child as EffectEngine["execute"],
      activityExecute: step as unknown as EffectEngine["activityExecute"],
    });

    const executions = yield* retried(store.running);
    for (const { automation } of executions) yield* holdPlace(automation);
    for (const { workflow, run } of registrations.values())
      yield* effect
        .register(workflow, (payload, id) => Effect.annotateLogs(run(payload, id), "execution", id))
        .pipe(
          Effect.provideService(WorkflowEngine.WorkflowEngine, recording),
          Effect.provideService(DurableClock.InMemoryThreshold, Duration.zero),
          Scope.provide(workflows),
        );
    for (const { id, automation, payload } of executions) {
      const registration = registrations.get(automation);
      if (registration !== undefined) yield* follow(registration.workflow, id, payload);
    }

    return {
      begin,
      interrupt: (executions: ReadonlyArray<Open>) =>
        fork(
          Effect.forEach(
            executions,
            ({ id, automation }) => {
              const registration = registrations.get(automation);
              return registration === undefined
                ? Effect.void
                : Effect.annotateLogs(
                    retried(effect.interruptUnsafe(registration.workflow, id)),
                    "execution",
                    id,
                  );
            },
            { discard: true },
          ),
        ),
    };
  });

export type Engine = Effect.Success<ReturnType<typeof openEngine>>;
