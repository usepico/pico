import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import { expect } from "vitest";

const env = (name: string) => process.env[name]?.trim() || undefined;

export const property = ({
  runs,
  dailyRuns,
  size,
}: {
  readonly runs: number;
  readonly dailyRuns: number;
  readonly size: number;
}) => {
  const seed = env("PICO_PROPERTY_SEED");
  return {
    timeout: seed === undefined ? 20_000 : 100_000,
    arbitrary: {
      runs: seed === undefined ? runs : dailyRuns,
      size,
      seed: seed ?? "pico",
      replay: env("PICO_PROPERTY_REPLAY"),
    },
  };
};

const rerun = (message: string, cause: unknown) => {
  const { testPath, currentTestName } = expect.getState();
  const file = testPath === undefined ? "<test file>" : testPath.replace(`${process.cwd()}/`, "");
  const title = (currentTestName ?? "").replaceAll(" > ", " ");
  const seed = env("PICO_PROPERTY_SEED");
  return new Error(
    `${message}\nTo run only this test again: PICO_PROPERTY_REPLAY=<the token on the Replay line below> bun --bun run vitest run ${file} -t ${JSON.stringify(title)}${
      seed === undefined
        ? ""
        : `\nTo run every property of the file with the same inputs: PICO_PROPERTY_SEED=${seed}`
    }`,
    { cause },
  );
};

export function withRerunHint<A, E, R>(
  check: (value: A) => Effect.Effect<boolean, E, R>,
): (value: A) => Effect.Effect<boolean, never, R>;
export function withRerunHint<A>(check: (value: A) => void): (value: A) => void;
export function withRerunHint<A>(
  check: (value: A) => void | Effect.Effect<boolean, unknown, unknown>,
) {
  return (value: A) => {
    try {
      const result = check(value);
      return Effect.isEffect(result)
        ? result.pipe(
            Effect.catchCauseIf(
              (cause) => !Cause.hasInterrupts(cause),
              (cause) => Effect.die(rerun(Cause.pretty(cause), cause)),
            ),
          )
        : result;
    } catch (error) {
      throw rerun(error instanceof Error ? error.message : String(error), error);
    }
  };
}
