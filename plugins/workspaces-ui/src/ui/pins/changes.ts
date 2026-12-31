import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import type { SessionId } from "@usepico/transcript/api";

// A pin or an unpin this window's user asked for. It stays from the click until a list of groups made from pins
// that have it, or until the call fails, so that the answer and the list may come in either order. Once pico has
// answered, it ends `staleAfter` later at the latest: a pin undone elsewhere before any list showed it must not
// make a later pin of that session from another device move under the pointer.
export interface Change {
  readonly id: number;
  readonly session: SessionId;
  readonly pinned: boolean;
  readonly until: number;
}

const staleAfter = 10_000;

interface Asked {
  readonly next: number;
  readonly all: ReadonlyArray<Change>;
}

// Every tree of the window reads the same changes, as the action is the window's and not a tree's.
export class Changes extends Context.Service<Changes, Ref.Ref<Asked>>()(
  "pico/workspaces-ui/Changes",
) {
  static readonly layer = Layer.effect(Changes, Ref.make<Asked>({ next: 0, all: [] }));
}

export const asked = (state: Ref.Ref<Asked>, session: SessionId, pinned: boolean) =>
  Ref.modify(state, ({ next, all }) => {
    const change = { id: next, session, pinned, until: Infinity };
    return [change, { next: next + 1, all: [...all, change] }] as const;
  });

export const answered = (state: Ref.Ref<Asked>, id: number, now: number) =>
  Ref.update(state, ({ next, all }) => ({
    next,
    all: all.map((change) => (change.id === id ? { ...change, until: now + staleAfter } : change)),
  }));

export const settle = (state: Ref.Ref<Asked>, done: ReadonlySet<number>) =>
  done.size === 0
    ? Effect.void
    : Ref.update(state, ({ next, all }) => ({ next, all: all.filter(({ id }) => !done.has(id)) }));

// The changes the pins already show: their sessions have moved, and the changes are over.
export const arrived = (
  all: ReadonlyArray<Change>,
  pins: ReadonlyArray<SessionId>,
  now: number,
) => {
  const pinned = new Set(pins);
  const live = all.filter(({ until }) => until > now);
  const shown = live.filter(({ session, pinned: wanted }) => pinned.has(session) === wanted);
  return {
    moved: [...new Set(shown.map(({ session }) => session))],
    done: new Set([...shown, ...all.filter(({ until }) => until <= now)].map(({ id }) => id)),
  };
};
