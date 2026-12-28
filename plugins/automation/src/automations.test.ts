import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { always } from "../test/acme.ts";
import { type PicoOptions, world } from "../test/pico.ts";

const listed = (options: PicoOptions) =>
  Effect.gen(function* () {
    const { pico, quiet } = yield* world();
    const client = yield* pico(options);
    yield* quiet;
    return yield* client.automations;
  }).pipe(Effect.scoped);

const string = { type: "string" };

describe("pico/automation/automations", () => {
  it.effect(
    "answers each automation with its description, the JSON Schema of its payload and its crons, and leaves out a refused registration",
    () =>
      Effect.gen(function* () {
        const nightly = { expression: "0 3 * * *", payload: () => ({ repo: "pico" }) };
        const all = yield* listed({ crons: always(nightly), twice: true });
        const named = (name: string) => all.filter((each) => each.name === name);
        expect(named("acme/ci/check")).toEqual([
          {
            name: "acme/ci/check",
            description: "Checks a repo's head and runs its tests.",
            payload: expect.objectContaining({
              type: "object",
              properties: { repo: string },
              required: ["repo"],
            }),
            crons: ["0 3 * * *"],
            cronsOn: true,
          },
        ]);
        expect(named("acme/tests/run")).toMatchObject([
          { description: "Runs the tests of a commit.", crons: [], cronsOn: true },
        ]);
      }),
  );

  it.effect("carries the schemas that a payload's schema refers to", () =>
    Effect.gen(function* () {
      const nap = (yield* listed({})).find(({ name }) => name === "acme/ci/nap");
      expect(nap?.payload).toMatchObject({
        properties: { seconds: { $ref: "#/$defs/Seconds" } },
        $defs: { Seconds: { type: "integer" } },
      });
    }),
  );

  it.effect("answers an empty list when no plugin registers one", () =>
    Effect.gen(function* () {
      expect(yield* listed({ off: ["ci", "tests"] })).toEqual([]);
    }),
  );
});
