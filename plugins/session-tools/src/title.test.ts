import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import { TitlesApi } from "@usepico/titles/api";
import { titles } from "@usepico/titles";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  asUi,
  callVia,
  R1,
  scriptedModels,
  started,
  tempDir,
  warningsInto,
} from "../test/session-tools.ts";

type SetOutput = typeof TitlesApi.actions.set.output.Type;

const settingWith = (run: () => Effect.Effect<SetOutput, ActionFailed>): typeof titles => ({
  ...titles,
  setup: () => Effect.map(titles.setup(), (handlers) => ({ ...handlers, set: { run } })),
});

const cases = [
  ["fails", () => ActionFailed.failed("disk full"), "disk full"],
  [
    "answers AlreadyTitled",
    () => Effect.succeed({ _tag: "AlreadyTitled" } as const),
    "AlreadyTitled",
  ],
  ["answers NoSession", () => Effect.succeed({ _tag: "NoSession" } as const), "NoSession"],
] as const;

describe("session_spawn when the title cannot be set", () => {
  for (const [name, run, warning] of cases) {
    it.effect(
      `starts the child once, logs a warning and answers as started when pico/titles/set ${name}`,
      () =>
        Effect.gen(function* () {
          const dir = yield* tempDir;
          const models = yield* scriptedModels;
          const lines: Array<string> = [];
          const seen = yield* asUi(
            dir,
            models,
            Effect.gen(function* () {
              yield* started(R1, dir);
              const { result } = yield* callVia(models, R1, "session_spawn", {
                prompt: "x",
                cwd: dir,
                title: "Find it",
              });
              return {
                result,
                sessions: (yield* Actions.call(TranscriptApi.actions.list, {})).length,
                jobs: (yield* Actions.call(JobsApi.actions.list, { session: R1 })).jobs.length,
              };
            }),
            { titles: settingWith(run) },
          ).pipe(Effect.provide(warningsInto(lines)));
          expect(seen.result).toMatchObject({ failed: false, output: { _tag: "Spawned" } });
          expect(seen.sessions).toBe(2);
          expect(seen.jobs).toBe(1);
          expect(
            lines.filter(
              (line) =>
                line.includes("pico/sessions started session") &&
                line.includes("could not give it its title"),
            ),
          ).toHaveLength(1);
          expect(lines.join("\n")).toContain(warning);
        }).pipe(Effect.scoped),
    );
  }

  it.effect("starts the child once and answers as started when pico/titles/set times out", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const lines: Array<string> = [];
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* started(R1, dir);
          const call = yield* Effect.forkChild(
            callVia(models, R1, "session_spawn", { prompt: "x", cwd: dir, title: "Find it" }),
          );
          for (let second = 0; second < 30 && call.pollUnsafe() === undefined; second++) {
            yield* Effect.repeat(Effect.yieldNow, { times: 50 });
            yield* TestClock.adjust("1 second");
          }
          const { result } = yield* Fiber.join(call);
          return {
            result,
            sessions: (yield* Actions.call(TranscriptApi.actions.list, {})).length,
          };
        }),
        { titles: settingWith(() => Effect.never) },
      ).pipe(Effect.provide(warningsInto(lines)));
      expect(seen.result).toMatchObject({ failed: false, output: { _tag: "Spawned" } });
      expect(seen.sessions).toBe(2);
      expect(
        lines.filter(
          (line) =>
            line.includes("pico/sessions started session") &&
            line.includes("could not give it its title"),
        ),
      ).toHaveLength(1);
    }).pipe(Effect.scoped),
  );
});
