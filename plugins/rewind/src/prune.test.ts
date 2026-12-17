import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  call,
  create,
  messages,
  replyWith,
  rewindTo,
  S1,
  said,
  text,
  untilRunEnds,
  user,
  withSession,
  writeText,
} from "../test/rewind.ts";

describe("a rewound session with pico/prune on", () => {
  it.effect(
    "leaves the hidden range out after a later run ends Done, and pico/prune folds the runs it keeps as usual",
    () =>
      Effect.gen(function* () {
        const { value, seen } = yield* withSession(
          ({ answer, index, send }) =>
            Effect.gen(function* () {
              yield* writeText(index, "- src/a.ts — where? here\n");
              yield* create;
              yield* send(1, "A");
              yield* answer(replyWith([call("c1")]));
              yield* answer(text("a"));
              yield* untilRunEnds(S1, 1);
              const b = yield* send(2, "B");
              yield* answer(text("b"));
              yield* untilRunEnds(S1, 2);
              yield* rewindTo(b);
              yield* send(3, "C");
              yield* answer(replyWith([call("c3")]));
              yield* answer(text("c"));
              yield* untilRunEnds(S1, 3);
              yield* send(4, "D");
              yield* answer(text("d"));
              yield* untilRunEnds(S1, 4);
              return index;
            }),
          { withPrune: true },
        );
        expect(messages(seen).at(-1)).toStrictEqual([
          user("A"),
          said("a"),
          user("C"),
          said("c"),
          user("D"),
          user(`[from pico/prune]\n${value}\n- src/a.ts — where? here`),
        ]);
      }).pipe(Effect.scoped),
  );
});
