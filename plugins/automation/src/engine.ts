import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as ClusterError from "effect/cluster/ClusterError";
import * as ClusterWorkflowEngine from "effect/cluster/ClusterWorkflowEngine";
import * as SingleRunner from "effect/cluster/SingleRunner";
import * as Digest from "effect/crypto/Digest";
import * as SqlClient from "effect/sql/SqlClient";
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

const cluster = (sql: SqlClient.SqlClient) =>
  ClusterWorkflowEngine.layer.pipe(
    Layer.provide(
      SingleRunner.layer({
        runnerStorage: "memory",
        shardingConfig: {
          // A DurableClock wakes late by up to this; Effect's default is 10 s.
          entityMessagePollInterval: Duration.millis(500),
          // A stop waits this long for running steps; pico-launcher kills the daemon after 10 s.
          entityTerminationTimeout: Duration.seconds(1),
        },
      }),
    ),
    Layer.provide([Digest.layerWebCrypto, Layer.succeed(SqlClient.SqlClient, sql)]),
    Layer.orDie,
  );

// Its compensations run once the body has ended.
const isCompensating = ({ scope }: Instance) => scope.state._tag === "Closed";

const isSuspended = (result: Workflow.Result<unknown, unknown>) => result._tag === "Suspended";

const isStorageFailure = (cause: Cause.Cause<unknown>) =>
  Cause.squash(cause) instanceof ClusterError.PersistenceError;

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
    const effect = Context.get(yield* Layer.build(cluster(sql)), WorkflowEngine.WorkflowEngine);

    // The scope ends these before it closes the engine, which would end their waits as interrupted.
    const fork = (task: Effect.Effect<void, unknown>) =>
      Effect.orDie(task).pipe(
        Effect.tapDefect((defect) =>
          Effect.logError("pico/automation lost track of an execution until pico restarts", defect),
        ),
        Effect.setContext(outside),
        Effect.forkIn(scope),
        Effect.asVoid,
      );

    // Records the end of an execution, also of one saved before a crash stopped it from starting.
    const follow = (workflow: AnyWorkflow, id: string, json: Schema.Json) =>
      fork(
        Effect.gen(function* () {
          const exit = yield* Effect.gen(function* () {
            const payload = yield* Effect.orDie(
              Schema.decodeEffect(Schema.toCodecJson(workflow.payloadSchema))(json),
            );
            const execution = { executionId: id, payload };
            yield* effect.execute(workflow, { ...execution, discard: true });
            if (yield* store.isInterrupting(id)) yield* effect.interrupt(workflow, id);
            return yield* effect.execute(workflow, execution);
          }).pipe(
            // The wait broke off, not the execution.
            Effect.sandbox,
            Effect.retry({ while: isStorageFailure, schedule: Schedule.spaced("1 second") }),
            Effect.catch(Effect.failCause),
            Effect.exit,
          );
          const end = yield* endOf(workflow.successSchema, workflow.errorSchema, exit);
          yield* store.end(id, end, yield* Clock.currentTimeMillis);
        }),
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
        const compensating = isCompensating(parent);
        const json = yield* encode(workflow.payloadSchema, payload);
        const execution = {
          id,
          automation: workflow._tag,
          parent: detached ? null : parent.executionId,
          payload: json,
          started: yield* Clock.currentTimeMillis,
        };
        const added = yield* begin(
          workflow,
          execution,
          store.insert(execution, compensating ? null : parent.executionId),
        );
        if (!added && (yield* store.find(id)) === undefined) return yield* Workflow.suspend(parent);
        yield* effect.execute(workflow, { executionId: id, payload, discard: true, detached });
        if (discard) return id;
        // A run that compensates is not replayed, so it waits in place.
        if (compensating) return yield* effect.execute(workflow, { executionId: id, payload });
        // Effect cannot interrupt a parent that waits for a child, so the parent suspends and the
        // child's end starts it again.
        const result = yield* Workflow.wrapActivityResult(
          Effect.map(
            effect.poll(workflow, id),
            Option.getOrElse(() => new Workflow.Suspended({})),
          ),
          isSuspended,
        );
        if (result._tag === "Suspended") return yield* Workflow.suspend(parent);
        if (Exit.isSuccess(result.exit) || !Cause.hasInterruptsOnly(result.exit.cause))
          return yield* result.exit;
        return (yield* store.isInterrupting(parent.executionId))
          ? yield* Workflow.suspend(parent)
          : yield* Effect.die(new Error(`${workflow._tag} execution ${id} was interrupted`));
      });

    const step = (activity: AnyActivity, attempt: number) =>
      Effect.gen(function* () {
        const instance = yield* WorkflowEngine.WorkflowInstance;
        const key = { execution: instance.executionId, name: activity.name, attempt };
        const compensating = isCompensating(instance);
        // An interrupted run is replayed only to find the compensations of the steps it finished.
        const stopping = !compensating && (yield* store.isInterrupting(instance.executionId));
        if (!stopping) yield* store.startStep(key, yield* Clock.currentTimeMillis);
        const result = yield* Effect.provideService(
          effect.activityExecute(stopping ? unstarted(activity) : activity, attempt),
          WorkflowEngine.WorkflowInstance,
          // Effect refuses new steps to an interrupted run unless it says so, and a failed run whose
          // compensations it refuses is replayed forever.
          { ...instance, interrupted: instance.interrupted || compensating },
        );
        if (result._tag === "Complete") {
          const end = yield* endOf(activity.successSchema, activity.errorSchema, result.exit);
          yield* store.endStep(key, end, yield* Clock.currentTimeMillis);
        }
        return result;
      });

    const recording = WorkflowEngine.WorkflowEngine.of({
      ...effect,
      execute: child as EffectEngine["execute"],
      activityExecute: step as unknown as EffectEngine["activityExecute"],
    });

    const executions = yield* store.running;
    const away = new Set(executions.map(({ automation }) => automation)).difference(
      new Set(registrations.keys()),
    );
    // Closed in parallel, so that a stop waits for the steps of all workflows at once.
    const workflows = yield* Scope.fork(scope, "parallel");
    // Effect fails an execution for good when nothing registers its workflow for a minute.
    for (const automation of away)
      yield* effect
        .register(placeholder(automation), () => Effect.never)
        .pipe(Scope.provide(workflows));
    for (const { workflow, run } of registrations.values())
      yield* effect
        .register(workflow, run)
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
                : effect.interruptUnsafe(registration.workflow, id);
            },
            { discard: true },
          ),
        ),
    };
  });

export type Engine = Effect.Success<ReturnType<typeof openEngine>>;
