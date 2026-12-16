import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { shell } from "@usepico/shell";
import { notesPart, requestsOf, runIn } from "../test/base.ts";
import {
  baseText,
  deferredPart,
  environment,
  instructionsPart,
  places,
  platform,
  pruneRule,
  skillsPart,
  workingDirectory,
} from "../test/parts.ts";

describe("the system parts of a request with every first-party plugin on", () => {
  it.effect(
    "go in priority order: pico/base's 100, a test plugin's 150, pico/skills' 200, pico/tools' 300 with the deferred tool of that test plugin, as no first-party tool is deferred, pico/instructions' 400 and pico/prune's 500",
    () =>
      Effect.gen(function* () {
        const { P, paths } = yield* places;
        const {
          sent: [system],
          tools: [tools],
        } = yield* requestsOf(paths(), {}, runIn(P), undefined, [
          { definition: shell, name: "shell" },
        ]);
        expect(tools).toEqual(
          expect.arrayContaining(["read", "edit", "write", "jobs", "wait", "cancel", "bash"]),
        );
        expect(system).toStrictEqual([
          baseText + environment(workingDirectory(P), platform),
          notesPart,
          skillsPart,
          deferredPart,
          instructionsPart,
          pruneRule,
        ]);
      }).pipe(Effect.scoped),
  );
});
