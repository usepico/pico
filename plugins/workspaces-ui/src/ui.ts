import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { SessionsApi } from "@usepico/sessions/api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed, UiPlugin } from "@usepico/ui/client";
import { type Workspace, WorkspacesApi } from "@usepico/workspaces/api";
import { SessionTree, WorkspacesUi } from "./api.ts";
import type { SessionLists } from "./tree.ts";
import { Lists, Tree } from "./ui/tree.ts";

const failedText = (failed: DaemonFailed) =>
  failed._tag === "Failed" ? failed.message : failed.reason;

type InWorkspace = SessionLists["workspaces"][number];
type Pair = SessionLists["children"][number];

const lists = Lists.toLayer(
  Daemon.useSync((daemon) => () => {
    const inWorkspace = (workspace: Workspace): Stream.Stream<InWorkspace, DaemonFailed> =>
      daemon
        .subscribe(WorkspacesApi.actions.sessions, { workspace: workspace.id })
        .pipe(Stream.map((sessions) => ({ workspace, sessions })));
    const workspaces = daemon
      .subscribe(WorkspacesApi.actions.watch, {})
      .pipe(
        Stream.switchMap((open) =>
          open.length === 0
            ? Stream.succeed<ReadonlyArray<InWorkspace>>([])
            : Stream.zipLatestAll(...open.map(inWorkspace)),
        ),
      );
    // pico/sessions forgets a child only when the child is deleted, so it stays a child.
    const children = daemon.subscribe(SessionsApi.actions.children, {}).pipe(
      Stream.mapAccum(
        () => new Map<SessionId, Pair>(),
        (held, pairs) => {
          const next = new Map(held);
          for (const pair of pairs) next.set(pair.child, pair);
          return [next, [[...next.values()]]] as const;
        },
      ),
    );
    return Stream.zipLatestAll(
      workspaces,
      children,
      daemon.subscribe(TranscriptApi.actions.sessions, {}),
    ).pipe(
      Stream.map(([workspaces, children, sessions]) => ({ workspaces, children, sessions })),
      Stream.mapError(failedText),
    );
  }),
);

export default UiPlugin.define(WorkspacesUi, {
  features: SessionTree.toLayer(Tree).pipe(Layer.provide(lists)),
  sidebars: [SessionTree],
  tabs: [SessionTree],
});
