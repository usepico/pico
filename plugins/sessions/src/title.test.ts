import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import type { JobId } from "@usepico/jobs/api";
import { SessionsApi } from "@usepico/sessions/api";
import {
  answer,
  asUi,
  found,
  inputsFrom,
  jobsOf,
  R1,
  readAll,
  reply,
  runEnds,
  scriptedModels,
  spawnDirectly,
  started,
  tempDir,
  text,
  until,
} from "../test/sessions.ts";

const childOf = (job: JobId | undefined) =>
  Actions.call(SessionsApi.actions.child, { job: job ?? ("" as JobId) });

describe("the name of a child session's job", () => {
  it.effect(
    "is the title spawn was given, in the jobs list and the notice, for the first job and for a job a later message starts; child answers the child of a running job and null once the job ended",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            yield* answer(models, R1, text("等着"));
            yield* until(R1, runEnds(1));
            const spawned = yield* spawnDirectly({
              prompt: "Say ok",
              cwd: dir,
              session: R1,
              title: "Review the migration",
            });
            if (spawned._tag !== "Spawned") return yield* Effect.die("no child");
            const child = spawned.session;
            const held = yield* models.next(child);
            const first = (yield* jobsOf(R1)).jobs;
            const whileRunning = yield* childOf(first[0]?.id);
            yield* reply(held, text("ok"));
            yield* answer(models, R1, text("收到"));
            yield* until(R1, runEnds(2));
            const ended = yield* childOf(first[0]?.id);
            yield* found(SessionsApi.actions.send, { child, prompt: "More", session: R1 });
            const held2 = yield* models.next(child);
            const second = (yield* jobsOf(R1)).jobs.filter(({ state }) => state === "running");
            const again = yield* childOf(second[0]?.id);
            yield* reply(held2, text("more"));
            yield* answer(models, R1, text("好"));
            yield* until(R1, runEnds(3));
            return { child, first, whileRunning, ended, second, again, parent: yield* readAll(R1) };
          }),
          { titles: true },
        );
        expect(seen.first.map(({ title, state }) => ({ title, state }))).toStrictEqual([
          { title: "Review the migration", state: "running" },
        ]);
        expect(seen.whileRunning).toBe(seen.child);
        expect(seen.ended).toBeNull();
        expect(seen.second.map(({ title }) => title)).toStrictEqual(["Review the migration"]);
        expect(seen.again).toBe(seen.child);
        expect(inputsFrom(seen.parent, "pico/jobs")[0]?.text).toContain(
          `"Review the migration" done (pico/sessions, job ${seen.first[0]?.id}`,
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is the first line of the prompt when spawn got no title, and the child's id while pico/titles is off",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const spawnIn = (titles: boolean) =>
          Effect.gen(function* () {
            const dir = yield* tempDir;
            return yield* asUi(
              dir,
              models,
              Effect.gen(function* () {
                yield* started(R1, dir);
                const spawned = yield* spawnDirectly({
                  prompt: "Find the slow query\nit is in the report page",
                  cwd: dir,
                  session: R1,
                });
                return { spawned, jobs: (yield* jobsOf(R1)).jobs };
              }),
              { titles },
            );
          });
        const on = yield* spawnIn(true);
        expect(on.jobs.map(({ title }) => title)).toStrictEqual(["Find the slow query"]);
        const off = yield* spawnIn(false);
        expect(off.jobs.map(({ title }) => title)).toStrictEqual([
          off.spawned._tag === "Spawned" ? off.spawned.session : "",
        ]);
      }).pipe(Effect.scoped),
  );
});
