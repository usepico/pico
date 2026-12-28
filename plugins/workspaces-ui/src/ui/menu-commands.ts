import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import { LoopApi } from "@usepico/loop/api";
import { SessionsApi } from "@usepico/sessions/api";
import { SessionId } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import { WorkspaceId, WorkspacesApi } from "@usepico/workspaces/api";

export const reasonOf = (failed: DaemonFailed) =>
  failed._tag === "Offline" ? "pico is not reachable" : failed.message;

export class IsRunning extends Command.Service<IsRunning>()("pico/workspaces-ui/IsRunning", {
  args: { session: SessionId },
  success: Schema.Boolean,
  error: Schema.String,
}) {}

export class SetArchived extends Command.Service<SetArchived>()("pico/workspaces-ui/SetArchived", {
  args: { session: SessionId, archived: Schema.Boolean },
  success: Schema.Void,
  error: Schema.String,
}) {}

export class SetWorkspaceArchived extends Command.Service<SetWorkspaceArchived>()(
  "pico/workspaces-ui/SetWorkspaceArchived",
  {
    args: { workspace: WorkspaceId, archived: Schema.Boolean },
    success: Schema.Void,
    error: Schema.String,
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

export const isRunningBelow = (
  states: typeof LoopApi.actions.states.output.Type,
  pairs: Pairs,
  session: SessionId,
) => {
  const below = sessionsBelow(pairs, session);
  return states.some((row) => row.running && below.has(row.session));
};

export const menuCommands = Layer.mergeAll(
  // A subscription to a stopped pico waits for the connection instead of failing, so the first list is not
  // waited for longer than this.
  IsRunning.toLayer(
    Daemon.useSync((daemon) => ({ session }) => {
      const first = <A>(stream: Stream.Stream<A, DaemonFailed>, none: A) =>
        Stream.runHead(stream).pipe(
          Effect.map(Option.getOrElse(() => none)),
          Effect.timeout("3 seconds"),
        );
      return Effect.gen(function* () {
        const states = yield* first(daemon.subscribe(LoopApi.actions.states, {}), []);
        const pairs = yield* first(
          daemon
            .subscribe(SessionsApi.actions.children, {})
            .pipe(Stream.catch(() => Stream.succeed<Pairs>([]))),
          [] as Pairs,
        );
        return isRunningBelow(states, pairs, session);
      }).pipe(
        Effect.mapError((failed) =>
          "_tag" in failed && failed._tag === "TimeoutError"
            ? "pico did not answer"
            : reasonOf(failed as DaemonFailed),
        ),
      );
    }),
  ),
  SetArchived.toLayer(
    Daemon.useSync(
      (daemon) =>
        ({ session, archived }) =>
          daemon.call(LoopApi.actions.archive, { session, archived }).pipe(
            Effect.mapError(reasonOf),
            Effect.flatMap((answer) =>
              answer._tag === "NoSession"
                ? Effect.fail("the session no longer exists")
                : Effect.void,
            ),
          ),
    ),
  ),
  SetWorkspaceArchived.toLayer(
    Daemon.useSync(
      (daemon) =>
        ({ workspace, archived }) =>
          daemon.call(WorkspacesApi.actions.patch, { id: workspace, archived }).pipe(
            Effect.mapError(reasonOf),
            Effect.flatMap((answer) =>
              answer._tag === "WorkspaceNotFound"
                ? Effect.fail("the workspace no longer exists")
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
