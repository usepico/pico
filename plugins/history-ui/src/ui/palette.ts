import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { conversationAt } from "@usepico/conversation-ui/api";
import { HistoryApi } from "@usepico/history/api";
import { LoopApi } from "@usepico/loop/api";
import { PaletteSource } from "@usepico/palette-ui/api";
import { SessionsApi } from "@usepico/sessions/api";
import { TitlesApi } from "@usepico/titles/api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed, UiPlugin } from "@usepico/ui/client";
import { messagesType } from "../api.ts";

const typedFor = "120 millis";
const rowCount = 10;
const listsWithin = "500 millis";
const untitled = "New session";
const notConnected = "pico is not connected.";

class Children extends Query.StreamService<Children>()("pico/history-ui/Children", {
  success: Schema.Array(Schema.String),
  idleTimeToLive: "30 seconds",
}) {}

class Titles extends Query.StreamService<Titles>()("pico/history-ui/Titles", {
  success: Schema.NullOr(TitlesApi.actions.list.output),
  idleTimeToLive: "30 seconds",
}) {}

// A subscription ends at its first failure, so after one the list stands as fallback until the next list of
// sessions, which comes anew at each connection, asks again.
const asking = <A>(
  daemon: Context.Service.Shape<typeof Daemon>,
  ask: Stream.Stream<A, DaemonFailed>,
  fallback: A,
) => {
  const standing = Stream.concat(Stream.succeed(fallback), Stream.never);
  const again = daemon.subscribe(TranscriptApi.actions.sessions, {}).pipe(
    Stream.switchMap(() => ask.pipe(Stream.catch(() => standing))),
    Stream.catch(() => Stream.never),
  );
  return ask.pipe(Stream.catch(() => Stream.concat(Stream.succeed(fallback), again)));
};

class Archived extends Query.StreamService<Archived>()("pico/history-ui/Archived", {
  success: Schema.Array(Schema.String),
  idleTimeToLive: "30 seconds",
}) {}

const lists = Layer.mergeAll(
  Archived.toLayer(
    Daemon.useSync(
      (daemon) => () =>
        asking(
          daemon,
          daemon
            .subscribe(LoopApi.actions.states, {})
            .pipe(
              Stream.map((states) =>
                states.filter(({ archived }) => archived).map(({ session }) => session),
              ),
            ),
          [],
        ),
    ),
  ),
  Children.toLayer(
    Daemon.useSync(
      (daemon) => () =>
        asking(
          daemon,
          daemon
            .subscribe(SessionsApi.actions.children, {})
            .pipe(Stream.map((pairs) => pairs.map(({ child }) => child))),
          [],
        ),
    ),
  ),
  Titles.toLayer(
    Daemon.useSync(
      (daemon) => () => asking(daemon, daemon.subscribe(TitlesApi.actions.list, {}), null),
    ),
  ),
);

const failedWith = (failed: DaemonFailed) =>
  new UiPlugin.CommandFailed({
    message: failed._tag === "Failed" ? failed.message : notConnected,
  });

const firstOf = <A, E, R>(changes: Stream.Stream<AsyncResult.AsyncResult<A, E>, never, R>) =>
  changes.pipe(
    Stream.flatMap((result) =>
      Option.match(AsyncResult.value(result), {
        onNone: () => Stream.empty,
        onSome: Stream.succeed,
      }),
    ),
    Stream.runHead,
    Effect.timeoutOption(listsWithin),
    Effect.map((held) => Option.getOrUndefined(Option.flatten(held))),
  );

const source = PaletteSource(messagesType).toLayer<
  Daemon | Query.Cache | Children | Titles | Archived
>({
  search: (query) =>
    query.trim() === ""
      ? Stream.make([])
      : Stream.fromEffect(
          Effect.gen(function* () {
            yield* Effect.sleep(typedFor);
            const daemon = yield* Daemon;
            const children = (yield* firstOf(Children.changes({}))) ?? [];
            const found = yield* daemon
              .call(HistoryApi.actions.search, {
                query,
                limit: rowCount,
                ...(children.length === 0 ? {} : { exceptSessions: children }),
              })
              .pipe(Effect.mapError(failedWith));
            const [listed, archivedIds] = yield* Effect.all(
              [firstOf(Titles.changes({})), firstOf(Archived.changes({}))],
              { concurrency: 2 },
            );
            const archived = new Set(archivedIds ?? []);
            const titles = new Map(listed?.map(({ session, title }) => [session, title] as const));
            return found.hits.map(({ session, seq, snippet, matches }) => ({
              id: String(seq),
              label: snippet,
              marks: matches,
              ...(listed === undefined || listed === null
                ? {}
                : {
                    detail: `${titles.get(session) ?? untitled}${archived.has(session) ? " · Archived" : ""}`,
                  }),
              run: Effect.succeed(conversationAt({ session: SessionId.make(session), seq })),
            }));
          }),
        ),
});

export const messagesSource = source.pipe(Layer.provide(lists));
