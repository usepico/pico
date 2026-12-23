import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { called, said } from "@usepico/pi/testing";
import { notesPart, requestsOf, runIn, systemsOf } from "../test/base.ts";
import {
  baseText,
  deferredPart,
  environment,
  instructionsPart,
  ledgerRule,
  places,
  platform,
  pruneRule,
  scratchPart,
  skillsPart,
  workingDirectory,
} from "../test/parts.ts";

describe("the system part pico/base adds to each request", () => {
  it.effect(
    "adds the part in extend, so a filter handler of a plugin whose name sorts earlier sees it among the parts of every extend handler, in the order the handlers ran",
    () =>
      Effect.gen(function* () {
        const { P, paths } = yield* places;
        const { seen } = yield* requestsOf(paths(), {}, runIn(P));
        expect(seen).toStrictEqual([
          [
            { priority: 150, text: notesPart },
            { priority: 100, text: baseText + environment(workingDirectory(P), platform) },
            { priority: 600, text: ledgerRule },
            { priority: 500, text: pruneRule },
            { priority: 400, text: instructionsPart },
            { priority: 700, text: scratchPart },
            { priority: 200, text: skillsPart },
            { priority: 300, text: deferredPart },
          ],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts the part with base.md without the newline that ends the file, so one blank line comes before the Environment heading",
    () =>
      Effect.gen(function* () {
        const { P, paths } = yield* places;
        const [system] = yield* systemsOf(paths(), {}, runIn(P));
        const [prompt, ...rest] = String(system?.[0]).split("\n\n# Environment\n");
        expect(rest).toHaveLength(1);
        expect(prompt).toBe(baseText);
        expect(prompt?.endsWith("\n")).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect("adds no part when pico/base is off", () =>
    Effect.gen(function* () {
      const { P, paths } = yield* places;
      const [system] = yield* systemsOf(paths(), "off", runIn(P));
      expect(system).toStrictEqual([
        notesPart,
        skillsPart,
        deferredPart,
        instructionsPart,
        pruneRule,
        ledgerRule,
        scratchPart,
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("sends the same first part to every request of a session", () =>
    Effect.gen(function* () {
      const { P, paths } = yield* places;
      const systems = yield* systemsOf(paths(), {}, runIn(P), [
        [called("call_1", "notes_list", {})],
        [said("好")],
      ]);
      expect(systems).toHaveLength(2);
      expect(systems[1]?.[0]).toBe(systems[0]?.[0]);
      expect(systems[0]?.[0]).toBe(baseText + environment(workingDirectory(P), platform));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves a line out of the environment for each setting set to false, and the heading too when both are, so sessions in any cwd get the base prompt alone",
    () =>
      Effect.gen(function* () {
        const { P, Q, paths } = yield* places;
        const first = (settings: { readonly cwd?: boolean; readonly os?: boolean }) =>
          Effect.map(systemsOf(paths(), settings, runIn(P, Q)), (systems) =>
            systems.map((system) => system[0]),
          );
        expect(yield* first({ cwd: true, os: true })).toStrictEqual([
          baseText + environment(workingDirectory(P), platform),
          baseText + environment(workingDirectory(Q), platform),
        ]);
        expect(yield* first({ cwd: false })).toStrictEqual([
          baseText + environment(platform),
          baseText + environment(platform),
        ]);
        expect(yield* first({ os: false })).toStrictEqual([
          baseText + environment(workingDirectory(P)),
          baseText + environment(workingDirectory(Q)),
        ]);
        expect(yield* first({ cwd: false, os: false })).toStrictEqual([baseText, baseText]);
      }).pipe(Effect.scoped),
  );
});
