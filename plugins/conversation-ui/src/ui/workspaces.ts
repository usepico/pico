import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import { type Row } from "../api.ts";
import { withBase } from "../rows.ts";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { Workspace, WorkspaceId, WorkspacesApi } from "@usepico/workspaces/api";

type List = ReadonlyArray<Workspace>;

interface Known {
  readonly listed: boolean;
  readonly list: List;
}

export class Workspaces extends Query.StreamService<Workspaces>()(
  "pico/conversation-ui/Workspaces",
  { success: Schema.Array(Workspace), error: Schema.String, persist: true },
) {}

export class CreateWorkspace extends Command.Service<CreateWorkspace>()(
  "pico/conversation-ui/CreateWorkspace",
  {
    args: { name: Schema.String, projects: Schema.Array(Schema.String) },
    success: WorkspaceId,
    error: Schema.String,
  },
) {}

const withMade = (list: List, workspace: Workspace): List =>
  list.some(({ id }) => id === workspace.id) ? list : [...list, workspace];

const notCreated = (failed: DaemonFailed) => {
  if (failed.mayHaveRun)
    return "pico did not answer, so the workspace may or may not have been created. Look for it in the list of workspaces before you create it again.";
  return failed._tag === "Offline"
    ? `pico is not reachable, so nothing was created: ${failed.reason}. Try again once it is running.`
    : `The workspace could not be created: ${failed.message}`;
};

// A workspace this window made is in the list from the answer that it was made until the next list of pico,
// which can be a moment later or come only with the next connection. A list that came before the answer can
// have it already, as pico has it now. Until pico's first list the kept one shows, so a workspace made by then
// waits for it.
export const workspaces = Layer.unwrap(
  Effect.gen(function* () {
    const daemon = yield* Daemon;
    const made = yield* PubSub.unbounded<Workspace>();
    const lists = daemon.subscribe(WorkspacesApi.actions.watch, {}).pipe(
      Stream.mapError((failed) => (failed._tag === "Failed" ? failed.message : failed.reason)),
      Stream.map((list) => ({ listed, list: early }: Known) => ({
        listed: true,
        list: listed ? list : early.reduce(withMade, list),
      })),
    );
    const additions = Stream.fromPubSub(made).pipe(
      Stream.map((workspace) => ({ listed, list }: Known) => ({
        listed,
        list: withMade(list, workspace),
      })),
    );
    return Layer.merge(
      Workspaces.toLayer(() =>
        Stream.merge(lists, additions).pipe(
          Stream.scan(
            (): Known => ({ listed: false, list: [] }),
            (known, change) => change(known),
          ),
          Stream.filter(({ listed }) => listed),
          Stream.map(({ list }) => list),
        ),
      ),
      CreateWorkspace.toLayer(({ name, projects }) =>
        daemon.call(WorkspacesApi.actions.create, { name, projects }).pipe(
          Effect.tap(({ id }) => PubSub.publish(made, { id, name, projects, archived: false })),
          Effect.mapBoth({ onSuccess: ({ id }) => id, onFailure: notCreated }),
        ),
      ),
    );
  }),
);

// The session's working directory: null until pico lists the session, which a draft's session first is, and
// again whenever the list no longer holds it.
const cwdOf = (daemon: Context.Service.Shape<typeof Daemon>, session: SessionId) =>
  daemon.subscribe(TranscriptApi.actions.sessions, {}).pipe(
    Stream.map((listed) => listed.find(({ id }) => id === session)?.cwd ?? null),
    Stream.catch(() => Stream.empty),
    Stream.changes,
    (cwds) => Stream.concat(Stream.make(null), cwds),
  );

export const withCwd = <E, R>(
  daemon: Context.Service.Shape<typeof Daemon>,
  session: SessionId,
  rows: Stream.Stream<ReadonlyArray<Row>, E, R>,
) => Stream.zipLatestWith(rows, cwdOf(daemon, session), withBase);
