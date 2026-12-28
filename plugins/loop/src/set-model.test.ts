import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import type { ModelRef } from "@usepico/models/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  calls,
  fable,
  gpt5,
  I1,
  I2,
  nextRequest,
  onActionCall,
  readAll,
  reply,
  runEnds,
  S1,
  S2,
  S9,
  scriptedModels,
  settle,
  shown,
  started,
  tempDir,
  text,
  transient,
  until,
  untilSleeping,
  user,
  watchedModels,
} from "../test/loop.ts";

const { archive, create, model, send } = LoopApi.actions;
const setModel = LoopApi.actions["set-model"];
const remove = LoopApi.actions.delete;

const gpt5High: ModelRef = { ...gpt5, effort: "high" };

const switchTo = (to: ModelRef) => Actions.call(setModel, { session: S1, model: to });
const modelNow = Actions.call(model, { session: S1 });

const kinds = (entries: ReadonlyArray<{ readonly kind: string }>) =>
  entries.map(({ kind }) => kind);

const switched = (to: ModelRef) => ({ kind: "model", key: null, data: { model: to } });

const said = (from: ModelRef, words: string) => ({
  role: "assistant",
  model: from,
  parts: [{ type: "text", text: words }],
});

const requestsTo = (seen: ReadonlyArray<{ readonly model: ModelRef }>) =>
  seen.map((request) => request.model);

describe("set-model", () => {
  it.effect(
    "answers Set with the new entry's seq and starts no run; model answers the new model, the next send's one request goes to it with the earlier conversation, and create with the session's id leaves it",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, text("先看一下电源"));
            yield* until(S1, runEnds(1));
            const set = yield* switchTo(gpt5);
            yield* settle;
            const after = yield* readAll(S1);
            const requestsAfterSet = models.seen.length;
            const now = yield* modelNow;
            const again = yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I2, text: "电源没问题" });
            yield* answer(models, { ...text("查墨盒"), model: gpt5 });
            yield* until(S1, runEnds(2));
            return { set, after, requestsAfterSet, now, again, last: yield* modelNow };
          }),
        );
        expect(seen.set).toStrictEqual({ _tag: "Set", seq: seen.after.at(-1)?.seq });
        expect(shown(seen.after).slice(4)).toStrictEqual([
          { kind: "run-end", key: null, data: { _tag: "Done" } },
          switched(gpt5),
        ]);
        expect(seen.requestsAfterSet).toBe(1);
        expect(seen.now).toStrictEqual({ model: gpt5 });
        expect(seen.again).toStrictEqual({ _tag: "Exists" });
        expect(seen.last).toStrictEqual({ model: gpt5 });
        expect(requestsTo(models.seen)).toStrictEqual([fable, gpt5]);
        expect(models.seen[1]?.messages).toStrictEqual([
          user("打印机打印不了"),
          said(fable, "先看一下电源"),
          user("电源没问题"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers Unchanged and writes nothing for the model the session has; the same model with another effort, or without one, is a change",
    () =>
      Effect.gen(function* () {
        const seen = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: gpt5 });
            const answers = [];
            for (const to of [gpt5, gpt5High, gpt5High, { ...gpt5, effort: "low" }, gpt5])
              answers.push((yield* switchTo(to))._tag);
            return { answers, entries: shown(yield* readAll(S1)) };
          }),
        );
        expect(seen.answers).toStrictEqual(["Unchanged", "Set", "Unchanged", "Set", "Set"]);
        expect(seen.entries.slice(1)).toStrictEqual([
          switched(gpt5High),
          switched({ ...gpt5, effort: "low" }),
          switched(gpt5),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers NoSession and writes nothing for a session that does not exist, and for one whose create has not written its model yet, which then keeps the model create writes",
    () =>
      Effect.gen(function* () {
        const seen = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            const unknown = yield* Actions.call(setModel, { session: S9, model: gpt5 });
            yield* Actions.call(TranscriptApi.actions.create, { id: S2, cwd: "/tmp/w" });
            const bare = yield* Actions.call(setModel, { session: S2, model: gpt5 });
            const entries = yield* readAll(S2);
            yield* Actions.call(create, { id: S2, cwd: "/tmp/w", model: fable });
            return {
              unknown,
              session: yield* Actions.call(TranscriptApi.actions.session, { session: S9 }),
              bare,
              entries,
              model: yield* Actions.call(model, { session: S2 }),
            };
          }),
        );
        expect(seen).toStrictEqual({
          unknown: { _tag: "NoSession" },
          session: null,
          bare: { _tag: "NoSession" },
          entries: [],
          model: { model: fable },
        });
      }).pipe(Effect.scoped),
  );

  it.effect("changes an archived session's model, which stays archived and starts no run", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(archive, { session: S1, archived: true });
          const set = yield* switchTo(gpt5);
          yield* settle;
          return {
            set: set._tag,
            now: yield* modelNow,
            entries: kinds(yield* readAll(S1)),
            archivedAgain: yield* Actions.call(archive, { session: S1, archived: true }),
          };
        }),
      );
      expect(seen).toStrictEqual({
        set: "Set",
        now: { model: gpt5 },
        entries: ["model", "archive", "model"],
        archivedAgain: { _tag: "Unchanged" },
      });
      expect(models.seen).toHaveLength(0);
    }).pipe(Effect.scoped),
  );

  it.effect("answers while an archived handler of the session still runs", () =>
    Effect.gen(function* () {
      const running = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const seen = yield* asUi(
        yield* scriptedModels,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          const archiving = yield* Effect.forkChild(
            Actions.call(archive, { session: S1, archived: true }),
          );
          yield* Deferred.await(running);
          const setting = yield* Effect.forkChild(switchTo(gpt5));
          yield* settle;
          const answered = setting.pollUnsafe() !== undefined;
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.join(archiving);
          return { answered, set: (yield* Fiber.join(setting))._tag };
        }),
        {
          more: () =>
            Hooks.on(
              LoopApi.hooks.archived,
              (value) =>
                Effect.as(
                  Effect.andThen(Deferred.succeed(running, undefined), Deferred.await(release)),
                  value,
                ),
              { stage: "extend" },
            ),
        },
      );
      expect(seen).toStrictEqual({ answered: true, set: "Set" });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers NoSession and writes nothing once a delete of the session has started, also when the delete starts after set-model read the session",
    () =>
      Effect.gen(function* () {
        const deleting = yield* Deferred.make<void>();
        const writing = yield* Deferred.make<void>();
        const seen = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(archive, { session: S1, archived: true });
            const racing = yield* Effect.forkChild(switchTo(gpt5));
            yield* Deferred.await(writing);
            yield* Effect.flip(
              Effect.andThen(Actions.call(remove, { session: S1 }), Effect.die("it answered")),
            );
            yield* Deferred.succeed(deleting, undefined);
            return {
              raced: yield* Fiber.join(racing),
              later: yield* switchTo(gpt5),
              entries: kinds(yield* readAll(S1)),
            };
          }),
          {
            more: () =>
              Effect.andThen(
                Hooks.on(LoopApi.hooks.deleted, () => Effect.fail("disk full"), {
                  stage: "extend",
                }),
                onActionCall((value) =>
                  value.call.action === TranscriptApi.actions.write.name &&
                  value.call.chain.some(({ action }) => action === setModel.name)
                    ? Effect.as(
                        Effect.andThen(
                          Deferred.succeed(writing, undefined),
                          Deferred.await(deleting),
                        ),
                        value,
                      )
                    : Effect.succeed(value),
                ),
              ),
          },
        );
        expect(seen).toStrictEqual({
          raced: { _tag: "NoSession" },
          later: { _tag: "NoSession" },
          entries: ["model", "archive", "archive"],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "when another set-model changes the model between its read and its write, reads the session again: writes its own model after the other's, or answers Unchanged when both set the same one",
    () =>
      Effect.gen(function* () {
        const overtakenBy = (other: ModelRef) =>
          Effect.gen(function* () {
            const writing = yield* Deferred.make<void>();
            const release = yield* Deferred.make<void>();
            const holdFirstWrite = onActionCall((value) =>
              value.call.action === TranscriptApi.actions.write.name &&
              value.call.chain.some(({ action }) => action === setModel.name)
                ? Effect.flatMap(Deferred.succeed(writing, undefined), (first) =>
                    first ? Effect.as(Deferred.await(release), value) : Effect.succeed(value),
                  )
                : Effect.succeed(value),
            );
            return yield* asUi(
              yield* scriptedModels,
              Effect.gen(function* () {
                yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
                const held = yield* Effect.forkChild(switchTo(gpt5));
                yield* Deferred.await(writing);
                const overtaking = yield* switchTo(other);
                yield* Deferred.succeed(release, undefined);
                const answers = [overtaking, yield* Fiber.join(held)];
                const entries = (yield* readAll(S1)).slice(1);
                return { answers, seqs: entries.map(({ seq }) => seq), entries: shown(entries) };
              }),
              { more: () => holdFirstWrite },
            );
          });
        const different = yield* overtakenBy(gpt5High);
        expect(different.entries).toStrictEqual([switched(gpt5High), switched(gpt5)]);
        expect(different.answers).toStrictEqual(
          different.seqs.map((seq) => ({ _tag: "Set", seq })),
        );
        const same = yield* overtakenBy(gpt5);
        expect(same.entries).toStrictEqual([switched(gpt5)]);
        expect(same.answers).toStrictEqual([
          { _tag: "Set", seq: same.seqs[0] },
          { _tag: "Unchanged" },
        ]);
      }).pipe(Effect.scoped),
  );
});

describe("set-model during a run", () => {
  it.effect(
    "answers while a tool runs, and the tool's result goes to the new model in the same run",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const running = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, calls("lpstat", {}));
            yield* Deferred.await(running);
            const set = yield* switchTo(gpt5);
            yield* Deferred.succeed(release, undefined);
            yield* answer(models, { ...text("打印机好了"), model: gpt5 });
            return { set: set._tag, entries: yield* until(S1, runEnds(1)) };
          }),
          {
            more: () =>
              Hooks.on(
                LoopApi.hooks["tool-call"],
                (value) =>
                  Effect.as(
                    Effect.andThen(Deferred.succeed(running, undefined), Deferred.await(release)),
                    { ...value, result: { failed: false, text: "idle" } },
                  ),
                { stage: "extend" },
              ),
          },
        );
        expect(seen.set).toBe("Set");
        expect(kinds(seen.entries).slice(2)).toStrictEqual([
          "run-start",
          "model-result",
          "model",
          "tool-result",
          "model-result",
          "run-end",
        ]);
        expect(requestsTo(models.seen)).toStrictEqual([fable, gpt5]);
        expect(models.seen[1]?.messages.at(-1)).toStrictEqual({
          role: "result",
          call: "call_1",
          failed: false,
          parts: [{ type: "text", text: "idle" }],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "neither cancels nor repeats a request already sent: its reply is written and ends the run, and the next run calls the new model",
    () =>
      Effect.gen(function* () {
        const models = yield* watchedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            const sent = yield* nextRequest(models);
            const set = yield* switchTo(gpt5);
            yield* settle;
            const requestsAfterSet = models.seen.length;
            yield* reply(sent, text("先看一下电源"));
            const entries = yield* Effect.raceFirst(
              until(S1, runEnds(1)),
              Effect.andThen(nextRequest(models), Effect.die("the request was repeated")),
            );
            yield* Actions.call(send, { session: S1, id: I2, text: "电源没问题" });
            yield* answer(models, { ...text("查墨盒"), model: gpt5 });
            yield* until(S1, runEnds(2));
            return { set: set._tag, requestsAfterSet, entries: shown(entries) };
          }),
        );
        expect(seen.set).toBe("Set");
        expect(seen.requestsAfterSet).toBe(1);
        expect(seen.entries.slice(1)).toStrictEqual([
          { kind: "input", key: I1, data: { from: "test/ui", text: "打印机打印不了" } },
          { kind: "run-start", key: null, data: {} },
          switched(gpt5),
          {
            kind: "model-result",
            key: null,
            data: { ...text("先看一下电源"), seen: expect.any(Number), startedAt: 0 },
          },
          { kind: "run-end", key: null, data: { _tag: "Done" } },
        ]);
        expect(requestsTo(models.seen)).toStrictEqual([fable, gpt5]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves a request whose request handlers still run on the model they were given; the next request goes to the new model",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const preparing = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const given: Array<ModelRef> = [];
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* Deferred.await(preparing);
            const set = yield* switchTo(gpt5);
            const requestsAtSet = models.seen.length;
            yield* Deferred.succeed(release, undefined);
            yield* answer(models, text("先看一下电源"));
            yield* until(S1, runEnds(1));
            yield* Actions.call(send, { session: S1, id: I2, text: "电源没问题" });
            yield* answer(models, { ...text("查墨盒"), model: gpt5 });
            yield* until(S1, runEnds(2));
            return { set: set._tag, requestsAtSet };
          }),
          {
            more: () =>
              Hooks.on(
                LoopApi.hooks.request,
                (value) =>
                  Effect.gen(function* () {
                    given.push(value.model);
                    yield* Deferred.succeed(preparing, undefined);
                    yield* Deferred.await(release);
                    return value;
                  }),
                { stage: "extend" },
              ),
          },
        );
        expect(seen).toStrictEqual({ set: "Set", requestsAtSet: 0 });
        expect(given).toStrictEqual([fable, gpt5]);
        expect(requestsTo(models.seen)).toStrictEqual([fable, gpt5]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "when the reply to a request already sent asks for a tool, the tool's result goes to the new model in the same run, and the request is neither cancelled nor repeated",
    () =>
      Effect.gen(function* () {
        const models = yield* watchedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            const sent = yield* nextRequest(models);
            yield* switchTo(gpt5);
            yield* settle;
            const requestsAfterSet = models.seen.length;
            yield* reply(sent, calls("lpstat", {}));
            yield* answer(models, { ...text("打印机好了"), model: gpt5 });
            return { requestsAfterSet, entries: yield* until(S1, runEnds(1)) };
          }),
          {
            more: () =>
              Hooks.on(
                LoopApi.hooks["tool-call"],
                (value) => Effect.succeed({ ...value, result: { failed: false, text: "idle" } }),
                { stage: "extend" },
              ),
          },
        );
        expect(seen.requestsAfterSet).toBe(1);
        expect(kinds(seen.entries).slice(2)).toStrictEqual([
          "run-start",
          "model",
          "model-result",
          "tool-result",
          "model-result",
          "run-end",
        ]);
        expect(requestsTo(models.seen)).toStrictEqual([fable, gpt5]);
        expect(models.seen[1]?.messages.slice(1)).toStrictEqual([
          {
            role: "assistant",
            model: fable,
            parts: [{ type: "call", id: "call_1", name: "lpstat", input: {} }],
          },
          {
            role: "result",
            call: "call_1",
            failed: false,
            parts: [{ type: "text", text: "idle" }],
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "while the run waits to retry, sends the retry to the new model when the wait ends, and the attempts before it still count: the next wait is 4 s",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const counts = yield* asUi(
          models,
          Effect.gen(function* () {
            const counts: Array<number> = [];
            yield* started;
            yield* answer(models, transient());
            yield* untilSleeping(2000);
            yield* switchTo(gpt5);
            yield* TestClock.adjust(1999);
            counts.push(models.seen.length);
            yield* TestClock.adjust(1);
            yield* answer(models, transient());
            yield* untilSleeping(4000);
            yield* TestClock.adjust(4000);
            yield* answer(models, { ...text("先看一下电源"), model: gpt5 });
            yield* until(S1, runEnds(1));
            return counts;
          }),
        );
        expect(counts).toStrictEqual([1]);
        expect(requestsTo(models.seen)).toStrictEqual([fable, gpt5, gpt5]);
      }).pipe(Effect.scoped),
  );
});

describe("set-model before a restart", () => {
  it.effect("holds after it: model answers the new model and the next request goes to it", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const before = yield* scriptedModels;
      yield* asUi(
        before,
        Effect.gen(function* () {
          yield* started;
          yield* answer(before, text("先看一下电源"));
          yield* until(S1, runEnds(1));
          yield* switchTo(gpt5);
        }),
        { dir },
      );
      const models = yield* scriptedModels;
      const now = yield* asUi(
        models,
        Effect.gen(function* () {
          const now = yield* modelNow;
          yield* Actions.call(send, { session: S1, id: I2, text: "电源没问题" });
          yield* answer(models, { ...text("查墨盒"), model: gpt5 });
          yield* until(S1, runEnds(2));
          return now;
        }),
        { dir },
      );
      expect(now).toStrictEqual({ model: gpt5 });
      expect(requestsTo(models.seen)).toStrictEqual([gpt5]);
    }).pipe(Effect.scoped),
  );
});
