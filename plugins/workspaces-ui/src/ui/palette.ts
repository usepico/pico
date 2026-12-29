import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { LoopApi } from "@usepico/loop/api";
import { matchItems, PaletteSource } from "@usepico/palette-ui/api";
import { SessionId } from "@usepico/transcript/api";
import { Daemon, Tabs } from "@usepico/ui/client";
import { sessionsType, workspacesType } from "../api.ts";
import { conversationOf, currentOf, Members, newSession } from "../new-session.ts";
import { recentCount, searchedCount, sessionRows } from "../palette.ts";
import { treeOf } from "../tree.ts";
import { Archived, withoutArchived } from "./archived.ts";
import { DraftRows, Lists } from "./draft-rows.ts";

const Uses = Schema.Array(
  Schema.Struct({ session: SessionId, running: Schema.Boolean, end: Schema.NullOr(Schema.Int) }),
);

// Nothing stays open for a box that is closed: pico has no subscription of this query while no search runs.
export class Used extends Query.StreamService<Used>()("pico/workspaces-ui/Used", {
  success: Uses,
  idleTimeToLive: "0 seconds",
}) {}

// Which sessions ran last. Without pico/loop, or while pico is away, no session has a use, and the newest made
// come first.
export const used = Used.toLayer(
  Daemon.useSync((daemon) => () => {
    const uses = daemon
      .subscribe(LoopApi.actions.states, {})
      .pipe(
        Stream.map((states): typeof Uses.Type =>
          states.map(({ session, running, end }) => ({ session, running, end: end?.seq ?? null })),
        ),
      );
    return Stream.concat(
      Stream.catch(uses, () => Stream.succeed<typeof Uses.Type>([])),
      Stream.never,
    );
  }),
);

const valueOf = <A>(result: AsyncResult.AsyncResult<A, unknown>) =>
  Option.match(AsyncResult.value(result), { onNone: () => Stream.empty, onSome: Stream.succeed });

export const sessions = PaletteSource(sessionsType).toLayer({
  search: (query) =>
    Stream.unwrap(
      Effect.map(Tabs, (tabs) =>
        Stream.zipLatestAll(
          Lists.changes({}).pipe(Stream.flatMap(valueOf)),
          DraftRows.changes({}).pipe(Stream.flatMap(valueOf)),
          Archived.changes({}).pipe(Stream.flatMap(valueOf)),
          Used.changes({}).pipe(Stream.flatMap(valueOf)),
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
                onSome: ({ panel }) => currentOf(panel.slice(0, 1)),
              });
              const items = (found: typeof rows) =>
                found.map(({ id, label, detail }) => ({
                  id,
                  label,
                  detail,
                  run: Effect.succeed({ ...conversationOf(id), where: "reveal" as const }),
                }));
              return query.trim() === ""
                ? items(rows.filter(({ id }) => id !== inUse).slice(0, recentCount))
                : matchItems(query, items(rows)).slice(0, searchedCount);
            }),
          ),
        ),
      ),
    ),
});

export const workspaces = PaletteSource(workspacesType).toLayer({
  search: (query) =>
    query.trim() === ""
      ? Stream.make([])
      : Members.changes({}).pipe(
          Stream.flatMap(valueOf),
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
                  ...conversationOf(yield* open(panel, id)),
                  where: "tab" as const,
                };
              }),
            })),
          ),
        ),
});

export const paletteSources = Layer.mergeAll(sessions, workspaces);
