import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { HistoryApi } from "@usepico/history/api";
import { LoopApi } from "@usepico/loop/api";
import { SessionsApi } from "@usepico/sessions/api";
import { TitlesApi } from "@usepico/titles/api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import { Workspace, WorkspacesApi } from "@usepico/workspaces/api";
import { Root, type Lists, keeping, rootsOf } from "./roots.ts";
import { Found } from "./rows.ts";

const failedText = (failed: DaemonFailed) =>
  failed._tag === "Failed" ? failed.message : failed.reason;

export const notConnected = "pico is not connected.";

const Everyone = Schema.Struct({ roots: Schema.Array(Root), workspaces: Schema.Array(Workspace) });

// Every root session with what the list shows of it, and the workspaces, which the lists of pico make.
export class Everything extends Query.StreamService<Everything>()("pico/history-ui/Everything", {
  success: Everyone,
  error: Schema.String,
  idleTimeToLive: "0 seconds",
}) {}

const Searched = Schema.Struct({
  query: Schema.String,
  found: Schema.Array(Found),
  failure: Schema.NullOr(Schema.String),
});

// What the message search found, in the sessions the page lists, for words.
export class Searching extends Query.StreamService<Searching>()("pico/history-ui/Searching", {
  args: { query: Schema.String },
  success: Searched,
  idleTimeToLive: "0 seconds",
}) {}

const LinkState = Schema.Struct({ connected: Schema.Boolean });

// Whether pico is there. A subscription sends nothing while pico is not connected, but a call says so at once,
// so a cheap call, repeated, tells that pico is gone. The window's connection waits a second before it opens
// again, so a connection that was lost is gone for more than a second, and a call every half second finds it.
export class Link extends Query.StreamService<Link>()("pico/history-ui/Link", {
  success: LinkState,
  idleTimeToLive: "0 seconds",
}) {}

// A list that pico/loop, pico/titles, pico/sessions or pico/workspaces gives, which holds nothing while that
// plugin is off. The subscription of a plugin that is off fails at once, and then the list stands empty.
const quiet = <A>(stream: Stream.Stream<A, DaemonFailed>, empty: A) =>
  stream.pipe(Stream.catch(() => Stream.concat(Stream.succeed(empty), Stream.never)));

// pico/sessions forgets a child only when the child is deleted, so a child stays one.
const childrenOf = (daemon: Context.Service.Shape<typeof Daemon>) =>
  quiet(
    daemon.subscribe(SessionsApi.actions.children, {}).pipe(
      Stream.mapAccum(
        () => new Set<SessionId>(),
        (held, pairs) => {
          const next = new Set([...held, ...pairs.map(({ child }) => child)]);
          return [next, [next]] as const;
        },
      ),
    ),
    new Set<SessionId>(),
  );

const workspacesOf = (daemon: Context.Service.Shape<typeof Daemon>) => {
  const inside = (workspace: Workspace) =>
    quiet(
      daemon
        .subscribe(WorkspacesApi.actions.sessions, { workspace: workspace.id })
        .pipe(Stream.map((sessions) => ({ workspace, sessions }))),
      { workspace, sessions: [] as ReadonlyArray<SessionId> },
    );
  const of = (archived: boolean) =>
    daemon
      .subscribe(WorkspacesApi.actions.watch, { archived })
      .pipe(
        Stream.switchMap((listed) =>
          listed.length === 0
            ? Stream.succeed<
                ReadonlyArray<{ workspace: Workspace; sessions: ReadonlyArray<SessionId> }>
              >([])
            : Stream.zipLatestAll(...listed.map(inside)),
        ),
      );
  return quiet(
    Stream.zipLatestAll(of(false), of(true)).pipe(
      Stream.map(([open, archived]) => [...open, ...archived]),
    ),
    [],
  );
};

const listsOf = (daemon: Context.Service.Shape<typeof Daemon>) =>
  Stream.zipLatestAll(
    daemon.subscribe(TranscriptApi.actions.sessions, {}),
    childrenOf(daemon),
    quiet(
      daemon
        .subscribe(LoopApi.actions.states, {})
        .pipe(
          Stream.map(
            (states) =>
              new Map(
                states.map(({ session, archived, lastMessage }) => [
                  session,
                  { archived, lastMessage },
                ]),
              ),
          ),
        ),
      new Map<SessionId, { archived: boolean; lastMessage: number | null }>(),
    ),
    quiet(
      daemon
        .subscribe(TitlesApi.actions.list, {})
        .pipe(
          Stream.map((titles) => new Map(titles.map(({ session, title }) => [session, title]))),
        ),
      new Map<SessionId, string | null>(),
    ),
    workspacesOf(daemon),
  ).pipe(
    Stream.map(([sessions, children, states, titles, workspaces]): Lists => ({
      sessions: sessions.map(({ id }) => id),
      children,
      states,
      titles,
      workspaces,
    })),
  );

const everything = Everything.toLayer(
  Daemon.useSync(
    (daemon) => () =>
      listsOf(daemon).pipe(
        Stream.mapAccum(
          () => ({ roots: [] as ReadonlyArray<Root> }),
          (before, lists) => {
            const roots = keeping(before.roots, rootsOf(lists));
            const workspaces = lists.workspaces.map(({ workspace }) => workspace);
            return [{ roots }, [{ roots, workspaces }]] as const;
          },
        ),
        Stream.changesWith(
          (a, b) =>
            a.roots.length === b.roots.length &&
            a.roots.every((root, at) => root === b.roots[at]) &&
            a.workspaces.length === b.workspaces.length &&
            a.workspaces.every(
              (w, at) =>
                w.id === b.workspaces[at]?.id &&
                w.name === b.workspaces[at]?.name &&
                w.archived === b.workspaces[at]?.archived,
            ),
        ),
        Stream.mapError(failedText),
      ),
  ),
);

const pageSize = 50;
const researchAfter = "1 second";

const valuesOf = <A, E, R>(changes: Stream.Stream<AsyncResult.AsyncResult<A, E>, never, R>) =>
  changes.pipe(
    Stream.flatMap((result) =>
      Option.match(AsyncResult.value(result), {
        onNone: () => Stream.empty,
        onSome: Stream.succeed,
      }),
    ),
  );

const searching = Searching.toLayer(
  Effect.gen(function* () {
    const daemon = yield* Daemon;
    const shared = yield* Effect.context<Everything>();
    const search = (query: string, sessions: ReadonlyArray<SessionId>) =>
      Effect.gen(function* () {
        const found = new Map<string, Found>();
        const [first, ...rest] = sessions;
        if (first === undefined) return [];
        for (let offset = 0; ;) {
          const answer = yield* daemon.call(HistoryApi.actions.search, {
            query,
            sessions: [first, ...rest],
            onePerSession: true,
            limit: pageSize,
            offset,
          });
          for (const { session, seq, snippet, matches } of answer.hits)
            found.set(session, { session: SessionId.make(session), seq, snippet, marks: matches });
          offset += answer.hits.length;
          if (!answer.more || answer.hits.length === 0) return [...found.values()];
        }
      });
    return ({ query }) =>
      valuesOf(Everything.changes({})).pipe(
        Stream.provideContext(shared),
        // A search of the sessions listed now, again when a session joins or leaves, or gets a message.
        Stream.map(({ roots }) => ({
          key: roots.map(({ id, last }) => `${id}:${last}`).join(","),
          ids: roots.map(({ id }) => id),
        })),
        Stream.changesWith((a, b) => a.key === b.key),
        Stream.zipWithIndex,
        Stream.switchMap(([{ ids }, n]) =>
          Stream.fromEffect(
            Effect.sleep(n === 0 ? "0 millis" : researchAfter).pipe(
              Effect.andThen(search(query, ids)),
              Effect.match({
                onSuccess: (found) => ({ query, found, failure: null }),
                onFailure: (failed) => ({ query, found: [], failure: failedText(failed) }),
              }),
            ),
          ),
        ),
      );
  }),
);

const link = Link.toLayer(
  Daemon.useSync(
    (daemon) => () =>
      Stream.fromEffect(Effect.void).pipe(
        Stream.repeat(Schedule.spaced("500 millis")),
        Stream.mapEffect(() => Effect.result(daemon.call(TranscriptApi.actions.head, {}))),
        Stream.map((result) => ({
          connected: !(result._tag === "Failure" && result.failure._tag === "Offline"),
        })),
        Stream.changes,
      ),
  ),
);

export const queries = Layer.mergeAll(searching, link).pipe(Layer.provideMerge(everything));
