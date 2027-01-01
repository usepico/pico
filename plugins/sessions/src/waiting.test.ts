import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import { Action, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { replyWith } from "@usepico/models/testing";
import { ToolsApi } from "@usepico/tools/api";
import { transcript } from "@usepico/transcript";
import { SessionId, Seq } from "@usepico/transcript/api";
import {
  answer,
  calls,
  I2,
  I3,
  inputsFrom,
  jobsOf,
  R1,
  reply,
  runEnds,
  scriptedModels,
  spawnVia,
  started,
  tempDir,
  text,
  until,
} from "../test/sessions.ts";
import { asUi, begin, end, seqOf, settled, settledInASecond } from "../test/settled.ts";

const AskerApi = Plugin.api("acme/asker", {
  actions: {
    ask: Action.define({
      description: "Ask the user.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.String,
    }),
  },
});

const gates: Array<Deferred.Deferred<void>> = [];

const asker = Plugin.define(AskerApi, {
  requires: [ToolsApi, LoopApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        ToolsApi.hooks.register,
        (groups) =>
          Effect.succeed([
            ...groups,
            {
              group: "asker",
              description: "Ask the user",
              tools: [
                {
                  tool: "ask",
                  action: AskerApi.actions.ask.name,
                  mode: "eager" as const,
                  context: ["session" as const],
                },
              ],
            },
          ]),
        { stage: "extend" },
      );
      return {
        ask: {
          run: ({ session }) =>
            Effect.gen(function* () {
              yield* Actions.call(LoopApi.actions["wait-for-user"], { session });
              const gate = gates.shift();
              if (gate !== undefined) yield* Deferred.await(gate);
              return "Asked.";
            }),
        },
      };
    }),
});

const asking = (question: string) =>
  replyWith([...text(question).content, ...calls("ask", {}).content]);

const waiting = (reply: string | null) => ({
  _tag: "Settled",
  end: { _tag: "WaitingForUser" },
  reply,
});

describe("a session that waits for the user", () => {
  it.effect(
    "is not waiting when the user's answer and its run land while the question is being looked up",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const reached = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        let held = false;
        const gated: typeof transcript = {
          ...transcript,
          setup: () =>
            Effect.map(transcript.setup(), (handlers) => ({
              ...handlers,
              read: {
                run: (input, call) => {
                  const asksQuestion =
                    call.by === "pico/sessions" &&
                    input.where?._tag === "In" &&
                    input.where.values.includes("wait-for-user");
                  if (!asksQuestion || held) return handlers.read.run(input, call);
                  held = true;
                  return Effect.andThen(
                    Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(release)),
                    handlers.read.run(input, call),
                  );
                },
              },
            })),
        };
        const done = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const after = yield* seqOf(started(R1, dir));
            yield* answer(models, R1, asking("Which printer?"));
            yield* until(R1, runEnds(1));
            const looking = yield* Effect.forkChild(settled(after, 30));
            yield* Deferred.await(reached);
            yield* Actions.call(LoopApi.actions.send, {
              session: R1,
              id: I3,
              text: "the cheap one",
            });
            yield* answer(models, R1, text("Using the cheap one."));
            yield* until(R1, runEnds(2));
            yield* Deferred.succeed(release, undefined);
            return yield* Fiber.join(looking);
          }),
          { more: [asker], transcript: gated },
        );
        expect(done).toStrictEqual({
          _tag: "Settled",
          end: { _tag: "Done" },
          reply: "Using the cheap one.",
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is settled at once while its job runs, and after a restart or a notice that ran another run to Done, until the user answers",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const before = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const after = yield* seqOf(started(R1, dir));
            yield* begin(R1);
            yield* answer(models, R1, asking("Which printer?"));
            yield* until(R1, runEnds(1));
            const atOnce = yield* settledInASecond(after);
            yield* end("scan finished");
            yield* answer(models, R1, text("noted"));
            yield* until(R1, runEnds(2));
            return { after, atOnce, afterNotice: yield* settledInASecond(after) };
          }),
          { more: [asker] },
        );
        const again = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          again,
          Effect.gen(function* () {
            const afterRestart = yield* settledInASecond(before.after);
            const answered = yield* seqOf(
              Actions.call(LoopApi.actions.send, { session: R1, id: I3, text: "the cheap one" }),
            );
            yield* answer(again, R1, text("Using the cheap one."));
            return { afterRestart, done: yield* settled(answered) };
          }),
          { more: [asker] },
        );
        expect([before.atOnce, before.afterNotice, seen.afterRestart]).toStrictEqual([
          waiting("Which printer?"),
          waiting("Which printer?"),
          waiting("Which printer?"),
        ]);
        expect(seen.done).toStrictEqual({
          _tag: "Settled",
          end: { _tag: "Done" },
          reply: "Using the cheap one.",
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is a child whose job ends done with a report that it waits and has not finished, and does not keep its parent unsettled",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const after = yield* seqOf(started(R1, dir));
            const { child } = yield* spawnVia(models, R1, { prompt: "Print it", cwd: dir });
            if (child === undefined) return yield* Effect.die("no child");
            yield* answer(models, child, asking("Which printer?"));
            yield* answer(models, R1, text("Waiting for the report."));
            yield* answer(models, R1, text("The child asks which printer."));
            const parent = yield* until(R1, runEnds(2));
            const childAnswer = yield* settled(after, 60, child);
            return {
              child,
              parent: yield* settled(after),
              childAnswer,
              reports: inputsFrom(parent, "pico/jobs"),
              jobs: (yield* jobsOf(R1)).jobs.map(({ state }) => state),
            };
          }),
          { more: [asker] },
        );
        expect(bodies(seen.reports.map(({ text }) => text))).toStrictEqual([
          `Session ${seen.child} stopped after 1 run since its last report and is waiting for the user. It has not finished. It goes on when the user answers in that session or when you send the answer with session_send, and it reports again then.\nRun 1 asked the user and stopped.\nIts last reply:\nWhich printer?`,
        ]);
        expect(seen.jobs).toStrictEqual(["done"]);
        expect(seen.parent).toMatchObject({ _tag: "Settled", end: { _tag: "Done" } });
        expect(seen.childAnswer).toStrictEqual(waiting("Which printer?"));
      }).pipe(Effect.scoped),
  );

  it.effect("answers with the question when a notice already started the run that follows it", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const atOnce = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          const after = yield* seqOf(started(R1, dir));
          const held = yield* models.next(R1);
          yield* Actions.call(LoopApi.actions.notify, {
            session: R1,
            id: I2,
            text: "job done",
            start: Seq.make(0),
          });
          yield* reply(held, asking("Which printer?"));
          yield* models.next(R1);
          return yield* settledInASecond(after);
        }),
        { more: [asker] },
      );
      expect(atOnce).toStrictEqual(waiting("Which printer?"));
    }).pipe(Effect.scoped),
  );

  const waits = (child: SessionId) =>
    `Session ${child} stopped after 1 run since its last report and is waiting for the user. It has not finished. It goes on when the user answers in that session or when you send the answer with session_send, and it reports again then.`;
  const bodies = (reports: ReadonlyArray<string>) =>
    reports.map((report) => report.split("\n").slice(1).join("\n"));

  it.effect(
    "reports a child that asks while a notice is on its way as waiting, in one report with the run the notice started",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const { child } = yield* spawnVia(models, R1, { prompt: "Print it", cwd: dir });
            if (child === undefined) return yield* Effect.die("no child");
            const held = yield* models.next(child);
            yield* Actions.call(LoopApi.actions.notify, {
              session: child,
              id: I2,
              text: "job done",
              start: Seq.make(0),
            });
            yield* reply(held, asking("Which printer?"));
            yield* answer(models, child, text("noted"));
            yield* answer(models, R1, text("Waiting for the report."));
            yield* answer(models, R1, text("The child asks which printer."));
            const parent = yield* until(R1, runEnds(2));
            return { child, reports: inputsFrom(parent, "pico/jobs").map(({ text }) => text) };
          }),
          { more: [asker] },
        );
        expect(bodies(seen.reports)).toStrictEqual([
          `Session ${seen.child} stopped after 2 runs since its last report and is waiting for the user. It has not finished. It goes on when the user answers in that session or when you send the answer with session_send, and it reports again then.\nRun 1 asked the user and stopped.\nIts last reply:\nWhich printer?\nRun 2 final reply:\nnoted`,
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "reports a run that a job of the waiting child started as waiting too, until the user answers, and as finished after",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const { child } = yield* spawnVia(models, R1, { prompt: "Print it", cwd: dir });
            if (child === undefined) return yield* Effect.die("no child");
            yield* begin(child);
            yield* answer(models, child, asking("Which printer?"));
            yield* answer(models, R1, text("Waiting for the report."));
            yield* answer(models, R1, text("The child asks which printer."));
            yield* until(R1, runEnds(2));
            yield* end("scan finished");
            yield* answer(models, child, text("noted"));
            yield* answer(models, R1, text("The child noted the scan."));
            yield* until(R1, runEnds(3));
            yield* Actions.call(LoopApi.actions.send, {
              session: child,
              id: I3,
              text: "the cheap one",
            });
            yield* answer(models, child, text("Using the cheap one."));
            yield* answer(models, R1, text("The child went on."));
            const parent = yield* until(R1, runEnds(4));
            return { child, reports: inputsFrom(parent, "pico/jobs").map(({ text }) => text) };
          }),
          { more: [asker] },
        );
        expect(bodies(seen.reports)).toStrictEqual([
          `${waits(seen.child)}\nRun 1 asked the user and stopped.\nIts last reply:\nWhich printer?`,
          `${waits(seen.child)}\nRun 1 final reply:\nnoted`,
          `Session ${seen.child} finished 1 run since its last report.\nRun 1 final reply:\nUsing the cheap one.`,
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not settle a parent while its waiting child has a job running, and settles it once the job's report has gone through",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const after = yield* seqOf(started(R1, dir));
            const { child } = yield* spawnVia(models, R1, { prompt: "Print it", cwd: dir });
            if (child === undefined) return yield* Effect.die("no child");
            yield* begin(child);
            yield* answer(models, child, asking("Which printer?"));
            yield* answer(models, R1, text("Waiting for the report."));
            yield* answer(models, R1, text("The child asks which printer."));
            yield* until(R1, runEnds(2));
            const running = yield* settledInASecond(after);
            yield* end("scan finished");
            yield* answer(models, child, text("noted"));
            yield* answer(models, R1, text("The child noted the scan."));
            return { running, done: yield* settled(after) };
          }),
          { more: [asker] },
        );
        expect(seen.running).toStrictEqual({ _tag: "TimedOut" });
        expect(seen.done).toStrictEqual({
          _tag: "Settled",
          end: { _tag: "Done" },
          reply: "The child noted the scan.",
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps answering the first question while the run a notice started asks again and has not returned, and after that run is interrupted",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const first = yield* Deferred.make<void>();
        yield* Deferred.succeed(first, undefined);
        gates.push(first, yield* Deferred.make<void>());
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const after = yield* seqOf(started(R1, dir));
            yield* answer(models, R1, asking("Which printer?"));
            yield* until(R1, runEnds(1));
            yield* Actions.call(LoopApi.actions.notify, {
              session: R1,
              id: I2,
              text: "job done",
              start: Seq.make(0),
            });
            yield* answer(models, R1, asking("Which printer again?"));
            yield* until(
              R1,
              (all) => all.filter(({ kind }) => kind === "wait-for-user").length === 2,
            );
            const open = yield* settledInASecond(after);
            yield* Actions.call(LoopApi.actions.interrupt, { session: R1 });
            return { open, interrupted: yield* settledInASecond(after) };
          }),
          { more: [asker] },
        );
        expect([seen.open, seen.interrupted]).toStrictEqual([
          waiting("Which printer?"),
          waiting("Which printer?"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers with the question when the user's message came in after the model request was sent and before the tool asked",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const atOnce = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const held = yield* models.next(R1);
            const after = yield* seqOf(
              Actions.call(LoopApi.actions.send, { session: R1, id: I3, text: "the cheap one" }),
            );
            yield* reply(held, asking("Which printer?"));
            yield* models.next(R1);
            return yield* settledInASecond(after);
          }),
          { more: [asker] },
        );
        expect(atOnce).toStrictEqual(waiting("Which printer?"));
      }).pipe(Effect.scoped),
  );
});
