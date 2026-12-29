import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { Holding, dropOlder } from "./holding.ts";
import { Run, runs } from "./run.ts";
import { heldKey } from "./search.ts";

const held = (type: string, seq: number, id: string) =>
  [
    heldKey(seq, id),
    { type, seq, label: id, item: { id, label: id, run: Effect.succeed(null) } },
  ] as const;

describe("what a box keeps to run", () => {
  it("drops the rows of an answer that a later answer of the same group replaced", () => {
    const map = new Map([
      held("a", 1, "x"),
      held("a", 2, "x"),
      held("b", 1, "y"),
      held("a", 3, "x"),
    ]);
    dropOlder(map, [
      { type: "a", seq: 2 },
      { type: "a", seq: 3 },
    ]);
    expect([...map.keys()].sort()).toStrictEqual([heldKey(1, "y"), heldKey(3, "x")].sort());
  });

  it.effect("keeps nothing once a choice, or none, has been run", () =>
    Effect.gen(function* () {
      const context = yield* Layer.build(runs);
      const { runs: map } = Context.get(context, Holding);
      const run = Context.get(context, Run) as unknown as (args: {
        seq: number;
        id: string;
      }) => Effect.Effect<unknown>;
      map.set(...held("a", 1, "x"));
      map.set(...held("b", 1, "y"));
      yield* run({ seq: 1, id: "x" });
      expect(map.size).toBe(0);
    }).pipe(Effect.scoped),
  );
});
