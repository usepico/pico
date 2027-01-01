import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Kernel } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  asUi,
  begin,
  create,
  end,
  failureOf,
  inputsKeyed,
  J1,
  J2,
  J3,
  nextRequest,
  notice,
  S1,
  S2,
  scriptedModels,
  until,
} from "../test/jobs.ts";

const { start, finish } = JobsApi.actions;

describe("start and finish", () => {
  it.effect(
    "start answers Started, then Duplicate with the job for the same id; a finish by another plugin answers NotOwner, the owner's answers Finished and its second AlreadyEnded; the session gets the report as one notice from pico/jobs; start fails when cancel names no action of the plugin that starts the job, and records no job, but answers Duplicate for an id that exists",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* create(S1);
            const first = yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* TestClock.adjust(Duration.seconds(1));
            const again = yield* begin({ id: J1, session: S1, title: "bun lint" });
            const foreign = (id: typeof J1) =>
              Actions.call(start, {
                id,
                session: S1,
                title: "bun lint",
                cancel: "acme/worker/stop",
              } as typeof start.input.Type);
            const duplicate = yield* foreign(J1);
            const refused = yield* failureOf(foreign(J2));
            const missing = yield* Kernel.call("acme/worker/begin", {
              id: J2,
              session: S1,
              title: "bun test",
              cancel: "acme/worker/missing",
            });
            const notOwner = yield* Actions.call(finish, { id: J1, state: "done", report: "x" });
            yield* TestClock.adjust(Duration.seconds(2));
            const finished = yield* end({ id: J1, state: "done", report: "12 passed" });
            const late = yield* end({ id: J1, state: "failed", report: "late" });
            const unknown = yield* Actions.call(finish, { id: J3, state: "done", report: "x" });
            const request = yield* nextRequest(models);
            const entries = yield* until(S1, (all) => inputsKeyed(J1)(all).length > 0);
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            return {
              first,
              duplicates: [again, duplicate],
              refused,
              missing,
              listed: listed.jobs.map(({ id }) => id),
              notOwner,
              finished,
              late,
              unknown,
              request,
              entries,
            };
          }),
        );
        expect(seen.first).toStrictEqual({ _tag: "Started" });
        const job = {
          id: J1,
          session: S1,
          owner: "acme/worker",
          title: "bun test",
          cancel: "acme/worker/stop",
          state: "running",
          started: 0,
          start: 1,
          ended: null,
        };
        expect(seen.duplicates).toStrictEqual([
          { _tag: "Duplicate", job },
          { _tag: "Duplicate", job },
        ]);
        expect(seen.refused).toBe(
          "cancel must name an action of test/ui, the plugin that starts the job, such as test/ui/stop; acme/worker/stop is not one",
        );
        expect(seen.missing).toMatchObject({
          _tag: "Failure",
          message:
            "cancel must name an action of acme/worker, the plugin that starts the job, such as acme/worker/stop; acme/worker/missing is not one",
        });
        expect(seen.listed).toStrictEqual([J1]);
        expect(seen.notOwner).toStrictEqual({ _tag: "NotOwner", owner: "acme/worker" });
        expect(seen.finished).toStrictEqual({ _tag: "Finished" });
        expect(seen.late).toStrictEqual({ _tag: "AlreadyEnded", state: "done" });
        expect(seen.unknown).toStrictEqual({ _tag: "NotFound" });
        const report = `"bun test" done (acme/worker, job ${J1})\n12 passed`;
        expect(
          seen.entries
            .filter(({ kind }) => kind === "input")
            .map(({ key, data }) => ({ key, data })),
        ).toStrictEqual([
          { key: J1, data: { from: "pico/jobs", text: report, notice: true, start: 1 } },
        ]);
        expect(seen.request.input.messages).toStrictEqual([notice(report)]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "the notice of a job with a title of several lines names the job by the title's first non-blank line, and one with a one-line title by all of it",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* create(S1);
            yield* begin({ id: J1, session: S1, title: "\n  bun run build &&\nbun test\n" });
            yield* begin({ id: J2, session: S1, title: "bun run build\n\n  \n" });
            yield* begin({
              id: J3,
              session: S1,
              title: "bun run build && bun test --very-long-flag",
            });
            yield* end({ id: J1, state: "failed", report: "exit 1" });
            yield* end({ id: J2, state: "cancelled", report: "stopped" });
            yield* end({ id: J3, state: "done", report: "ok" });
            const entries = yield* until(S1, (all) =>
              [J1, J2, J3].every((id) => inputsKeyed(id)(all).length > 0),
            );
            return entries
              .filter(({ kind }) => kind === "input")
              .map(({ data }) => (data as { text: string }).text);
          }),
        );
        expect(seen).toStrictEqual([
          `"bun run build &&…" failed (acme/worker, job ${J1})\nexit 1`,
          `"bun run build" cancelled (acme/worker, job ${J2})\nstopped`,
          `"bun run build && bun test --very-long-flag" done (acme/worker, job ${J3})\nok`,
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "start records the seq of the session's newest entry, 0 for a session with no entry, and a second start of the same id keeps the first position",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const starts = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* create(S1);
            yield* Actions.call(TranscriptApi.actions.create, { id: S2, cwd: "/tmp/w" });
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [{ kind: "acme-note", data: {} }],
            });
            yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* begin({ id: J2, session: S1, title: "bun lint" });
            yield* begin({ id: J3, session: S2, title: "bun fmt" });
            const startOf = (session: typeof S1) =>
              Effect.map(Actions.call(JobsApi.actions.list, { session }), ({ jobs }) =>
                jobs.map(({ id, start }) => ({ id, start })).toSorted((a, b) => a.start - b.start),
              );
            return [yield* startOf(S1), yield* startOf(S2)];
          }),
        );
        expect(starts).toStrictEqual([
          [
            { id: J1, start: 1 },
            { id: J2, start: 2 },
          ],
          [{ id: J3, start: 0 }],
        ]);
      }).pipe(Effect.scoped),
  );
});
