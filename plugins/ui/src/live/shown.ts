import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import type { SessionId } from "@usepico/transcript/api";
import { type Line, Lines } from "../lines.ts";

// The line each session shows in this window, set by LinesLive in the task that changed what it is made
// from. A component reads it through an Atom, so what a press changes is drawn in the press's own task.
export const shownLines = Atom.make<ReadonlyMap<SessionId, Line>>(new Map()).pipe(Atom.keepAlive);

// The line of a session, undefined while no reader holds it.
export const lineAtom = Atom.family((session: SessionId) =>
  Atom.make((get) => get(shownLines).get(session)),
);

// Gives back the value it gave for the key before when the new one is the same data, so that a reader of
// a small part of the line draws again only when that part changes.
export const steady = <A>() => {
  const kept = new Map<string, A>();
  return (key: string, next: A): A => {
    const before = kept.get(key);
    if (before !== undefined && JSON.stringify(before) === JSON.stringify(next)) return before;
    kept.set(key, next);
    return next;
  };
};

// Has the window keep the lines in the registry that the components of the plugin it is provided to read in.
export const readingLines = Layer.effectDiscard(
  Effect.gen(function* () {
    const lines = yield* Lines;
    yield* lines.attach(yield* AtomRegistry.AtomRegistry);
  }),
);
