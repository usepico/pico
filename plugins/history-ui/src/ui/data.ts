import type * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Ref from "effect/Ref";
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

const askAgainAfter = "1 second";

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

const isMissing = (failed: DaemonFailed) => failed._tag === "Failed" && failed.invalid === true;

type Daemons = Context.Service.Shape<typeof Daemon>;

// A list that pico/loop, pico/titles, pico/sessions or pico/workspaces gives, which holds nothing while that
// plugin is off. A subscription ends at its first failure, so after one the list stands as it was, or empty when
// the plugin is off, until the next list of sessions, which comes anew at each connection, asks again.
const quiet = <A>(daemon: Daemons, ask: Stream.Stream<A, DaemonFailed>, empty: A) =>
  Stream.unwrap(
    Effect.map(Ref.make(empty), (known) => {
      const kept = ask.pipe(Stream.tap((value) => Ref.set(known, value)));
      const left = (failed: DaemonFailed) =>
        isMissing(failed) ? Effect.succeed(empty) : Ref.get(known);
      const standing = (failed: DaemonFailed) =>
        Stream.concat(Stream.fromEffect(left(failed)), Stream.never);
      const again = daemon.subscribe(TranscriptApi.actions.sessions, {}).pipe(
        Stream.switchMap(() => kept.pipe(Stream.catch(standing))),
        Stream.catch(() => Stream.never),
      );
      return kept.pipe(
        Stream.catch((failed) => Stream.concat(Stream.fromEffect(left(failed)), again)),
      );
    }),
  );

// pico/sessions forgets a child only when the child is deleted, so a child stays one.
const childrenOf = (daemon: Daemons) =>
  quiet(
    daemon,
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

const workspacesOf = (daemon: Daemons) => {
  const inside = (workspace: Workspace) =>
    quiet(
      daemon,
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
    daemon,
    Stream.zipLatestAll(of(false), of(true)).pipe(
      Stream.map(([open, archived]) => [...open, ...archived]),
    ),
    [],
  );
};

const listsOf = (daemon: Daemons) =>
  Stream.zipLatestAll(
    daemon
      .subscribe(TranscriptApi.actions.sessions, {})
      .pipe(Stream.retry(Schedule.spaced(askAgainAfter))),
    childrenOf(daemon),
    quiet(
      daemon,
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
      daemon,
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

const chunks = <A>(all: ReadonlyArray<A>, size: number) =>
  Array.from({ length: Math.ceil(all.length / size) }, (_, at) =>
    all.slice(at * size, (at + 1) * size),
  );

const searching = Searching.toLayer(
  Effect.gen(function* () {
    const daemon = yield* Daemon;
    const shared = yield* Effect.context<Everything>();
    // Each call asks for at most fifty sessions and gets one hit for each, so no call has a second page whose
    // start an earlier answer could have moved.
    const search = (query: string, sessions: ReadonlyArray<SessionId>) =>
      Effect.forEach(
        chunks(sessions, pageSize),
        (ids) =>
          daemon.call(HistoryApi.actions.search, {
            query,
            sessions: ids as [SessionId, ...Array<SessionId>],
            onePerSession: true,
            limit: pageSize,
          }),
        { concurrency: 4 },
      ).pipe(
        Effect.map((answers) =>
          answers.flatMap(({ hits }) =>
            hits.map(({ session, seq, snippet, matches }): Found => ({
              session: SessionId.make(session),
              seq,
              snippet,
              marks: matches,
            })),
          ),
        ),
      );
    return ({ query }) =>
      Stream.unwrap(
        Effect.map(Ref.make<ReadonlyArray<Found>>([]), (shown) => {
          // A search that fails is asked again every second, so that the answer comes once pico is back, and
          // meanwhile the page keeps the snippets of the last search that worked.
          const attempt = (
            ids: ReadonlyArray<SessionId>,
            delay: Duration.Input,
          ): Stream.Stream<typeof Searched.Type> =>
            Stream.fromEffect(
              Effect.sleep(delay).pipe(
                Effect.andThen(search(query, ids)),
                Effect.tap((found) => Ref.set(shown, found)),
                Effect.result,
              ),
            ).pipe(
              Stream.flatMap((result) =>
                result._tag === "Success"
                  ? Stream.succeed({ query, found: result.success, failure: null })
                  : Stream.concat(
                      Stream.fromEffect(
                        Effect.map(Ref.get(shown), (found) => ({
                          query,
                          found,
                          failure: failedText(result.failure),
                        })),
                      ),
                      attempt(ids, researchAfter),
                    ),
              ),
            );
          return valuesOf(Everything.changes({})).pipe(
            Stream.provideContext(shared),
            // A search of the sessions listed now, again when a session joins or leaves, or gets a message.
            Stream.map(({ roots }) => ({
              key: roots.map(({ id, last }) => `${id}:${last}`).join(","),
              ids: roots.map(({ id }) => id),
            })),
            Stream.changesWith((a, b) => a.key === b.key),
            Stream.zipWithIndex,
            Stream.switchMap(([{ ids }, n]) =>
              ids.length === 0
                ? Stream.succeed({ query, found: [], failure: null })
                : attempt(ids, n === 0 ? "0 millis" : researchAfter),
            ),
          );
        }),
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
