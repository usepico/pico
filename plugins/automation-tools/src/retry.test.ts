import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { automation } from "@usepico/automation";
import { ActionFailed } from "@usepico/kernel-api";
import { jobs } from "@usepico/jobs";
import {
  around,
  busy,
  create,
  executions,
  idIn,
  jobStates,
  noticed,
  notices,
  pico,
  settled,
  tempDir,
  use,
} from "../test/pico.ts";

// An action that fails once, before it did its work or after, as when its answer is lost.
const failsOnce = (when: "before" | "after") => {
  let failed = false;
  return (run: Effect.Effect<unknown, unknown>) =>
    Effect.suspend(() => {
      if (failed) return run;
      failed = true;
      const busy = ActionFailed.failed("the database is busy");
      return when === "before" ? Effect.fail(busy) : Effect.andThen(run, Effect.fail(busy));
    });
};

describe("a call to pico/automation or pico/jobs that fails", () => {
  for (const when of ["before", "after"] as const)
    it.effect(
      `is made again when it failed ${when} it did its work, and the execution runs once with one job and one notice`,
      () =>
        Effect.gen(function* () {
          const dir = yield* tempDir;
          const flaky = (definition: Parameters<typeof around>[0], actions: Array<string>) =>
            actions.reduce((made, action) => around(made, action, failsOnce(when)), definition);
          const seen = yield* pico(
            dir,
            Effect.gen(function* () {
              yield* create();
              const { text } = yield* use("automation_start", {
                automation: "acme/ci/check",
                payload: { repo: "pico" },
              });
              yield* noticed();
              yield* settled(dir);
              const id = idIn(text);
              return {
                id,
                jobs: yield* jobStates(),
                all: yield* executions,
                notices: (yield* notices()).length,
              };
            }),
            {
              automation: flaky(automation, ["start", "wait"]),
              jobs: flaky(jobs, ["start", "finish"]),
            },
          );
          expect(seen).toMatchObject({
            jobs: [{ id: seen.id, state: "done" }],
            all: [{ id: seen.id, status: "succeeded" }],
            notices: 1,
          });
        }).pipe(Effect.scoped),
    );
});

describe("a start whose job has ended while the plugin's own database is busy", () => {
  it.effect(
    "is let go of once the database can be written again",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const seen = yield* pico(
          dir,
          Effect.gen(function* () {
            yield* create();
            yield* use("automation_start", {
              automation: "acme/ci/check",
              payload: { repo: "pico" },
            });
            yield* settled(dir);
            return { jobs: yield* jobStates(), notices: (yield* notices()).length };
          }),
          { jobs: around(jobs, "finish", (run) => Effect.tap(run, () => busy(dir))) },
        );
        expect(seen).toMatchObject({ jobs: [{ state: "done" }], notices: 1 });
      }).pipe(Effect.scoped),
    15_000,
  );
});

describe("an execution that outlasts a wait", () => {
  it.effect("is waited for again, and reported when it ends", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      let waits = 0;
      const said = yield* pico(
        dir,
        Effect.gen(function* () {
          yield* create();
          yield* use("automation_start", {
            automation: "acme/ci/check",
            payload: { repo: "pico" },
          });
          yield* noticed();
          yield* settled(dir);
          return yield* notices();
        }),
        {
          automation: around(automation, "wait", (run) =>
            Effect.suspend(() => (++waits === 1 ? Effect.succeed({ _tag: "TimedOut" }) : run)),
          ),
        },
      );
      expect(said).toEqual([expect.stringContaining('"tests": "green"')]);
    }).pipe(Effect.scoped),
  );
});
