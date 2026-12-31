import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { SessionsApi } from "@usepico/sessions/api";
import type { SessionId } from "@usepico/transcript/api";
import { Daemon } from "@usepico/ui/client";
import { WorkspacesApi } from "@usepico/workspaces/api";
import type { SessionLists } from "../../tree.ts";
import { closedWorkspaces } from "../mention/session-lookup.ts";

type Verdict = "placed" | "unplaced" | "unknown";

interface Answer {
  readonly session: SessionId;
  readonly verdict: Verdict;
}

// A stale session in `shown` comes from a saved list or from before the open workspaces changed, and is asked
// again.
interface Confirm {
  readonly lists: SessionLists | null;
  readonly placed: ReadonlySet<SessionId>;
  readonly shown: ReadonlyMap<SessionId, { readonly stale: boolean }>;
  readonly asking: ReadonlySet<SessionId>;
  readonly open: string | null;
}

type Event =
  | { readonly _tag: "Lists"; readonly lists: SessionLists }
  | { readonly _tag: "Closed"; readonly sessions: ReadonlyArray<SessionId> }
  | { readonly _tag: "Answers"; readonly answers: ReadonlyArray<Answer> };

const confirmFrom = (saved: ReadonlyArray<SessionId> | undefined): Confirm => ({
  lists: null,
  placed: new Set(),
  shown: new Map(saved.map((id) => [id, { stale: true }])),
  asking: new Set(),
  open: null,
});

const listed = ({ workspaces, children }: SessionLists) => [
  ...workspaces.flatMap(({ sessions }) => sessions),
  ...children.map(({ child }) => child),
];

const candidatesOf = (lists: SessionLists, placed: ReadonlySet<SessionId>) =>
  new Set(lists.titles.map(({ session }) => session).filter((session) => !placed.has(session)));

const withShown = (lists: SessionLists, shown: Confirm["shown"]): SessionLists => ({
  ...lists,
  unplaced: [...shown.keys()],
});

const confirmStep = (
  state: Confirm,
  event: Event,
): {
  readonly state: Confirm;
  readonly asks: ReadonlyArray<SessionId>;
  readonly value: SessionLists | null;
} => {
  const moved = (next: Confirm, value: SessionLists | null) => {
    const asks =
      next.lists === null
        ? []
        : [...candidatesOf(next.lists, next.placed)].filter(
            (session) => !next.asking.has(session) && (next.shown.get(session)?.stale ?? true),
          );
    return { state: { ...next, asking: new Set([...next.asking, ...asks]) }, asks, value };
  };
  const changedFrom = (shown: Confirm["shown"], next: Confirm) =>
    next.lists === null ||
    (shown.size === state.shown.size && [...shown.keys()].every((id) => state.shown.has(id)))
      ? null
      : withShown(next.lists, shown);
  if (event._tag === "Lists") {
    const placed = new Set([...state.placed, ...listed(event.lists)]);
    const candidates = candidatesOf(event.lists, placed);
    const open = event.lists.workspaces.map(({ workspace }) => workspace.id).join();
    const reopened = state.open !== null && open !== state.open;
    const shown = new Map(
      [...state.shown].flatMap(([id, held]) =>
        candidates.has(id) ? [[id, reopened ? { stale: true } : held] as const] : [],
      ),
    );
    return moved(
      { ...state, lists: event.lists, placed, shown, open },
      withShown(event.lists, shown),
    );
  }
  const placed = new Set(state.placed);
  const shown = new Map(state.shown);
  const asking = new Set(state.asking);
  if (event._tag === "Closed") {
    for (const session of event.sessions) {
      placed.add(session);
      shown.delete(session);
    }
  } else {
    const candidates = state.lists === null ? new Set() : candidatesOf(state.lists, placed);
    for (const { session, verdict } of event.answers) {
      asking.delete(session);
      if (verdict === "placed") {
        placed.add(session);
        shown.delete(session);
      } else if (verdict === "unplaced" && candidates.has(session)) {
        shown.set(session, { stale: false });
      }
    }
  }
  const next = { ...state, placed, shown, asking };
  return moved(next, changedFrom(shown, next));
};

// A session that pico lists may be a child that pico/sessions is still spawning: it answers null for the
// workspace and the parent until it records the parent. A second later it has, and the list of archived
// workspaces has normally come.
const waitMillis = 1000;
const askedAtOnce = 16;
const groupedWithin = "30 millis";

const verdictOf = (daemon: typeof Daemon.Service, session: SessionId) =>
  Effect.all(
    [
      Effect.result(daemon.call(WorkspacesApi.actions.of, { session })),
      Effect.result(daemon.call(SessionsApi.actions.parent, { session })),
    ],
    { concurrency: 2 },
  ).pipe(
    Effect.map(([workspace, parent]): Verdict => {
      if (Result.isFailure(workspace) || Result.isFailure(parent)) return "unknown";
      return workspace.success === null && parent.success === null ? "unplaced" : "placed";
    }),
  );

export const withUnplaced =
  (daemon: typeof Daemon.Service, saved: ReadonlyArray<SessionId> | undefined) =>
  <E, R>(lists: Stream.Stream<SessionLists, E, R>): Stream.Stream<SessionLists, E, R> =>
    Stream.unwrap(
      Effect.gen(function* () {
        const scope = yield* Effect.scope;
        const queue = yield* Queue.unbounded<Answer>();
        const permits = yield* Semaphore.make(askedAtOnce);
        const closed = yield* Ref.make<ReadonlySet<SessionId>>(new Set());
        const closedEvents = closedWorkspaces(daemon).pipe(
          Stream.flatMap((each) =>
            each === null
              ? Stream.empty
              : Stream.fromEffect(
                  Effect.gen(function* () {
                    const sessions = each.flatMap((workspace) => workspace.sessions);
                    yield* Ref.set(closed, new Set(sessions));
                    return { _tag: "Closed", sessions } as const;
                  }),
                ),
          ),
        );
        const ask = (session: SessionId) =>
          Effect.gen(function* () {
            yield* Effect.sleep(waitMillis);
            if ((yield* Ref.get(closed)).has(session)) return;
            const verdict = yield* permits.withPermits(1)(verdictOf(daemon, session));
            yield* Queue.offer(queue, { session, verdict });
          });
        const events = Stream.mergeAll(
          [
            Stream.map(lists, (value): Event => ({ _tag: "Lists", lists: value })),
            closedEvents,
            Stream.fromQueue(queue).pipe(
              Stream.groupedWithin(64, groupedWithin),
              Stream.map((answers): Event => ({ _tag: "Answers", answers })),
            ),
          ],
          { concurrency: "unbounded" },
        );
        return events.pipe(
          Stream.mapAccumEffect(
            () => confirmFrom(saved ?? []),
            (state, event) => {
              const next = confirmStep(state, event);
              return Effect.as(
                Effect.forEach(next.asks, (each) => Effect.forkIn(ask(each), scope), {
                  discard: true,
                }),
                [next.state, next.value === null ? [] : [next.value]] as const,
              );
            },
          ),
        );
      }),
    );
