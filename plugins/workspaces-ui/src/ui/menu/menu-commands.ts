import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import { LoopApi } from "@usepico/loop/api";
import { PinsApi } from "@usepico/pins/api";
import { SessionsApi } from "@usepico/sessions/api";
import { SessionId } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import { WorkspaceId, WorkspacesApi } from "@usepico/workspaces/api";
import { isMissing } from "../failed.ts";
import { answered, asked, Changes, settle } from "../pins/changes.ts";

const reasonOf = (failed: DaemonFailed) =>
  failed._tag === "Offline" ? "pico is not reachable" : failed.message;

// mayHaveRun is on the failure of a call that pico may have done before the connection dropped.
export const Failure = Schema.Struct({ why: Schema.String, mayHaveRun: Schema.Boolean });
export type Failure = typeof Failure.Type;

const failureOf = (failed: DaemonFailed): Failure => ({
  why: reasonOf(failed),
  mayHaveRun: failed.mayHaveRun === true,
});

const refused = (why: string): Failure => ({ why, mayHaveRun: false });

export class IsRunning extends Command.Service<IsRunning>()("pico/workspaces-ui/IsRunning", {
  args: { session: SessionId },
  success: Schema.Boolean,
  error: Schema.String,
}) {}

export class SetArchived extends Command.Service<SetArchived>()("pico/workspaces-ui/SetArchived", {
  args: { session: SessionId, archived: Schema.Boolean },
  success: Schema.Void,
  error: Failure,
}) {}

export class SetPinned extends Command.Service<SetPinned>()("pico/workspaces-ui/SetPinned", {
  args: { session: SessionId, pinned: Schema.Boolean },
  success: Schema.Void,
  error: Failure,
}) {}

export class SetWorkspaceArchived extends Command.Service<SetWorkspaceArchived>()(
  "pico/workspaces-ui/SetWorkspaceArchived",
  {
    args: { workspace: WorkspaceId, archived: Schema.Boolean },
    success: Schema.Void,
    error: Failure,
  },
) {}

export class SaveWorkspace extends Command.Service<SaveWorkspace>()(
  "pico/workspaces-ui/SaveWorkspace",
  {
    args: {
      workspace: WorkspaceId,
      patch: Schema.Struct({
        name: Schema.optionalKey(Schema.String),
        projects: Schema.optionalKey(Schema.Array(Schema.String)),
      }),
    },
    success: Schema.Void,
    error: Failure,
  },
) {}

export class CopyId extends Command.Service<CopyId>()("pico/workspaces-ui/CopyId", {
  args: { session: SessionId },
  success: Schema.Void,
  error: Schema.String,
}) {}

// The browser's own, which the types this package is checked with leave out.
declare const navigator: {
  readonly clipboard: { readonly writeText: (text: string) => Promise<void> };
};

type Pairs = typeof SessionsApi.actions.children.output.Type;

const sessionsBelow = (pairs: Pairs, session: SessionId) => {
  const found = new Set([session]);
  for (let grew = true; grew;) {
    grew = false;
    for (const { parent, child } of pairs)
      if (found.has(parent) && !found.has(child)) {
        found.add(child);
        grew = true;
      }
  }
  return found;
};

const isRunningBelow = (
  states: typeof LoopApi.actions.states.output.Type,
  pairs: Pairs,
  session: SessionId,
) => {
  const below = sessionsBelow(pairs, session);
  return states.some((row) => row.running && below.has(row.session));
};

export const saveWorkspace = SaveWorkspace.toLayer(
  Daemon.useSync(
    (daemon) =>
      ({ workspace, patch }) =>
        daemon.call(WorkspacesApi.actions.patch, { id: workspace, ...patch }).pipe(
          Effect.mapError((failed) => ({
            ...failureOf(failed),
            why:
              failed._tag === "Offline"
                ? "pico is not reachable. Try again once it is running."
                : failed.message,
          })),
          Effect.flatMap((answer) =>
            answer._tag === "WorkspaceNotFound"
              ? Effect.fail(refused("the workspace no longer exists."))
              : Effect.void,
          ),
        ),
  ),
);

export const menuCommands = Layer.mergeAll(
  // A subscription to a stopped pico waits for the connection instead of failing, so a first list is not
  // waited for longer than this. The children come first and the states last, so that the check is as late as
  // it can be.
  IsRunning.toLayer(
    Daemon.useSync((daemon) => ({ session }) => {
      const first = <A>(stream: Stream.Stream<A, DaemonFailed>, none: A) =>
        Stream.runHead(stream).pipe(
          Effect.map(Option.getOrElse(() => none)),
          Effect.timeoutOrElse({
            duration: "3 seconds",
            orElse: () =>
              Effect.fail<DaemonFailed>({ _tag: "Failed", message: "pico did not answer" }),
          }),
        );
      return Effect.gen(function* () {
        const pairs = yield* first(
          daemon
            .subscribe(SessionsApi.actions.children, {})
            .pipe(
              Stream.catch((failed) =>
                isMissing(failed) ? Stream.succeed<Pairs>([]) : Stream.fail(failed),
              ),
            ),
          [],
        );
        const states = yield* first(daemon.subscribe(LoopApi.actions.states, {}), []);
        return isRunningBelow(states, pairs, session);
      }).pipe(Effect.mapError(reasonOf));
    }),
  ),
  SetArchived.toLayer(
    Daemon.useSync(
      (daemon) =>
        ({ session, archived }) =>
          daemon.call(LoopApi.actions.archive, { session, archived }).pipe(
            Effect.mapError(failureOf),
            Effect.flatMap((answer) =>
              answer._tag === "NoSession"
                ? Effect.fail(refused("the session no longer exists"))
                : Effect.void,
            ),
          ),
    ),
  ),
  SetPinned.toLayer(
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      const changes = yield* Changes;
      return ({ session, pinned }) =>
        Effect.gen(function* () {
          const change = yield* asked(changes, session, pinned);
          return yield* daemon.call(PinsApi.actions.pin, { session, pinned }).pipe(
            Effect.mapError(failureOf),
            Effect.flatMap((answer) =>
              answer._tag === "NoSession"
                ? Effect.fail(refused("the session no longer exists"))
                : Effect.flatMap(Clock.currentTimeMillis, (now) =>
                    answered(changes, change.id, now),
                  ),
            ),
            Effect.tapError(() => settle(changes, new Set([change.id]))),
          );
        });
    }),
  ),
  SetWorkspaceArchived.toLayer(
    Daemon.useSync(
      (daemon) =>
        ({ workspace, archived }) =>
          daemon.call(WorkspacesApi.actions.patch, { id: workspace, archived }).pipe(
            Effect.mapError(failureOf),
            Effect.flatMap((answer) =>
              answer._tag === "WorkspaceNotFound"
                ? Effect.fail(refused("the workspace no longer exists"))
                : Effect.void,
            ),
          ),
    ),
  ),
  CopyId.toLayer(({ session }) =>
    Effect.tryPromise({
      try: () => navigator.clipboard.writeText(session),
      catch: (error) => (error instanceof Error ? error.message : String(error)),
    }),
  ),
);
