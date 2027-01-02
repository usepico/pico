import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Decision, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  I2,
  I3,
  onActionCall,
  readAll,
  replyWith,
  runEnds,
  S1,
  scriptedModels,
  started,
  tempDir,
  text,
  until,
  user,
  watchedTranscript,
} from "../../test/loop.ts";
import { callOf, idleSession, kinds, openRun, pausing } from "../../test/resume-runs.ts";

const { send } = LoopApi.actions;

const isKinds = Schema.is(
  Schema.Struct({ entries: Schema.Array(Schema.Struct({ kind: Schema.String })) }),
);

const writesInput = (input: unknown) =>
  isKinds(input) && input.entries.some(({ kind }) => kind === "input");

describe("the resume-runs hook", () => {
  it.effect("goes on with a message whose send was interrupted after the input was stored", () =>
    Effect.gen(function* () {
      const dir = yield* openRun;
      const models = yield* scriptedModels;
      const held = yield* watchedTranscript(I2);
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          const sending = yield* Effect.forkChild(
            Actions.call(send, { session: S1, id: I2, text: "还是不行" }),
          );
          yield* Deferred.await(held.committed);
          yield* Fiber.interrupt(sending);
          const request = yield* answer(models, text("换根线"));
          const retried = yield* Actions.call(send, { session: S1, id: I2, text: "还是不行" });
          return { request: request.input, retried, entries: yield* until(S1, runEnds(1)) };
        }),
        { dir, more: () => pausing, transcript: held.definition },
      );
      expect(seen.request.messages).toStrictEqual([user("打印机打印不了"), user("还是不行")]);
      expect(seen.retried._tag).toBe("Duplicate");
      expect(kinds(seen.entries)).toContain("resume");
      expect(models.seen).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("goes on in an idle session with a message whose send was interrupted", () =>
    Effect.gen(function* () {
      const dir = yield* idleSession;
      const models = yield* scriptedModels;
      const held = yield* watchedTranscript(I2);
      const request = yield* asUi(
        models,
        Effect.gen(function* () {
          const sending = yield* Effect.forkChild(
            Actions.call(send, { session: S1, id: I2, text: "再问一个" }),
          );
          yield* Deferred.await(held.committed);
          yield* Fiber.interrupt(sending);
          return (yield* answer(models, text("好"))).input;
        }),
        { dir, more: () => pausing, transcript: held.definition },
      );
      expect(request.messages.map(({ role }) => role)).toStrictEqual(["user", "assistant", "user"]);
      expect(request.messages.at(-1)).toStrictEqual(user("再问一个"));
    }).pipe(Effect.scoped),
  );

  it.effect("wakes nothing for a send whose write of the input failed", () =>
    Effect.gen(function* () {
      const dir = yield* openRun;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          const sent = yield* Effect.result(
            Actions.call(send, { session: S1, id: I2, text: "还是不行" }),
          );
          yield* TestClock.withLive(Effect.sleep("200 millis"));
          return { sent, entries: yield* readAll(S1) };
        }),
        {
          dir,
          more: () =>
            Effect.andThen(
              pausing,
              onActionCall((value) =>
                Effect.succeed(
                  value.call.action === TranscriptApi.actions.write.name &&
                    value.call.by === LoopApi.name &&
                    value.decision._tag === "Continue" &&
                    writesInput(value.decision.input)
                    ? { call: value.call, decision: Decision.block("cannot write") }
                    : value,
                ),
              ),
            ),
        },
      );
      expect(seen.sent._tag).toBe("Failure");
      expect(kinds(seen.entries)).toStrictEqual(["model", "input", "run-start"]);
      expect(models.seen).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "asks resume-tool-call, and runs no call again, for a paused run that a stored message woke",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const running = yield* Deferred.make<void>();
        const models1 = yield* scriptedModels;
        yield* asUi(
          models1,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models1, replyWith([callOf("c1", "lpq")]));
            yield* Deferred.await(running);
          }),
          {
            dir,
            more: () =>
              Hooks.on(
                LoopApi.hooks["tool-call"],
                () => Effect.andThen(Deferred.succeed(running, undefined), Effect.never),
                { stage: "extend" },
              ),
          },
        );
        const ran: Array<string> = [];
        const asked: Array<string> = [];
        const models = yield* scriptedModels;
        const held = yield* watchedTranscript(I2);
        const request = yield* asUi(
          models,
          Effect.gen(function* () {
            const sending = yield* Effect.forkChild(
              Actions.call(send, { session: S1, id: I2, text: "还是不行" }),
            );
            yield* Deferred.await(held.committed);
            yield* Fiber.interrupt(sending);
            return (yield* answer(models, text("好"))).input;
          }),
          {
            dir,
            transcript: held.definition,
            more: () =>
              Effect.andThen(
                pausing,
                Effect.andThen(
                  Hooks.on(
                    LoopApi.hooks["tool-call"],
                    (value) =>
                      Effect.as(
                        Effect.sync(() => ran.push(value.call.name)),
                        value,
                      ),
                    { stage: "extend" },
                  ),
                  Hooks.on(
                    LoopApi.hooks["resume-tool-call"],
                    (value) =>
                      Effect.succeed({
                        ...(asked.push(value.call.name), value),
                        result: { failed: false, text: "Checked." },
                      }),
                    { stage: "extend" },
                  ),
                ),
              ),
          },
        );
        expect([ran, asked]).toStrictEqual([[], ["lpq"]]);
        expect(request.messages.at(-1)).toStrictEqual(user("还是不行"));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "resumes a paused run as a resumed one when a second send woke it while the first was read back",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const running = yield* Deferred.make<void>();
        const models1 = yield* scriptedModels;
        yield* asUi(
          models1,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models1, replyWith([callOf("c1", "lpq")]));
            yield* Deferred.await(running);
          }),
          {
            dir,
            more: () =>
              Hooks.on(
                LoopApi.hooks["tool-call"],
                () => Effect.andThen(Deferred.succeed(running, undefined), Effect.never),
                { stage: "extend" },
              ),
          },
        );
        const ran: Array<string> = [];
        const asked: Array<string> = [];
        const models = yield* scriptedModels;
        const held = yield* watchedTranscript(I2);
        const reading = yield* Deferred.make<void>();
        const readBack = yield* Deferred.make<void>();
        const transcript: typeof held.definition = {
          ...held.definition,
          setup: () =>
            Effect.map(held.definition.setup(), (handlers) => ({
              ...handlers,
              read: {
                run: (read, call) =>
                  Effect.andThen(
                    read.session === S1 &&
                      read.after !== undefined &&
                      read.limit === undefined &&
                      read.where?.values.includes("input") === true &&
                      Deferred.isDoneUnsafe(held.committed) &&
                      !Deferred.isDoneUnsafe(reading)
                      ? Effect.andThen(
                          Deferred.succeed(reading, undefined),
                          Deferred.await(readBack),
                        )
                      : Effect.void,
                    handlers.read.run(read, call),
                  ),
              },
            })),
        };
        const request = yield* asUi(
          models,
          Effect.gen(function* () {
            const first = yield* Effect.forkChild(
              Actions.call(send, { session: S1, id: I2, text: "还是不行" }),
            );
            yield* Deferred.await(held.committed);
            yield* Fiber.interrupt(first);
            yield* Deferred.await(reading);
            yield* Actions.call(send, { session: S1, id: I3, text: "换根线也不行" });
            yield* Deferred.succeed(readBack, undefined);
            return (yield* answer(models, text("好"))).input;
          }),
          {
            dir,
            transcript,
            more: () =>
              Effect.andThen(
                pausing,
                Effect.andThen(
                  Hooks.on(
                    LoopApi.hooks["tool-call"],
                    (value) =>
                      Effect.as(
                        Effect.sync(() => ran.push(value.call.name)),
                        value,
                      ),
                    { stage: "extend" },
                  ),
                  Hooks.on(
                    LoopApi.hooks["resume-tool-call"],
                    (value) =>
                      Effect.succeed({
                        ...(asked.push(value.call.name), value),
                        result: { failed: false, text: "Checked." },
                      }),
                    { stage: "extend" },
                  ),
                ),
              ),
          },
        );
        expect([ran, asked]).toStrictEqual([[], ["lpq"]]);
        expect(request.messages.slice(-2)).toStrictEqual([user("还是不行"), user("换根线也不行")]);
      }).pipe(Effect.scoped),
  );
});
