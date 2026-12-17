import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, Hooks, Plugin, type Stage } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import type { Seq } from "@usepico/transcript/api";
import {
  call,
  create,
  fable,
  messages,
  replyWith,
  rewindTo,
  S1,
  said,
  type Session,
  text,
  untilRunEnds,
  user,
  withSession,
} from "../test/rewind.ts";

// A plugin whose name sorts before pico/rewind, which records the seqs of the entries of each
// request it sees at stage.
const spyAt = (stage: Stage, seen: Array<ReadonlyArray<Seq>>) =>
  Plugin.define(Plugin.api("acme/spy", {}), {
    requires: [LoopApi],
    setup: () =>
      Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.sync(() => {
            seen.push(request.entries.map(({ seq }) => seq));
            return request;
          }),
        { stage },
      ),
  });

describe("a request handler of a plugin whose name sorts before pico/rewind", () => {
  for (const stage of ["extend", "filter"] as const)
    it.effect(`sees no rewound entry in ${stage}`, () =>
      Effect.gen(function* () {
        const seen: Array<ReadonlyArray<Seq>> = [];
        const { value } = yield* withSession(
          ({ answer, send }) =>
            Effect.gen(function* () {
              yield* create;
              const a = yield* send(1, "A");
              yield* answer(text("a"));
              yield* untilRunEnds(S1, 1);
              const b = yield* send(2, "B");
              yield* answer(text("b"));
              yield* untilRunEnds(S1, 2);
              const rewound = yield* rewindTo(b);
              const c = yield* send(3, "C");
              yield* answer(text("c"));
              yield* untilRunEnds(S1, 3);
              return { a, b, rewound, c };
            }),
          { plugins: [["spy", spyAt(stage, seen)]] },
        );
        // The model entry is seq 1, A's run is 3 to 5, B's run 7 to 9, and C's run-start 12.
        expect(value).toStrictEqual({ a: 2, b: 6, rewound: { _tag: "Rewound", seq: 10 }, c: 11 });
        expect(seen.at(-1)).toStrictEqual([1, 2, 3, 4, 5, 10, 11, 12]);
      }).pipe(Effect.scoped),
    );
});

const looking = replyWith([{ type: "text", text: "looking" }, call("c1")]);
const lookingSaid = {
  role: "assistant",
  model: fable,
  parts: [
    { type: "text", text: "looking" },
    { type: "call", id: "c1", name: "lpstat", input: {} },
  ],
};
const ok = { role: "result", call: "c1", failed: false, parts: [{ type: "text", text: "ok" }] };

describe("the messages of a rewound session", () => {
  it.effect("leave out the rewound run, and with pico/prune on fold the Done run before it", () =>
    Effect.gen(function* () {
      const script = ({ answer, send }: Session) =>
        Effect.gen(function* () {
          yield* create;
          yield* send(1, "A");
          yield* answer(looking);
          yield* answer(text("a"));
          yield* untilRunEnds(S1, 1);
          const b = yield* send(2, "B");
          yield* answer(text("b"));
          yield* untilRunEnds(S1, 2);
          yield* rewindTo(b);
          yield* send(3, "C");
          yield* answer(text("c"));
          yield* untilRunEnds(S1, 3);
        });
      const off = yield* withSession(script);
      const on = yield* withSession(script, { withPrune: true });
      expect(messages(off.seen).at(-1)).toStrictEqual([
        user("A"),
        lookingSaid,
        ok,
        said("a"),
        user("C"),
      ]);
      expect(messages(on.seen).at(-1)).toStrictEqual([user("A"), said("a"), user("C")]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "with pico/prune on keep whole an interrupted run that no Done run the model sees follows, though a rewound run after it ended Done",
    () =>
      Effect.gen(function* () {
        const { seen } = yield* withSession(
          ({ answer, next, send }) =>
            Effect.gen(function* () {
              yield* create;
              yield* send(1, "A");
              yield* answer(looking);
              yield* next;
              yield* Actions.call(LoopApi.actions.interrupt, { session: S1 });
              yield* untilRunEnds(S1, 1);
              const b = yield* send(2, "B");
              yield* answer(text("b"));
              yield* untilRunEnds(S1, 2);
              yield* rewindTo(b);
              yield* send(3, "C");
              yield* answer(text("c"));
              yield* untilRunEnds(S1, 3);
            }),
          { withPrune: true },
        );
        expect(messages(seen).at(-1)).toStrictEqual([user("A"), lookingSaid, ok, user("C")]);
      }).pipe(Effect.scoped),
  );
});
