import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { type InputId, LoopApi } from "@usepico/loop/api";
import { type Entry, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import { type Workspace, WorkspacesApi } from "@usepico/workspaces/api";
import { SessionsApi } from "./api.ts";
import { withEntries } from "./chat.ts";
import { Chat, Send, Transcript } from "./chat-view.ts";
import { SessionChat, SessionTree } from "./features.ts";
import type { SessionLists } from "./tree.ts";
import { Lists, Tree } from "./tree-view.ts";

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
    // pico/sessions forgets a child only when the child is deleted (rows.ts forget), so it stays a child.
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

const transcript = Transcript.toLayer(
  Daemon.useSync(
    (daemon) =>
      ({ session }: { readonly session: SessionId }) =>
        daemon.subscribe(TranscriptApi.actions.follow, { session }).pipe(
          Stream.groupedWithin(1_000, "50 millis"),
          Stream.mapAccum(
            (): ReadonlyArray<Entry> => [],
            (held, entries) => {
              const next = withEntries(held, entries);
              return [next, next === held ? [] : [next]] as const;
            },
          ),
          // follow delivers nothing for a session with no entries yet.
          (shown) => Stream.concat(Stream.succeed<ReadonlyArray<Entry>>([]), shown),
          Stream.mapError(failedText),
        ),
  ),
);

const send = Send.toLayer(
  Daemon.useSync(
    (daemon) =>
      (input: { readonly session: SessionId; readonly id: InputId; readonly text: string }) =>
        daemon.call(LoopApi.actions.send, input).pipe(
          Effect.mapError(failedText),
          Effect.flatMap((sent) =>
            sent._tag === "NoSession" ? Effect.fail(`no session ${input.session}`) : Effect.void,
          ),
        ),
  ),
);

export const layer = Layer.mergeAll(SessionTree.toLayer(Tree), SessionChat.toLayer(Chat)).pipe(
  Layer.provideMerge(Layer.mergeAll(lists, transcript, send)),
);

export const tabs = [SessionTree];
