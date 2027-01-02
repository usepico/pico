import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RcMap from "effect/RcMap";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { treeOf } from "@usepico/rewind/api";
import type { Entry, SessionId } from "@usepico/transcript/api";
import { Drafts, headOf } from "../drafts.ts";
import { Entries, type EntriesFailed } from "../entries.ts";
import {
  conversationWindow,
  type Heir,
  type Held,
  heldOf,
  type Line,
  lineFor,
  Lines,
  View,
  viewHolding,
  type Window,
} from "../lines.ts";

const nothingHeld: Held = { edits: [], unsent: [] };

interface State {
  readonly entries: ReadonlyArray<Entry> | null;
  readonly held: Held;
  readonly window: Window;
}

type Change =
  | { readonly _tag: "Entries"; readonly entries: ReadonlyArray<Entry> }
  | { readonly _tag: "Held"; readonly held: Held }
  | { readonly _tag: "Window"; readonly window: Window };

const next = (state: State, change: Change): State =>
  change._tag === "Entries"
    ? { ...state, entries: change.entries }
    : change._tag === "Held"
      ? { ...state, held: change.held }
      : { ...state, window: change.window };

// The window's view of each session lives here, in memory: a reopened window shows the conversation.
export const LinesLive = Layer.effect(
  Lines,
  Effect.gen(function* () {
    const entries = yield* Entries;
    const drafts = yield* Drafts;
    const latest = new Map<SessionId, Line>();
    const held = new Map<SessionId, ReadonlyArray<Entry>>();
    const windows = new Map<SessionId, SubscriptionRef.SubscriptionRef<Window>>();
    const windowOf = (session: SessionId) => {
      const known = windows.get(session);
      if (known !== undefined) return Effect.succeed(known);
      return Effect.map(SubscriptionRef.make(conversationWindow), (made) => {
        windows.set(session, made);
        return made;
      });
    };

    // One computation of the line for each session, shared by every reader of it and kept a moment after
    // the last one leaves, so a row that remounts does not compute it again.
    const shared = yield* RcMap.make({
      idleTimeToLive: "1 second",
      lookup: (session: SessionId) =>
        Effect.flatMap(windowOf(session), (window) =>
          Stream.share(
            Stream.merge(
              Stream.merge(
                entries.of(session).pipe(
                  Stream.map((held): Change => ({
                    _tag: "Entries",
                    entries: held,
                  })),
                ),
                drafts.all.pipe(
                  Stream.map((all): Change => {
                    const head = headOf(all, session);
                    const draft = all.find((each) => each.session === head);
                    return {
                      _tag: "Held",
                      held: draft === undefined ? nothingHeld : heldOf(draft),
                    };
                  }),
                  Stream.changesWith((a, b) => JSON.stringify(a) === JSON.stringify(b)),
                ),
              ),
              SubscriptionRef.changes(window).pipe(
                Stream.map((now): Change => ({ _tag: "Window", window: now })),
              ),
            ).pipe(
              Stream.scan(
                (): State => ({
                  entries: null,
                  held: nothingHeld,
                  window: conversationWindow,
                }),
                next,
              ),
              Stream.filter((state) => state.entries !== null),
              Stream.changesWith(
                (a, b) =>
                  a.entries === b.entries &&
                  a.window === b.window &&
                  JSON.stringify(a.held) === JSON.stringify(b.held),
              ),
              Stream.map(({ entries: all, held: draft, window: now }) => {
                held.set(session, all ?? []);
                return lineFor(all ?? [], draft, now);
              }),
              Stream.tap((line) => Effect.sync(() => void latest.set(session, line))),
            ),
            { capacity: 16, replay: 1 },
          ),
        ),
    });

    const of = (session: SessionId): Stream.Stream<Line, EntriesFailed> =>
      Stream.unwrap(RcMap.get(shared, session));

    const turn = (session: SessionId, view: View, heir?: Heir) =>
      Effect.flatMap(windowOf(session), (window) =>
        SubscriptionRef.set(window, { view, sent: null, heir: heir ?? null }),
      );

    return Lines.of({
      of,
      now: (session) =>
        Effect.sync(() => latest.get(session) ?? lineFor([], nothingHeld, conversationWindow)),
      before: (session, from) => Effect.sync(() => treeOf(held.get(session) ?? []).before(from)),
      reveal: (session, seq) =>
        Effect.gen(function* () {
          const shown = latest.get(session);
          if (shown?.entries.some((entry) => entry.seq === seq)) return;
          const view = viewHolding(held.get(session) ?? [], seq);
          if (view !== null) yield* turn(session, view);
        }),
      turn,
      sent: (session, id) =>
        Effect.flatMap(windowOf(session), (window) =>
          SubscriptionRef.update(window, (now) => ({ ...now, sent: id })),
        ),
    });
  }),
);

// Gives a test's layers the lines of a window, over the Entries and Drafts they hold.
export const withLines = <A, E, R>(services: Layer.Layer<A, E, R>) =>
  Layer.provideMerge(LinesLive, services);
