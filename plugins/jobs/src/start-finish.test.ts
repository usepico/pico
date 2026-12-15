import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as TestClock from "effect/testing/TestClock";
import { type ActionFailed, Actions, Kernel } from "@pico/kernel-api";
import { JobsApi } from "@pico/plugin-jobs/api";
import {
  asUi,
  begin,
  create,
  dataDir,
  end,
  inputsKeyed,
  J1,
  J2,
  J3,
  nextRequest,
  notice,
  S1,
  scriptedModels,
  until,
} from "../test/jobs.ts";

const { start, finish } = JobsApi.actions;

const failureOf = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.matchEffect(effect, {
    onFailure: ({ message }) => Effect.succeed(message),
    onSuccess: (output) =>
      Effect.die(new Error(`expected a failure, got ${Formatter.format(output)}`)),
  });

describe("start and finish", () => {
  it.effect(
    "start answers Started, then Duplicate with the job for the same id; a finish by another plugin answers NotOwner, the owner's answers Finished and its second AlreadyEnded; the session gets the report as one notice from pico/jobs",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* create(S1);
            const first = yield* begin({ id: J1, session: S1, title: "bun test" });
            yield* TestClock.adjust(Duration.seconds(1));
            const again = yield* begin({ id: J1, session: S1, title: "bun lint" });
            const notOwner = yield* Actions.call(finish, { id: J1, state: "done", report: "x" });
            yield* TestClock.adjust(Duration.seconds(2));
            const finished = yield* end({ id: J1, state: "done", report: "12 passed" });
            const late = yield* end({ id: J1, state: "failed", report: "late" });
            const unknown = yield* failureOf(
              Actions.call(finish, { id: J3, state: "done", report: "x" }),
            );
            const request = yield* nextRequest(models);
            const entries = yield* until(S1, (all) => inputsKeyed(J1)(all).length > 0);
            return { first, again, notOwner, finished, late, unknown, request, entries };
          }),
        );
        expect(seen.first).toStrictEqual({ _tag: "Started" });
        expect(seen.again).toStrictEqual({
          _tag: "Duplicate",
          job: {
            id: J1,
            session: S1,
            owner: "acme/worker",
            title: "bun test",
            cancel: "acme/worker/stop",
            state: "running",
            started: 0,
            ended: null,
          },
        });
        expect(seen.notOwner).toStrictEqual({ _tag: "NotOwner", owner: "acme/worker" });
        expect(seen.finished).toStrictEqual({ _tag: "Finished" });
        expect(seen.late).toStrictEqual({ _tag: "AlreadyEnded", state: "done" });
        expect(seen.unknown).toBe(`no job has the id ${J3}`);
        const report = `job ${J1} done: acme/worker "bun test"\n12 passed`;
        expect(
          seen.entries
            .filter(({ kind }) => kind === "input")
            .map(({ key, data }) => ({ key, data })),
        ).toStrictEqual([{ key: J1, data: { from: "pico/jobs", text: report, notice: true } }]);
        expect(seen.request.input.messages).toStrictEqual([notice(report)]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "start fails when cancel names an action of another plugin, and records no job, but answers Duplicate for an id that exists",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* create(S1);
            yield* begin({ id: J1, session: S1, title: "bun test" });
            const again = yield* Actions.call(start, {
              id: J1,
              session: S1,
              title: "bun lint",
              cancel: "acme/worker/stop",
            } as typeof start.input.Type);
            const refused = yield* failureOf(
              Actions.call(start, {
                id: J2,
                session: S1,
                title: "bun test",
                cancel: "acme/worker/stop",
              } as typeof start.input.Type),
            );
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            return { again, refused, listed: listed.jobs.map(({ id }) => id) };
          }),
        );
        expect(seen.again).toStrictEqual({
          _tag: "Duplicate",
          job: {
            id: J1,
            session: S1,
            owner: "acme/worker",
            title: "bun test",
            cancel: "acme/worker/stop",
            state: "running",
            started: 0,
            ended: null,
          },
        });
        expect(seen.refused).toBe(
          "cancel must name an action of test/ui, the plugin that starts the job, such as test/ui/stop; acme/worker/stop is not one",
        );
        expect(seen.listed).toStrictEqual([J1]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "start fails when cancel names no action of the plugin that starts the job, and records no job",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* create(S1);
            const refused = yield* Kernel.call("acme/worker/begin", {
              id: J1,
              session: S1,
              title: "bun test",
              cancel: "acme/worker/missing",
            });
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            return { refused, listed: listed.jobs.map(({ id }) => id) };
          }),
        );
        expect(seen.refused).toMatchObject({
          _tag: "Failure",
          message:
            "cancel must name an action of acme/worker, the plugin that starts the job, such as acme/worker/stop; acme/worker/missing is not one",
        });
        expect(seen.listed).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});
