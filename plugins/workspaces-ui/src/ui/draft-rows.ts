import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Query from "effect/ui/Query";
import type { SessionId } from "@usepico/transcript/api";
import { Drafts, Entries } from "@usepico/ui/client";
import {
  DraftNode,
  draftNodes,
  DraftTitles,
  SessionLists,
  titlesAfter,
  titlesMissingIn,
} from "../tree.ts";

export class Lists extends Query.StreamService<Lists>()("pico/workspaces-ui/Lists", {
  success: SessionLists,
  error: Schema.String,
  persist: true,
}) {}

export class Members extends Query.StreamService<Members>()("pico/workspaces-ui/Members", {
  success: SessionLists.fields.workspaces,
  error: Schema.String,
}) {}

export class DraftRows extends Query.StreamService<DraftRows>()("pico/workspaces-ui/DraftRows", {
  success: Schema.Struct({ rows: Schema.Array(DraftNode), titles: DraftTitles }),
}) {}

interface Shown {
  readonly rows: ReadonlyArray<DraftNode>;
  readonly titles: ReturnType<typeof titlesAfter>;
  readonly lists: SessionLists | null;
}

// Each answer of pico/workspaces/watch is decoded into new objects, which the members that change around
// them leave as they are.
const isOneAnswer = (a: SessionLists["workspaces"] = [], b: SessionLists["workspaces"] = []) =>
  a.length === b.length && a.every(({ workspace }, nth) => workspace === b[nth]?.workspace);

const none: Shown = { rows: [], titles: new Map(), lists: null };

export const draftRows = DraftRows.toLayer(
  Effect.gen(function* () {
    const drafts = yield* Drafts;
    const entries = yield* Entries;
    // The sessions that were deleted while the lists did not have them.
    const goneOf = (ids: Stream.Stream<ReadonlyArray<SessionId>>) =>
      ids.pipe(
        Stream.changesWith((a, b) => Equal.equals(a, b)),
        Stream.switchMap((sessions) =>
          Stream.mergeAll(
            sessions.map((session) =>
              entries.of(session).pipe(
                Stream.drain,
                Stream.catch((why) =>
                  why._tag === "Deleted" ? Stream.succeed(session) : Stream.empty,
                ),
              ),
            ),
            { concurrency: "unbounded" },
          ),
        ),
        Stream.scan(
          (): ReadonlySet<SessionId> => new Set(),
          (gone, session) => new Set([...gone, session]),
        ),
      );
    return () =>
      Stream.unwrap(
        Effect.gen(function* () {
          const started = yield* SubscriptionRef.make<ReadonlyArray<SessionId>>([]);
          return Stream.zipLatestAll(
            drafts.all,
            Lists.changes({}),
            goneOf(SubscriptionRef.changes(started)),
          ).pipe(
            Stream.mapAccumEffect(
              () => none,
              (before, [all, result, gone]) => {
                const lists = Option.getOrNull(AsyncResult.value(result));
                const titles = titlesAfter(before, { drafts: all, lists, gone });
                const rows = draftNodes(before.rows, {
                  drafts: all,
                  titles,
                  lists,
                  listed: !isOneAnswer(lists?.workspaces, before.lists?.workspaces),
                  gone,
                });
                const starting = new Set(
                  all.flatMap(({ session, start }) => (start === null ? [] : [session])),
                );
                return Effect.as(
                  SubscriptionRef.set(
                    started,
                    rows.map(({ id }) => id).filter((id) => !starting.has(id)),
                  ),
                  [
                    { rows, titles, lists },
                    [{ rows, titles: titlesMissingIn(lists, titles) }],
                  ] as const,
                );
              },
            ),
          );
        }),
      );
  }),
);
