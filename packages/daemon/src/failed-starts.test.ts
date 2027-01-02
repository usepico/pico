import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as FileSystem from "effect/FileSystem";
import { failedStartsOf, rollbackMessage } from "@usepico/daemon/failed-starts";
import { restrictedReason } from "@usepico/daemon/restricted";

const home = Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeTempDirectoryScoped()).pipe(
  Effect.provide(BunFileSystem.layer),
);

const wayOut =
  "Only the plugins needed to fix the problem are on, and pico.toml is not read. Fix the problem, then run `usepico restart` to try a normal start again";

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const start = (fields: object) => ({
  restricted: false,
  at: "2027-01-01T00:00:00.000Z",
  code: 1,
  ...fields,
});

const reasonFor = (failures: ReadonlyArray<object> | string | undefined) =>
  Effect.gen(function* () {
    const dir = yield* home;
    const fs = yield* FileSystem.FileSystem;
    if (failures !== undefined) {
      yield* fs.makeDirectory(`${dir}/state`);
      yield* fs.writeFileString(
        `${dir}/state/failed-starts.json`,
        typeof failures === "string" ? failures : encode({ failures }),
      );
    }
    return restrictedReason({ failures: yield* failedStartsOf(dir) });
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.scoped);

describe("the reason a restricted start gives", () => {
  it.effect("names the way out first and then each normal start with its problems", () =>
    Effect.gen(function* () {
      expect(
        yield* reasonFor([
          start({
            ended: "exited with code 79 before it was ready",
            code: 79,
            problems: ["a is wrong", "b is wrong\nbecause of c"],
          }),
        ]),
      ).toBe(
        [
          `pico runs restricted because its normal start failed. ${wayOut}:`,
          "- Normal start 1 exited with code 79 before it was ready:",
          "  - a is wrong",
          "  - b is wrong",
          "    because of c",
          "Everything the daemon printed is in logs/launcher.log.",
        ].join("\n"),
      );
    }),
  );

  it.effect("says how each normal start ended after crashes and shows the last lines", () =>
    Effect.gen(function* () {
      expect(
        yield* reasonFor([
          start({ ended: "exited with code 1 before it was ready", lines: ["TypeError: x"] }),
          start({
            ended: "printed no ready line within 1m 30s; pico-launcher killed it",
            code: null,
            lines: [],
          }),
        ]),
      ).toBe(
        [
          `pico runs restricted because its 2 normal starts failed. ${wayOut}:`,
          "- Normal start 1 exited with code 1 before it was ready:",
          "  | TypeError: x",
          "- Normal start 2 printed no ready line within 1m 30s; pico-launcher killed it",
          "Everything the daemon printed is in logs/launcher.log.",
        ].join("\n"),
      );
    }),
  );

  it.effect("says there is no record when the file is missing, empty or unreadable", () =>
    Effect.gen(function* () {
      const general = `pico runs restricted, and pico-launcher left no record of why. ${wayOut}.`;
      expect(yield* reasonFor(undefined)).toBe(general);
      expect(yield* reasonFor([])).toBe(general);
      expect(yield* reasonFor('{ "failures": [1] }')).toBe(general);
    }),
  );
});

const rolledBack = JSON.stringify({
  version: "v2",
  rolledBackTo: "v1",
  at: "2027-01-01T00:00:00.000Z",
  failures: [
    start({
      ended: "exited with code 79 before it was ready",
      code: 79,
      problems: ["tool x is in both a and b"],
    }),
    start({
      restricted: true,
      ended: "exited with code 1 before it was ready",
      lines: ["TypeError: y"],
    }),
  ],
});

describe("the text of a rollback", () => {
  it.effect(
    "names the version, what it rolled back to, each start with its problems or last lines, and where the record is",
    () =>
      Effect.gen(function* () {
        expect(
          yield* rollbackMessage(rolledBack, "/h/state/rolled-back.json", "/h/logs/l.log"),
        ).toBe(
          [
            "usepico: v2 did not start and was rolled back to v1. Its starts, oldest first:",
            "- Normal start 1 exited with code 79 before it was ready:",
            "  - tool x is in both a and b",
            "- Restricted start 2 exited with code 1 before it was ready:",
            "  | TypeError: y",
            "The record is /h/state/rolled-back.json. The output of pico-launcher is in /h/logs/l.log.",
          ].join("\n"),
        );
      }),
  );

  it.effect("says the record does not read when it is not one", () =>
    Effect.gen(function* () {
      expect(yield* rollbackMessage("{}", "/h/state/rolled-back.json", "/h/logs/l.log")).toBe(
        "usepico: a version was rolled back, but its record /h/state/rolled-back.json does not read as one",
      );
    }),
  );
});
