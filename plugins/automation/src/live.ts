import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import type * as Reactivity from "effect/reactivity/Reactivity";
import * as Stream from "effect/Stream";

export interface Round<S, A> {
  readonly items: ReadonlyArray<A>;
  readonly state: S;
  readonly again?: boolean;
}

// A key is registered before the read it belongs to, so that no write is missed in between.
export const live = <S, A>(
  ends: Reactivity.Reactivity,
  initial: S,
  keysOf: (state: S) => ReadonlyArray<string>,
  read: (state: S) => Effect.Effect<Round<S, A>>,
) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const woken = yield* Queue.sliding<void>(1);
      let listening: { readonly key: string; readonly stop: () => void } | undefined;
      const listenTo = (keys: ReadonlyArray<string>) => {
        const key = JSON.stringify(keys);
        if (listening?.key === key) return false;
        listening?.stop();
        listening = {
          key,
          stop: ends.registerUnsafe(keys, () => Queue.offerUnsafe(woken, undefined)),
        };
        return true;
      };
      yield* Effect.addFinalizer(() => Effect.sync(() => listening?.stop()));
      return Stream.paginate({ state: initial, wait: false }, ({ state, wait }) =>
        Effect.gen(function* () {
          if (wait) yield* Queue.take(woken);
          listenTo(keysOf(state));
          const round = yield* read(state);
          const moved = listenTo(keysOf(round.state));
          return [
            round.items,
            Option.some({ state: round.state, wait: round.again !== true && !moved }),
          ] as const;
        }),
      );
    }),
  );

export const watched = <A>(
  ends: Reactivity.Reactivity,
  keysOf: (answer: A | undefined) => ReadonlyArray<string>,
  read: Effect.Effect<A>,
) =>
  live<A | undefined, A>(ends, undefined, keysOf, (before) =>
    Effect.map(read, (answer) => ({
      items: before !== undefined && Equal.equals(before, answer) ? [] : [answer],
      state: answer,
    })),
  );
