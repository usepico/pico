import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Query from "effect/ui/Query";
import { SessionId } from "@usepico/transcript/api";
import { Drafts, Entries } from "@usepico/ui/client";
import { byStatus, Group, Grouping, pinnedFirst, valueOf, withDraftsBack } from "../groups.ts";
import { WorkspacesUi } from "../api.ts";
import { arrived, type Change, Changes, settle } from "./pins/changes.ts";
import { noPins, Pins, type PinsStart, pinsSoon } from "./pins/pins.ts";
import { States, withoutArchived } from "./times/states.ts";
import { GroupingQuery } from "./grouping/grouping-state.ts";
import { type Carry, expiresIn, marksWithCarry, noMarks } from "./marks/marks-carry.ts";
import { Marks } from "./marks/marks.ts";
import {
  DraftNode,
  draftNodes,
  DraftTitles,
  SessionLists,
  titlesAfter,
  titlesMissingIn,
  treeOf,
} from "../tree.ts";

export class Lists extends Query.StreamService<Lists>()("pico/workspaces-ui/Lists", {
  success: SessionLists,
  error: Schema.String,
  persist: true,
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

// The rows of the drafts are those that the groups were made from, so a draft in a group never lacks its row.
// The value says which grouping its groups were made for, as the choice may be newer than they are.
export class Groups extends Query.StreamService<Groups>()("pico/workspaces-ui/Groups", {
  success: Schema.Struct({
    grouping: Grouping,
    groups: Schema.Array(Group),
    drafts: Schema.Array(DraftNode),
    pins: Schema.Array(SessionId),
    moved: Schema.Array(SessionId),
  }),
  error: Schema.String,
}) {}

interface Given {
  readonly groups: ReadonlyArray<Group>;
  readonly drafts: ReadonlyArray<DraftNode>;
  readonly pins: ReadonlyArray<SessionId>;
  readonly moved: ReadonlyArray<SessionId>;
  readonly done: ReadonlySet<number>;
}

export const groups = Groups.toLayer(
  Effect.gen(function* () {
    const run = yield* WorkspacesUi.hooks.groups.runner;
    const sources = yield* Effect.context<
      States | DraftRows | Lists | Marks | Pins | GroupingQuery | Query.Cache
    >();
    const changes = yield* Changes;
    const start: PinsStart = { settled: false };
    return () =>
      Stream.suspend(() => {
        // By workspace the marks only add to the list, so it does not wait for them. In the grouping by status
        // they decide the group of a session, so a value without them is not a value. A query keeps its last
        // result for a while, so a grouping that starts after a switch is given the marks at once. The pins
        // decide the group in both, so both wait for them.
        const carry: Carry = { kept: new Map(), list: noMarks, hidden: new Set() };
        const given = (grouping: Grouping) =>
          Stream.zipLatestAll(
            Lists.changes({}),
            DraftRows.changes({}),
            States.changes({}),
            grouping === "workspace"
              ? Stream.prepend(Marks.changes({}), [AsyncResult.initial()])
              : Marks.changes({}),
            pinsSoon(start),
          ).pipe(
            Stream.switchMap(([lists, rowsResult, archived, marked, pinned]) => {
              const held = AsyncResult.value(lists);
              if (Option.isNone(held)) return Stream.empty;
              const rows = AsyncResult.getOrElse(rowsResult, () => ({ rows: [], titles: [] }));
              const hidden = new Set(
                AsyncResult.getOrElse(archived, () => ({
                  archived: [] as ReadonlyArray<SessionId>,
                })).archived,
              );
              const messages = new Map(
                AsyncResult.getOrElse(archived, () => ({ messages: [] })).messages.map(
                  ({ session, at }) => [session, at] as const,
                ),
              );
              const pins = AsyncResult.getOrElse(pinned, () => noPins);
              const made = (now: number, asked: ReadonlyArray<Change>): Given => {
                const marks = marksWithCarry(
                  carry,
                  AsyncResult.getOrElse(marked, () => noMarks),
                  hidden,
                  now,
                );
                const ofWorkspaces = valueOf(
                  withoutArchived(treeOf(held.value, rows), hidden),
                  held.value.workspaces,
                  marks,
                  messages,
                );
                const { moved, done } = arrived(asked, pins, now);
                return {
                  drafts: rows.rows,
                  groups:
                    grouping === "workspace"
                      ? pinnedFirst(ofWorkspaces, pins)
                      : byStatus(ofWorkspaces, pins),
                  pins,
                  moved,
                  done,
                };
              };
              const nowAndAsked = Effect.all([
                Clock.currentTimeMillis,
                Effect.map(Ref.get(changes), ({ all }) => all),
              ]);
              const expiring: Stream.Stream<Given> = Stream.unwrap(
                Effect.gen(function* () {
                  const wait = expiresIn(carry, yield* Clock.currentTimeMillis);
                  if (wait === undefined) return Stream.empty;
                  yield* Effect.sleep(wait);
                  const value = made(...(yield* nowAndAsked));
                  return Stream.concat(Stream.succeed(value), expiring);
                }),
              );
              return Stream.unwrap(
                Effect.map(nowAndAsked, ([now, asked]) =>
                  Stream.concat(Stream.succeed(made(now, asked)), expiring),
                ),
              );
            }),
          );
        // The handlers run once over the whole stream of groups of a grouping, and again when the grouping
        // changes, so that an answer is for the grouping its value was made for. Each answer comes with the
        // newest value they were given, so a draft that value has is never missing, and one it no longer has is
        // left out. An answer may meet a newer value in a burst, and the next answer corrects it.
        return GroupingQuery.changes({}).pipe(
          Stream.flatMap((chosen) =>
            Option.match(AsyncResult.value(chosen), {
              onNone: () => Stream.empty,
              onSome: (grouping) => Stream.succeed(grouping),
            }),
          ),
          Stream.provideContext(sources),
          Stream.changes,
          Stream.switchMap((grouping) =>
            Stream.suspend(() => {
              const newest: { value?: Given } = {};
              const answers = run(
                Stream.map(Stream.provideContext(given(grouping), sources), (value) => {
                  newest.value = value;
                  return value.groups;
                }),
              );
              return Stream.flatMap(answers, (out) => {
                const { value } = newest;
                return value === undefined
                  ? Stream.empty
                  : Stream.concat(
                      Stream.succeed({
                        grouping,
                        groups: withDraftsBack(value.groups, out),
                        drafts: value.drafts,
                        pins: value.pins,
                        moved: value.moved,
                      }),
                      Stream.drain(Stream.fromEffect(settle(changes, value.done))),
                    );
              });
            }),
          ),
        );
      });
  }),
);
