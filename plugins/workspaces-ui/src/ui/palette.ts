import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type * as Query from "effect/ui/Query";
import { matchItems, PaletteSource } from "@usepico/palette-ui/api";
import type { Daemon, Drafts } from "@usepico/ui/client";
import { Tabs } from "@usepico/ui/client";
import { sessionsType, workspacesType } from "../api.ts";
import { conversationOf, currentOf, Members, newSession } from "../new-session.ts";
import { archivedDetail, recentCount, searchedCount } from "../palette.ts";
import {
  archivedSessions,
  awayWithout,
  listedSessions,
  valueOf,
} from "./mention/session-lookup.ts";

const sessions = PaletteSource(sessionsType).toLayer({
  search: (query, asker) =>
    Stream.unwrap(
      Effect.map(Tabs, (tabs) =>
        Stream.zipLatestAll(listedSessions, archivedSessions).pipe(
          Stream.mapEffect(([rows, archived]) =>
            Effect.gen(function* () {
              const shown = yield* Stream.runHead(tabs.all);
              const inUse = Option.match(shown, {
                onNone: () => null,
                onSome: ({ panel }) => currentOf((asker?.tabs ?? panel).slice(0, 1)),
              });
              const listed = new Set(rows.map(({ id }) => id));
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
                : [
                    ...matchItems(query, items(rows)),
                    ...matchItems(query, items(archived.filter(({ id }) => !listed.has(id)))).map(
                      (item) => ({ ...item, detail: archivedDetail(item.detail ?? "") }),
                    ),
                  ].slice(0, searchedCount);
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
