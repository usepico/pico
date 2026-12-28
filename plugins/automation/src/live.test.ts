import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { type Client, nth } from "../test/pico.ts";
import { picoWith } from "../test/slot-line.ts";

const save = (client: Pick<Client, "call">, set: Record<string, number | Record<string, number>>) =>
  Effect.map(client.call("pico/settings/save", { set, reset: [] }), (outcome) => outcome);

const states = (client: Client) =>
  Effect.forEach([1, 2, 3, 4], (n) =>
    Effect.map(client.execution(nth(n)), (found) => found.slots[0]?.state ?? "left"),
  );

describe("the settings while pico runs", () => {
  it.effect("groups: raised lets waiting executions in at once, lowered takes none away", () =>
    Effect.gen(function* () {
      const client = yield* picoWith({ groups: { G2: 1 } });
      yield* client.line("G2", [["a"], ["b"], ["c"], ["d"]]);
      yield* client.quiet;
      expect(yield* states(client)).toEqual(["held", "waiting", "waiting", "waiting"]);

      expect(yield* save(client, { "pico/automation/groups": { G2: 3 } })).toMatchObject({
        _tag: "Success",
        output: { _tag: "Saved" },
      });
      yield* client.quiet;
      expect(yield* states(client)).toEqual(["held", "held", "held", "waiting"]);

      yield* save(client, { "pico/automation/groups": { G2: 1 } });
      yield* client.quiet;
      expect(yield* states(client)).toEqual(["held", "held", "held", "waiting"]);

      yield* client.release("work-a");
      yield* client.ended(nth(1));
      yield* client.quiet;
      expect(yield* states(client)).toEqual(["left", "held", "held", "waiting"]);
    }).pipe(Effect.scoped),
  );

  it.effect("groups: refuses a size that is not a whole number of one or more", () =>
    Effect.gen(function* () {
      const client = yield* picoWith();
      for (const size of [0, -1, 1.5])
        expect(yield* save(client, { "pico/automation/groups": { G: size } })).toMatchObject({
          output: { _tag: "Refused", problems: [{ key: "pico/automation/groups", path: ["G"] }] },
        });
      expect(yield* save(client, { "pico/automation/groups": { G: 2 } })).toMatchObject({
        output: { _tag: "Saved" },
      });
    }).pipe(Effect.scoped),
  );
});
