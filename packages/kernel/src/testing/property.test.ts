import { afterEach, describe, expect, it, vi } from "vitest";
import * as Arbitrary from "effect/Arbitrary";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { property, withRerunHint } from "./index.ts";

const options = { runs: 3, dailyRuns: 5, size: 10 };
const number = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 }));

const check = (
  env: { readonly seed?: string; readonly replay?: string },
  fails: (n: number) => boolean = () => false,
) => {
  vi.stubEnv("PICO_PROPERTY_SEED", env.seed ?? "");
  vi.stubEnv("PICO_PROPERTY_REPLAY", env.replay ?? "");
  const seen: Array<number> = [];
  return Effect.runPromise(
    // @effect-diagnostics-next-line unstableApiUsage:off -- the property options are checked by the same API as it.prop
    Arbitrary.checkEffect(
      // @effect-diagnostics-next-line unstableApiUsage:off -- same
      Arbitrary.schema(number),
      (n) => {
        seen.push(n);
        return Effect.succeed(!fails(n));
      },
      property(options).arbitrary,
    ),
  ).then((result) => ({ seen, result }));
};

afterEach(() => vi.unstubAllEnvs());

describe("the property options", () => {
  it("run `runs` inputs from one fixed seed when no seed is set, or when it is empty", async () => {
    const unset = await check({});
    expect(unset.seen).toHaveLength(options.runs);
    expect((await check({})).seen).toStrictEqual(unset.seen);
    expect((await check({ seed: "  " })).seen).toStrictEqual(unset.seen);
  });

  it("run `dailyRuns` inputs from the seed that is set", async () => {
    const seeded = await check({ seed: "123" });
    expect(seeded.seen).toHaveLength(options.dailyRuns);
    expect((await check({ seed: "123" })).seen).toStrictEqual(seeded.seen);
    expect((await check({ seed: "124" })).seen).not.toStrictEqual(seeded.seen);
  });

  it("rerun a failure alone from its replay token", async () => {
    const first = await check({ seed: "123" }, (n) => n >= 50);
    if (first.result._tag !== "Falsified") throw new Error("expected a failure");
    const again = await check({ seed: "999", replay: first.result.replay }, (n) => n >= 50);
    expect(again.seen[0]).toBe(first.result.initialInput);
    expect(again.result).toMatchObject({
      _tag: "Falsified",
      shrunkInput: first.result.shrunkInput,
    });
  });
});

describe("a rerun hint", () => {
  it("names the file and the title that run only the failing test", () => {
    const failing = withRerunHint((n: number): void => {
      throw new Error(`nope ${n}`);
    });
    expect(() => failing(1)).toThrow(
      /nope 1\nTo run only this test again: PICO_PROPERTY_REPLAY=.* vitest run packages\/kernel\/src\/testing\/property\.test\.ts -t "a rerun hint names the file/u,
    );
  });
});
