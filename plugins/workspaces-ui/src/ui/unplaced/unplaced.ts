import * as Deferred from "effect/Deferred";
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
  // Whether the session had a title when the answer was asked for.
  readonly titled: boolean;
}

interface Ask {
  readonly session: SessionId;
  readonly titled: boolean;
}

interface Shown {
  readonly titled: boolean;
  // False for a session kept from a saved list or from before the open workspaces changed, which is asked
  // again and shown meanwhile.
  readonly fresh: boolean;
}

// What pico said about the sessions that no open workspace lists and that are not children. A session in
// `placed` opened in a workspace or is a child, which never change. A session in `shown` opened in no workspace
// and has no parent when it was asked.
interface Confirm {
  readonly lists: SessionLists | null;
  readonly placed: ReadonlySet<SessionId>;
  readonly shown: ReadonlyMap<SessionId, Shown>;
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
  shown: new Map((saved ?? []).map((id) => [id, { titled: true, fresh: false }])),
  asking: new Set(),
  open: null,
});

const candidatesOf = ({ workspaces, children, titles }: SessionLists) => {
  const taken = new Set([
    ...workspaces.flatMap(({ sessions }) => sessions),
    ...children.map(({ child }) => child),
  ]);
  return new Map(
    titles.flatMap(({ session, title }) => (taken.has(session) ? [] : [[session, title] as const])),
  );
};

const withShown = (lists: SessionLists, shown: Confirm["shown"]): SessionLists => ({
  ...lists,
  unplaced: [...shown.keys()],
});

// One step of the confirmation: the asks to start and the lists to show, when they changed. Nothing is shown
// for a session until pico has answered for it, and no answer is final for a session without a title.
const confirmStep = (
  state: Confirm,
  event: Event,
): {
  readonly state: Confirm;
  readonly asks: ReadonlyArray<Ask>;
  readonly value: SessionLists | null;
} => {
  if (event._tag === "Lists") {
    const candidates = candidatesOf(event.lists);
    const open = event.lists.workspaces.map(({ workspace }) => workspace.id).join();
    const reopened = state.open !== null && open !== state.open;
    const shown = new Map(
      [...state.shown].flatMap(([id, held]) =>
        candidates.has(id) ? [[id, reopened ? { ...held, fresh: false } : held] as const] : [],
      ),
    );
    const asks = [...candidates].flatMap(([session, title]): ReadonlyArray<Ask> => {
      const held = shown.get(session);
      const due =
        held === undefined
          ? !state.placed.has(session)
          : !held.fresh || (!held.titled && title !== null);
      return due && !state.asking.has(session) ? [{ session, titled: title !== null }] : [];
    });
    return {
      state: {
        ...state,
        lists: event.lists,
        shown,
        open,
        asking: new Set([...state.asking, ...asks.map(({ session }) => session)]),
      },
      asks,
      value: withShown(event.lists, shown),
    };
  }
  if (event._tag === "Closed") {
    const shown = new Map(state.shown);
    for (const session of event.sessions) shown.delete(session);
    const changed = shown.size !== state.shown.size;
    return {
      state: { ...state, placed: new Set([...state.placed, ...event.sessions]), shown },
      asks: [],
      value: state.lists === null || !changed ? null : withShown(state.lists, shown),
    };
  }
  const candidates = state.lists === null ? new Map() : candidatesOf(state.lists);
  const placed = new Set(state.placed);
  const shown = new Map(state.shown);
  const asking = new Set(state.asking);
  for (const { session, verdict, titled } of event.answers) {
    asking.delete(session);
    if (verdict === "placed") {
      placed.add(session);
      shown.delete(session);
    } else if (verdict === "unplaced" && candidates.has(session) && !placed.has(session)) {
      shown.set(session, { titled, fresh: true });
    }
  }
  const changed =
    shown.size !== state.shown.size || [...shown.keys()].some((id) => !state.shown.has(id));
  return {
    state: { ...state, placed, shown, asking },
    asks: [],
    value: state.lists === null || !changed ? null : withShown(state.lists, shown),
  };
};

// A session that has no title yet may be a child that pico/sessions is still spawning: pico lists it before it
// records the parent, and then answers null for its workspace and its parent. The second answer comes after this.
const graceMillis = 1000;
const askedAtOnce = 16;
// The sessions of archived workspaces are placed, and one list of them says so for all, so a window asks about them
// only when that list has not come after this long.
const closedWithin = "500 millis";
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

// The lists with `unplaced`: the sessions pico answered for, one session at a time, as in no workspace and not a
// child. The lists come at once, and the answers join them in groups.
export const withUnplaced =
  (daemon: typeof Daemon.Service, saved: ReadonlyArray<SessionId> | undefined) =>
  <E, R>(lists: Stream.Stream<SessionLists, E, R>): Stream.Stream<SessionLists, E, R> =>
    Stream.unwrap(
      Effect.gen(function* () {
        const scope = yield* Effect.scope;
        const queue = yield* Queue.unbounded<Answer>();
        const permits = yield* Semaphore.make(askedAtOnce);
        const closed = yield* Ref.make<ReadonlySet<SessionId>>(new Set());
        const closedKnown = yield* Deferred.make<void>();
        const closedEvents = closedWorkspaces(daemon).pipe(
          Stream.flatMap((each) =>
            each === null
              ? Stream.empty
              : Stream.fromEffect(
                  Effect.gen(function* () {
                    const sessions = each.flatMap((workspace) => workspace.sessions);
                    yield* Ref.set(closed, new Set(sessions));
                    yield* Deferred.succeed(closedKnown, undefined);
                    return { _tag: "Closed", sessions } as const;
                  }),
                ),
          ),
        );
        const wanted = yield* Ref.make<ReadonlySet<SessionId>>(new Set());
        const verdict = (session: SessionId) => permits.withPermits(1)(verdictOf(daemon, session));
        const stillAsked = (session: SessionId) =>
          Effect.zipWith(
            Ref.get(wanted),
            Ref.get(closed),
            (asked, done) => asked.has(session) && !done.has(session),
          );
        // The wait holds a permit, so a failing pico is retried at most `askedAtOnce` sessions a second.
        const retry = (session: SessionId) =>
          permits.withPermits(1)(
            Effect.andThen(
              Effect.sleep(graceMillis),
              Effect.flatMap(stillAsked(session), (asked) =>
                asked ? verdictOf(daemon, session) : Effect.succeed<Verdict>("unknown"),
              ),
            ),
          );
        const ask = ({ session, titled }: Ask) =>
          Effect.gen(function* () {
            yield* Effect.timeoutOption(Deferred.await(closedKnown), closedWithin);
            if ((yield* Ref.get(closed)).has(session)) return;
            const first = yield* verdict(session);
            let final =
              first === "unplaced" && !titled
                ? yield* Effect.andThen(Effect.sleep(graceMillis), verdict(session))
                : first;
            while (final === "unknown" && (yield* stillAsked(session)))
              final = yield* retry(session);
            yield* Queue.offer(queue, { session, verdict: final, titled });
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
            () => confirmFrom(saved),
            (state, event) => {
              const next = confirmStep(state, event);
              return Effect.as(
                Effect.andThen(
                  next.state.lists === null
                    ? Effect.void
                    : Ref.set(wanted, new Set(candidatesOf(next.state.lists).keys())),
                  Effect.forEach(next.asks, (each) => Effect.forkIn(ask(each), scope), {
                    discard: true,
                  }),
                ),
                [next.state, next.value === null ? [] : [next.value]] as const,
              );
            },
          ),
        );
      }),
    );
