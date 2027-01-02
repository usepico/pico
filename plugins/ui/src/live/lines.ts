import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RcMap from "effect/RcMap";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { lineOf, treeOf } from "@usepico/rewind/api";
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
import { shownLines } from "./shown.ts";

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

// A change of the entries or the draft ends the announcement of the turn before it.
const calm = (window: Window): Window =>
  window.announce ? { ...window, announce: false } : window;

const next = (state: State, change: Change): State =>
  change._tag === "Entries"
    ? { ...state, entries: change.entries, window: calm(state.window) }
    : change._tag === "Held"
      ? { ...state, held: change.held, window: calm(state.window) }
      : { ...state, window: change.window };

// The window's view of each session lives here, in memory: a reopened window shows the conversation.
export const LinesLive = Layer.effect(
  Lines,
  Effect.gen(function* () {
    const entries = yield* Entries;
    const drafts = yield* Drafts;
    const registries = new Set<AtomRegistry.AtomRegistry>();
    const current = new Map<SessionId, Line>();
    const latest = new Map<SessionId, Line>();
    const held = new Map<SessionId, ReadonlyArray<Entry>>();
    const windows = new Map<SessionId, SubscriptionRef.SubscriptionRef<Window>>();
    // The window as the last turn left it, which the stream of a line may not have reached yet.
    const turned = new Map<SessionId, Window>();
    const publish = (session: SessionId, line: Line | undefined) => {
      if (line === undefined) current.delete(session);
      else current.set(session, line);
      for (const registry of registries) registry.set(shownLines, new Map(current));
    };
    // A turn, or the message a window sent, changes the line in the task that made it: the line is cut
    // again from the entries the window holds and the draft as it is now.
    const refresh = (session: SessionId) =>
      Effect.gen(function* () {
        const all = held.get(session);
        const window = turned.get(session);
        if (all === undefined || window === undefined) return;
        const line = lineFor(all, heldOf(yield* drafts.of(session)), window);
        latest.set(session, line);
        publish(session, line);
      });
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
        Effect.gen(function* () {
          // What a session's line was made from lives as long as the line is shared. The window's view stays.
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              latest.delete(session);
              held.delete(session);
              publish(session, undefined);
            }),
          );
          const window = yield* windowOf(session);
          turned.set(session, yield* SubscriptionRef.get(window));
          // The scan starts from the view and the draft as they are, so that the first line is the one the
          // window shows and not the conversation before the stored view.
          const start: State = {
            entries: null,
            held: heldOf(yield* drafts.of(session)),
            window: yield* SubscriptionRef.get(window),
          };
          return yield* Stream.share(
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
              Stream.scan(() => start, next),
              Stream.filter((state) => state.entries !== null),
              Stream.changesWith(
                (a, b) =>
                  a.entries === b.entries &&
                  a.window === b.window &&
                  JSON.stringify(a.held) === JSON.stringify(b.held),
              ),
              Stream.map(({ entries: all, held: draft, window: now }) => {
                held.set(session, all ?? []);
                const line = lineFor(all ?? [], draft, now);
                // A line cut before the last turn reached the stream is not the line on screen.
                const last = turned.get(session);
                if (
                  last === undefined ||
                  (last.view === now.view && last.sent === now.sent && last.heir === now.heir)
                ) {
                  latest.set(session, line);
                  publish(session, line);
                }
                return line;
              }),
            ),
            { capacity: 16, replay: 1 },
          );
        }),
    });

    const of = (session: SessionId): Stream.Stream<Line, EntriesFailed> =>
      Stream.unwrap(RcMap.get(shared, session));

    // A version the conversation holds is stored as the conversation, so the window goes on following the
    // later sends.
    const stored = (session: SessionId, view: View): View =>
      view._tag === "Version" &&
      lineOf(held.get(session) ?? []).some((entry) => entry.seq === view.input)
        ? View.Conversation()
        : view;

    const turn = (session: SessionId, view: View, heir?: Heir) =>
      Effect.flatMap(windowOf(session), (window) => {
        const now: Window = {
          view: stored(session, view),
          sent: null,
          heir: heir ?? null,
          announce: true,
        };
        turned.set(session, now);
        return Effect.andThen(SubscriptionRef.set(window, now), refresh(session));
      });

    return Lines.of({
      of,
      now: (session) =>
        Effect.sync(() => latest.get(session) ?? lineFor([], nothingHeld, conversationWindow)),
      attach: (registry) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            registries.add(registry);
            registry.set(shownLines, new Map(current));
          }),
          () => Effect.sync(() => void registries.delete(registry)),
        ),
      entries: (session) => Effect.sync(() => held.get(session) ?? []),
      before: (session, from) => Effect.sync(() => treeOf(held.get(session) ?? []).before(from)),
      // Reading keeps the session's line shared, and so its entries held, until they hold the seq.
      reveal: (session, seq) =>
        Effect.scoped(
          Effect.gen(function* () {
            const line = yield* RcMap.get(shared, session);
            yield* Stream.runHead(
              line.pipe(
                Stream.filter(() => held.get(session)?.some((e) => e.seq === seq) === true),
              ),
            );
            if (latest.get(session)?.entries.some((entry) => entry.seq === seq)) return false;
            const view = viewHolding(held.get(session) ?? [], seq);
            if (view === null) return false;
            yield* turn(session, view);
            return true;
          }),
        ).pipe(Effect.orElseSucceed(() => false)),
      turn,
      sent: (session, id) =>
        Effect.flatMap(windowOf(session), (window) =>
          Effect.andThen(
            SubscriptionRef.updateAndGet(window, (now) => calm({ ...now, sent: id })).pipe(
              Effect.tap((now) => Effect.sync(() => void turned.set(session, now))),
            ),
            refresh(session),
          ),
        ),
    });
  }),
);

// Gives a test's layers the lines of a window, over the Entries and Drafts they hold.
export const withLines = <A, E, R>(services: Layer.Layer<A, E, R>) =>
  Layer.provideMerge(LinesLive, services);
