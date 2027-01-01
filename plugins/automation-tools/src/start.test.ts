import { describe, expect, it } from "@effect/vitest";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { ActionFailed, Actions, type Uses } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { jobs } from "@usepico/jobs";
import { TranscriptApi } from "@usepico/transcript/api";
import { JobsApi } from "@usepico/jobs/api";
import {
  around,
  create,
  executions,
  hold,
  idIn,
  jobStates,
  noticed,
  notices,
  pico,
  release,
  S1,
  say,
  settled,
  tempDir,
  testing,
  use,
} from "../test/pico.ts";

const check = "acme/ci/check";

describe("automation_start", () => {
  it.effect(
    "gives the job the place the session was at when the tool was called, not the place of a message sent before the job is recorded, also when recording is retried",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        let sent: number | undefined;
        let place: number | null | undefined;
        let failed = false;
        const moved = (run: Effect.Effect<unknown, unknown>) =>
          Effect.gen(function* () {
            if (sent === undefined) {
              place = (yield* Actions.call(TranscriptApi.actions.read, { session: S1, limit: 1 }))
                .last;
              const written = yield* say("B");
              sent = written._tag === "Sent" ? written.seq : undefined;
            }
            if (failed) return yield* run;
            failed = true;
            return yield* ActionFailed.failed("pico/jobs is busy");
          });
        let services:
          | Context.Context<Actions | Uses<typeof LoopApi.name> | Uses<typeof TranscriptApi.name>>
          | undefined;
        const seen = yield* pico(
          dir,
          Effect.gen(function* () {
            services = yield* Effect.context<
              Actions | Uses<typeof LoopApi.name> | Uses<typeof TranscriptApi.name>
            >();
            yield* create();
            yield* use("automation_start", { automation: check, payload: { repo: "pico" } });
            yield* noticed();
            yield* settled(dir);
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            return listed.jobs.map(({ start }) => start);
          }),
          {
            jobs: around(jobs, "start", (run) =>
              Effect.suspend(() =>
                services === undefined
                  ? Effect.die("the script has not started")
                  : Effect.provideContext(moved(run), services),
              ),
            ),
          },
        );
        expect(sent).toBeDefined();
        expect(seen).toHaveLength(1);
        expect(seen[0]).toBe(place);
        expect(seen[0]).toBeLessThan(sent ?? 0);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers at once with the id, shows the execution as a running job, and brings its result in one notice when it ends",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* hold(dir);
        yield* pico(
          dir,
          Effect.gen(function* () {
            yield* create();
            const started = yield* use("automation_start", {
              automation: check,
              payload: { repo: "pico" },
            });
            const id = idIn(started.text);
            yield* testing(dir, "pico");
            expect(started).toEqual({
              failed: false,
              text: `Started ${check}: execution ${id} runs as the job with the same id. Its report arrives as a notice when it ends.`,
            });
            expect(yield* jobStates()).toEqual([{ id, title: check, state: "running" }]);
            expect(yield* executions).toEqual([{ id, automation: check, status: "running" }]);
            expect(yield* notices()).toEqual([]);
            yield* release(dir);
            yield* noticed();
            yield* settled(dir);
            expect(yield* notices()).toEqual([
              `"${check}" done (pico/automation-tools, job ${id})\nresult: {\n  "repo": "pico",\n  "tests": "green"\n}`,
            ]);
            expect(yield* jobStates()).toEqual([{ id, title: check, state: "done" }]);
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("reports the error of an execution that fails, and its job is failed", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* pico(
        dir,
        Effect.gen(function* () {
          yield* create();
          const { text } = yield* use("automation_start", {
            automation: check,
            payload: { repo: "broken" },
          });
          yield* noticed();
          yield* settled(dir);
          const id = idIn(text);
          expect(yield* notices()).toEqual([
            `"${check}" failed (pico/automation-tools, job ${id})\nerror: {\n  "test": "login",\n  "code": 7\n}`,
          ]);
          expect(yield* jobStates()).toEqual([{ id, title: check, state: "failed" }]);
        }),
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "fails with the reason for a payload that does not match, and with the registered names for an unknown automation, and leaves no job and no execution",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const refused = (options: Parameters<typeof pico>[2]) =>
          pico(
            dir,
            Effect.gen(function* () {
              yield* create();
              const unknown = yield* use("automation_start", {
                automation: "acme/ci/chek",
                payload: {},
              });
              const mismatch = yield* use("automation_start", {
                automation: check,
                payload: { repo: 7 },
              });
              yield* settled(dir);
              return { unknown, mismatch, jobs: yield* jobStates(), all: yield* executions };
            }),
            options,
          );
        const seen = yield* refused({});
        const without = yield* refused({ off: ["ci"] });
        expect(seen.unknown).toEqual({
          failed: true,
          text: expect.stringContaining(
            "no automation is named acme/ci/chek; registered: acme/ci/check, acme/ci/log",
          ),
        });
        expect(seen.mismatch).toEqual({
          failed: true,
          text: expect.stringMatching(
            /the payload does not match the schema of acme\/ci\/check: .*\["repo"\]/su,
          ),
        });
        expect(seen).toMatchObject({ jobs: [], all: [] });
        expect(without.unknown.text).toContain(
          "no automation is named acme/ci/chek; none is registered",
        );
      }).pipe(Effect.scoped),
  );
});
