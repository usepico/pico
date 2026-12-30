import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { LoopApi } from "@usepico/loop/api";
import { matchItems, PaletteSource } from "@usepico/palette-ui/api";
import { SessionId } from "@usepico/transcript/api";
import { WorkspacesApi } from "@usepico/workspaces/api";
import { Daemon, type Drafts, Tabs, UiPlugin } from "@usepico/ui/client";
import { sessionsType, workspacesType } from "../api.ts";
import { conversationOf, currentOf, Members, newSession } from "../new-session.ts";
import { recentCount, searchedCount, sessionRows } from "../palette.ts";
import { treeOf } from "../tree.ts";
import { States, withoutArchived } from "./times/states.ts";
import { DraftRows, Lists } from "./draft-rows.ts";

const Uses = Schema.Array(
  Schema.Struct({ session: SessionId, running: Schema.Boolean, end: Schema.NullOr(Schema.Int) }),
);

const usedWithin = "150 millis";
const notConnected = "pico is not connected.";
const awayAfter = "100 millis";

// A query that was never answered sends nothing while pico is away, so a window that starts then and holds
// no list would wait for ever. A call, made when the list has not come after a moment, says at once that
// pico is not there.
const awayWithout = <R>(peek: Effect.Effect<AsyncResult.AsyncResult<unknown, unknown>, never, R>) =>
  Stream.unwrap(
    Effect.flatMap(
      Effect.andThen(Effect.sleep(awayAfter), peek),
      (held): Effect.Effect<Stream.Stream<never, UiPlugin.CommandFailed>, never, Daemon | R> =>
        Option.isSome(AsyncResult.value(held))
          ? Effect.succeed(Stream.empty)
          : Effect.flatMap(Daemon, (daemon) =>
              Effect.zipWith(
                Effect.result(daemon.call(WorkspacesApi.actions.list, {})),
                peek,
                (probe, now) =>
                  Result.isFailure(probe) &&
                  probe.failure._tag === "Offline" &&
                  !Option.isSome(AsyncResult.value(now))
                    ? Stream.fail(new UiPlugin.CommandFailed({ message: notConnected }))
                    : Stream.empty,
              ),
            ),
    ),
  );

class Used extends Query.StreamService<Used>()("pico/workspaces-ui/Used", {
  success: Uses,
  idleTimeToLive: "2 seconds",
}) {}

export const used = Used.toLayer(
  Daemon.useSync((daemon) => () => {
    const uses = daemon
      .subscribe(LoopApi.actions.states, {})
      .pipe(
        Stream.map((states): typeof Uses.Type =>
          states.map(({ session, running, end }) => ({ session, running, end: end?.seq ?? null })),
        ),
      );
    const answering = Stream.concat(
      Stream.catch(uses, () => Stream.succeed<typeof Uses.Type>([])),
      Stream.never,
    );
    return Stream.race(
      answering,
      Stream.concat(
        Stream.fromEffect(Effect.as(Effect.sleep(usedWithin), [] as typeof Uses.Type)),
        answering,
      ),
    );
  }),
);

const valueOf = <A, E extends string>(result: AsyncResult.AsyncResult<A, E>) =>
  Option.match(AsyncResult.value(result), {
    onNone: () =>
      Option.match(AsyncResult.error(result), {
        onNone: () => Stream.empty,
        onSome: (message) => Stream.fail(new UiPlugin.CommandFailed({ message })),
      }),
    onSome: Stream.succeed,
  });

const sessions = PaletteSource(sessionsType).toLayer({
  search: (query, asker) =>
    Stream.unwrap(
      Effect.map(Tabs, (tabs) =>
        Stream.merge(
          Stream.zipLatestAll(
            Lists.changes({}).pipe(Stream.flatMap(valueOf)),
            DraftRows.changes({}).pipe(Stream.flatMap(valueOf)),
            States.changes({}).pipe(
              Stream.flatMap(valueOf),
              Stream.map(({ archived }) => archived),
            ),
            Used.changes({}).pipe(Stream.flatMap(valueOf)),
          ),
          awayWithout(Lists.peek({})),
        ).pipe(
          Stream.mapEffect(([lists, drafts, archived, uses]) =>
            Effect.gen(function* () {
              const rows = sessionRows(
                withoutArchived(treeOf(lists, drafts), new Set(archived)),
                uses,
              );
              const shown = yield* Stream.runHead(tabs.all);
              const inUse = Option.match(shown, {
                onNone: () => null,
                onSome: ({ panel }) => currentOf((asker?.tabs ?? panel).slice(0, 1)),
              });
              const items = (found: typeof rows) =>
                found.map(({ id, label, detail }) => ({
                  id,
                  label,
                  detail,
                  tab: conversationOf(id),
                  run: Effect.succeed({ ...conversationOf(id), where: "reveal" as const }),
                }));
              return query.trim() === ""
                ? items(
                    rows.filter(({ id, draft }) => !draft && id !== inUse).slice(0, recentCount),
                  )
                : matchItems(query, items(rows)).slice(0, searchedCount);
            }),
          ),
        ),
      ),
    ),
});

const workspaces = PaletteSource(workspacesType).toLayer<
  Daemon | Drafts | Members | Query.Cache | Tabs
>({
  search: (query, asker) =>
    query.trim() === ""
      ? Stream.make([])
      : Stream.merge(
          Members.changes({}).pipe(Stream.flatMap(valueOf)),
          awayWithout(Members.peek({})),
        ).pipe(
          Stream.map((open) =>
            matchItems(
              query,
              open.map(({ workspace }) => ({
                id: workspace.id,
                label: workspace.name,
              })),
            ).map(({ id, label, marks }) => ({
              id,
              label,
              marks,
              detail: "New session",
              run: Effect.gen(function* () {
                const { all } = yield* Tabs;
                const { panel } = Option.getOrThrow(yield* Stream.runHead(all));
                const open = yield* newSession;
                return {
                  ...conversationOf(yield* open(asker?.tabs ?? panel, id)),
                  where: "tab" as const,
                  focus: true,
                };
              }),
            })),
          ),
        ),
});

export const paletteSources = Layer.mergeAll(sessions, workspaces);
