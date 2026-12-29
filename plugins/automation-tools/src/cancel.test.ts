import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Actions } from "@usepico/kernel-api";
import { JobId, JobsApi } from "@usepico/jobs/api";
import {
  create,
  did,
  executions,
  hold,
  idIn,
  jobStates,
  noticed,
  notices,
  pico,
  quiet,
  ran,
  release,
  S1,
  settled,
  tempDir,
  testing,
  use,
} from "../test/pico.ts";

const merge = "acme/ci/merge";
const ship = "acme/ci/ship";

const started = (automation: string, repo: string) =>
  Effect.map(use("automation_start", { automation, payload: { repo } }), ({ text }) => idIn(text));

const cancel = (id: string) =>
  Actions.call(JobsApi.actions.cancel, { job: JobId.make(id), session: S1 });

const parsed = (text: string) =>
  Effect.orDie(Schema.decodeEffect(Schema.fromJsonString(Schema.Json))(text));

const waiting = {
  status: "running",
  steps: [{ name: "wait for slot turn", status: "running" }],
  slots: [{ name: "turn", group: "merges", state: "waiting" }],
};

const cancelled = (id: string, automation: string) =>
  `"${automation}" cancelled (pico/automation-tools, job ${id})\nThe execution was interrupted.`;

describe("a cancel of the job of an execution", () => {
  it.effect(
    "that waits for a slot ends it without its turn, and until then automation_get shows it in line",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* hold(dir);
        yield* pico(
          dir,
          Effect.gen(function* () {
            yield* create();
            const first = yield* started(merge, "a");
            yield* did(dir, "merging a");
            const second = yield* started(merge, "b");
            yield* quiet;
            const { text } = yield* use("automation_get", { execution: second });
            expect(yield* parsed(text)).toMatchObject(waiting);
            yield* cancel(second);
            expect(yield* noticed()).toEqual([cancelled(second, merge)]);
            yield* release(dir);
            yield* settled(dir);
            expect(yield* jobStates()).toEqual(
              expect.arrayContaining([
                { id: first, title: merge, state: "done" },
                { id: second, title: merge, state: "cancelled" },
              ]),
            );
            expect(yield* executions).toEqual([
              { id: second, automation: merge, status: "interrupted" },
              { id: first, automation: merge, status: "succeeded" },
            ]);
            expect((yield* notices()).filter((notice) => notice.includes(second))).toHaveLength(1);
            expect(yield* ran(dir)).toEqual(["merging a"]);
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "that cleans up slowly and waits for a child answers at once, and its job ends with one notice after both",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        for (const file of ["hold", "hold-cleanup", "hold-unlock"]) yield* hold(dir, file);
        yield* pico(
          dir,
          Effect.gen(function* () {
            yield* create();
            const id = yield* started(ship, "pico");
            yield* did(dir, "uploading pico");
            yield* testing(dir, "pico-child");
            const stillRuns = Effect.gen(function* () {
              yield* quiet;
              expect(yield* jobStates()).toEqual([{ id, title: ship, state: "running" }]);
              expect(yield* notices()).toEqual([]);
            });
            expect((yield* cancel(id)).job.state).toBe("running");
            yield* stillRuns;
            yield* release(dir, "hold-cleanup");
            yield* did(dir, "cleaned up pico");
            yield* stillRuns;
            yield* release(dir, "hold-unlock");
            yield* noticed();
            expect((yield* ran(dir)).slice(-2)).toEqual(["cleaned up pico", "unlocked pico-child"]);
            expect((yield* executions).map(({ status }) => status)).toEqual([
              "interrupted",
              "interrupted",
            ]);
            yield* settled(dir);
            expect(yield* jobStates()).toEqual([{ id, title: ship, state: "cancelled" }]);
            expect(yield* notices()).toEqual([cancelled(id, ship)]);
          }),
        );
      }).pipe(Effect.scoped),
  );
});
