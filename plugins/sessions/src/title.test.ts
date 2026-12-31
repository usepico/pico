import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Actions } from "@usepico/kernel-api";
import type { JobId } from "@usepico/jobs/api";
import { SessionsApi } from "@usepico/sessions/api";
import { titles } from "@usepico/titles";
import { SessionId } from "@usepico/transcript/api";
import { warningsInto } from "@usepico/kernel/testing";
import {
  answer,
  asUi,
  failingSend,
  found,
  inputsFrom,
  jobsOf,
  userText,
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

  for (const stored of [false, true])
    it.effect(
      `keeps the child when spawn is interrupted while it waits for its title, and a restart delivers the prompt to a child named by ${stored ? "the title that was stored, without asking pico/titles again" : "its prompt's first line"}, with no warning`,
      () =>
        Effect.gen(function* () {
          const dir = yield* tempDir;
          const models = yield* scriptedModels;
          const never: typeof titles = {
            ...titles,
            setup: () =>
              Effect.map(titles.setup(), (handlers) => ({
                ...handlers,
                set: { run: () => Effect.never },
              })),
          };
          const hanging: typeof titles = {
            ...titles,
            setup: () =>
              Effect.map(titles.setup(), (handlers) => ({
                ...handlers,
                set: {
                  run: (input, call) =>
                    stored
                      ? Effect.andThen(handlers.set.run(input, call), Effect.never)
                      : Effect.never,
                },
              })),
          };
          const before = yield* asUi(
            dir,
            models,
            Effect.gen(function* () {
              yield* started(R1, dir);
              const child = SessionId.make("01KDVDNA006WS0A7AS7VS1T4C1");
              const spawning = yield* Effect.forkChild(
                spawnDirectly({
                  prompt: "Find the slow query\nit is in the report page",
                  cwd: dir,
                  session: R1,
                  id: child,
                  title: "Review it",
                }),
              );
              for (;;) {
                const held = yield* Actions.call(SessionsApi.actions.parent, { session: child });
                const titled = (yield* readAll(child)).some(({ kind }) => kind === "title");
                if (held !== null && (titled || !stored)) break;
                yield* Effect.yieldNow;
              }
              yield* Fiber.interrupt(spawning);
              return {
                child,
                jobs: (yield* jobsOf(R1)).jobs,
                parent: yield* Actions.call(SessionsApi.actions.parent, { session: child }),
                entries: yield* readAll(child),
              };
            }),
            { titles: hanging },
          );
          expect(before.parent).toBe(R1);
          expect(before.jobs).toStrictEqual([]);
          expect(before.entries.filter(({ kind }) => kind === "input")).toStrictEqual([]);
          const lines: Array<string> = [];
          const after = yield* asUi(
            dir,
            models,
            Effect.gen(function* () {
              const held = yield* models.next(before.child);
              return { jobs: (yield* jobsOf(R1)).jobs, prompt: userText(held).join("\n") };
            }),
            { titles: stored ? never : true },
          ).pipe(Effect.provide(warningsInto(lines)));
          expect(after.jobs.map(({ title, state }) => ({ title, state }))).toStrictEqual([
            { title: stored ? "Review it" : "Find the slow query", state: "running" },
          ]);
          expect(after.prompt).toContain("Find the slow query");
          expect(
            lines.filter((line) => line.includes("could not give it its title")),
          ).toStrictEqual([]);
        }).pipe(Effect.scoped),
      30_000,
    );

  it.effect(
    "a later message to a child that was never named does not name it, and its job is named by its id",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const before = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            yield* answer(models, R1, text("wait"));
            const spawned = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
            if (spawned._tag !== "Spawned") return yield* Effect.die("no child");
            yield* answer(models, spawned.session, text("ok"));
            yield* answer(models, R1, text("noted"));
            yield* until(R1, runEnds(2));
            return spawned.session;
          }),
        );
        yield* asUi(
          dir,
          models,
          Effect.asVoid(
            Effect.result(
              found(SessionsApi.actions.send, { child: before, prompt: "More work", session: R1 }),
            ),
          ),
          { loop: failingSend("pico/sessions") },
        );
        const after = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* models.next(before);
            return {
              jobs: (yield* jobsOf(R1)).jobs.filter(({ state }) => state === "running"),
              titled: (yield* readAll(before)).some(({ kind }) => kind === "title"),
            };
          }),
          { titles: true },
        );
        expect(after.jobs.map(({ title }) => title)).toStrictEqual([before]);
        expect(after.titled).toBe(false);
      }).pipe(Effect.scoped),
  );
});
