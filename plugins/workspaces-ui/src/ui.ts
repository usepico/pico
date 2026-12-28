import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Stream from "effect/Stream";
import type * as Query from "effect/ui/Query";
import { LoopApi } from "@usepico/loop/api";
import { SessionsApi } from "@usepico/sessions/api";
import { TitlesApi } from "@usepico/titles/api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { UnreadApi } from "@usepico/unread/api";
import { Daemon, type DaemonFailed, UiPlugin } from "@usepico/ui/client";
import { type Workspace, WorkspacesApi } from "@usepico/workspaces/api";
import { SessionTree, WorkspacesUi } from "./api.ts";
import { conversationOf, discardLeft, hasWorkspace, newSession } from "./new-session.ts";
import { type SessionLists, statesAsMarks } from "./tree.ts";
import { archivedIds } from "./ui/archived.ts";
import { draftRows, Lists } from "./ui/draft-rows.ts";
import { editWorkspace } from "./ui/edit-workspace.ts";
import { menuCommands } from "./ui/menu-commands.ts";
import { commands, current, discarded } from "./ui/commands.ts";
import { type Marked, Marks } from "./ui/marks.ts";
import { Tree } from "./ui/tree.ts";

const failedText = (failed: DaemonFailed) =>
  failed._tag === "Failed" ? failed.message : failed.reason;

const isMissing = (failed: DaemonFailed) => failed._tag === "Failed" && failed.invalid === true;

const orWhenMissing =
  <B, E extends DaemonFailed>(fallback: () => Stream.Stream<B, DaemonFailed>) =>
  <A>(stream: Stream.Stream<A, E>): Stream.Stream<A | B, DaemonFailed> =>
    stream.pipe(
      Stream.catch((failed: DaemonFailed) =>
        isMissing(failed) ? fallback() : Stream.fail(failed),
      ),
    );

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
    // Without a plugin that gives titles, the sessions pico has are the list, each as "Session". The
    // sessions list anew at each connection, and each list asks for the titles again, so the tree
    // returns to them when the plugin is back without waiting for the query to be built again.
    const named = daemon.subscribe(TitlesApi.actions.list, {});
    const asSession = (sessions: ReadonlyArray<{ readonly id: SessionId }>) =>
      sessions.map(({ id }) => ({ session: id, title: "Session" }));
    const titles = named.pipe(
      orWhenMissing(() =>
        daemon
          .subscribe(TranscriptApi.actions.sessions, {})
          .pipe(
            Stream.switchMap((sessions) =>
              named.pipe(orWhenMissing(() => Stream.succeed(asSession(sessions)))),
            ),
          ),
      ),
    );
    return Stream.zipLatestAll(workspaces, children, titles).pipe(
      Stream.map(([workspaces, children, titles]) => ({ workspaces, children, titles })),
      Stream.mapError(failedText),
    );
  }),
);

// pico/unread gives the marks. Without it the tree marks only the sessions that wait for the user or run,
// from pico/loop/states, which it reads for marks only then, as it sends every session at each change. Any
// other failure leaves the tree without marks. A subscription ends at its first failure, so after
// one the list of sessions, which comes anew at each connection, asks again.
const marks = Marks.toLayer(
  Daemon.useSync((daemon) => () => {
    const marked = daemon
      .subscribe(UnreadApi.actions.list, {})
      .pipe(Stream.map((rows) => rows.map(({ session, mark }) => ({ session, mark }))));
    const ask = marked.pipe(
      Stream.catch((failed) =>
        isMissing(failed)
          ? daemon.subscribe(LoopApi.actions.states, {}).pipe(Stream.map(statesAsMarks))
          : Stream.concat(Stream.succeed<Marked>([]), Stream.never),
      ),
    );
    const asked = marked.pipe(
      Stream.catch(() =>
        daemon.subscribe(TranscriptApi.actions.sessions, {}).pipe(Stream.switchMap(() => ask)),
      ),
    );
    return asked.pipe(Stream.mapError(failedText));
  }),
);

// An open menu draws its entries anew for each list of them, and a press that is under way is lost, so
// only the first workspace and the last bring another list.
const openers = Stream.unwrap(
  Effect.gen(function* () {
    const open = yield* newSession;
    const cache = yield* Effect.context<Query.Cache>();
    const opener: UiPlugin.Opener = {
      label: "New session",
      open: (panel) =>
        Effect.flatMap(open(panel), (session) =>
          // The last workspace went as the user pressed, so nothing opens.
          session === null ? Effect.interrupt : Effect.succeed(conversationOf(session)),
        ).pipe(Effect.provideContext(cache)),
    };
    return Lists.changes({}).pipe(
      Stream.map((lists) =>
        hasWorkspace(AsyncResult.getOrElse(lists, () => null)?.workspaces ?? []),
      ),
      Stream.changes,
      Stream.map((offered) => (offered ? [opener] : [])),
    );
  }),
).pipe(Stream.provide(lists));

export default UiPlugin.define(WorkspacesUi, {
  features: SessionTree.toLayer(Tree).pipe(
    Layer.provide([
      Layer.provideMerge(Layer.mergeAll(draftRows, commands, menuCommands), lists),
      marks,
      archivedIds,
      discarded,
      current,
    ]),
    Layer.merge(Layer.effectDiscard(Effect.forkScoped(discardLeft))),
    Layer.provideMerge(editWorkspace),
  ),
  openers,
  sidebars: [SessionTree],
  tabs: [SessionTree],
  titles: [UiPlugin.title(SessionTree, "Sessions")],
});
