import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { type ActionFailed, Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import type { ModelRef } from "@usepico/models/api";
import { transcript } from "@usepico/transcript";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  calls,
  fable,
  gpt5,
  I2,
  onActionCall,
  runEnds,
  S1,
  S2,
  S9,
  scriptedModels,
  started,
  tempDir,
  text,
  until,
} from "../test/loop.ts";

const { archive, create, model, send } = LoopApi.actions;
const setModel = LoopApi.actions["set-model"];
const watchModel = LoopApi.actions["watch-model"];
const remove = LoopApi.actions.delete;
const { follow, read } = TranscriptApi.actions;

const gpt5High: ModelRef = { ...gpt5, effort: "high" };
const gpt5Low: ModelRef = { ...gpt5, effort: "low" };

const createOn = (session: SessionId, first: ModelRef) =>
  Actions.call(create, { id: session, cwd: "/tmp/w", model: first });
const switchTo = (to: ModelRef, session: SessionId = S1) =>
  Actions.call(setModel, { session, model: to });
const watching = Actions.subscribe(watchModel, { session: S1 });

const itemsOf = <A>(stream: Stream.Stream<A, ActionFailed>) =>
  Effect.gen(function* () {
    const items = yield* Queue.unbounded<A>();
    yield* Effect.forkScoped(Stream.runForEach(stream, (item) => Queue.offer(items, item)));
    return Queue.take(items);
  });

describe("watch-model", () => {
  it.effect(
    "first delivers what model answers, then each model set-model sets, with its effort; nothing for a model the session has already or for a switch of another session",
    () =>
      Effect.gen(function* () {
        const seen = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* createOn(S1, fable);
            yield* createOn(S2, fable);
            const now = yield* Actions.call(model, { session: S1 });
            const next = yield* itemsOf(yield* watching);
            const items = [yield* next];
            yield* switchTo(gpt5High);
            items.push(yield* next);
            const unchanged = yield* switchTo(gpt5High);
            const other = yield* switchTo(gpt5, S2);
            yield* switchTo(gpt5Low);
            items.push(yield* next);
            return { now, items, answers: [unchanged._tag, other._tag] };
          }),
        );
        expect(seen.items).toStrictEqual([
          { model: fable },
          { model: gpt5High },
          { model: gpt5Low },
        ]);
        expect(seen.items[0]).toStrictEqual(seen.now);
        expect(seen.answers).toStrictEqual(["Unchanged", "Set"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts with the model set last, not one the session had before, also after a restart",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const firstTwo = Effect.gen(function* () {
          const items = yield* watching;
          yield* switchTo(gpt5Low);
          return yield* Stream.runCollect(Stream.take(items, 2));
        });
        const before = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* createOn(S1, fable);
            yield* switchTo(gpt5);
            const items = yield* firstTwo;
            yield* switchTo(gpt5High);
            return items;
          }),
          { dir },
        );
        const after = yield* asUi(yield* scriptedModels, firstTwo, { dir });
        expect(before).toStrictEqual([{ model: gpt5 }, { model: gpt5Low }]);
        expect(after).toStrictEqual([{ model: gpt5High }, { model: gpt5Low }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "delivers nothing for the inputs, replies and tool results of a run, also of one before it started",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, calls("lpstat", {}));
            yield* answer(models, text("打印机好了"));
            yield* until(S1, runEnds(1));
            const next = yield* itemsOf(yield* watching);
            const items = [yield* next];
            yield* Actions.call(send, { session: S1, id: I2, text: "还是不行" });
            yield* answer(models, calls("lpstat", {}));
            yield* answer(models, text("查墨盒"));
            const entries = yield* until(S1, runEnds(2));
            yield* switchTo(gpt5);
            items.push(yield* next);
            return { items, kinds: entries.map(({ kind }) => kind) };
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
        const run = [
          "input",
          "run-start",
          "model-result",
          "tool-result",
          "model-result",
          "run-end",
        ];
        expect(seen.kinds).toStrictEqual(["model", ...run, ...run]);
        expect(seen.items).toStrictEqual([{ model: fable }, { model: gpt5 }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends on the new model when set-model runs while the stream starts: before it read the current model, or after it read that and before it follows the changes",
    () =>
      Effect.gen(function* () {
        const switchedAt = (point: string) =>
          Effect.gen(function* () {
            const reached = yield* Deferred.make<void>();
            const release = yield* Deferred.make<void>();
            return yield* asUi(
              yield* scriptedModels,
              Effect.gen(function* () {
                yield* createOn(S1, fable);
                const starting = yield* Effect.forkScoped(watching);
                yield* Deferred.await(reached);
                yield* switchTo(gpt5);
                yield* Deferred.succeed(release, undefined);
                const next = yield* itemsOf(yield* Fiber.join(starting));
                const items = [yield* next];
                while (items.at(-1)?.model.model !== gpt5.model) items.push(yield* next);
                yield* switchTo(gpt5High);
                items.push(yield* next);
                return items;
              }),
              {
                more: () =>
                  onActionCall((value) =>
                    value.call.action === point &&
                    value.call.chain.some(({ action }) => action === watchModel.name)
                      ? Effect.as(
                          Effect.andThen(
                            Deferred.succeed(reached, undefined),
                            Deferred.await(release),
                          ),
                          value,
                        )
                      : Effect.succeed(value),
                  ),
              },
            );
          });
        expect(yield* switchedAt(read.name)).toStrictEqual([{ model: gpt5 }, { model: gpt5High }]);
        expect(yield* switchedAt(follow.name)).toStrictEqual([
          { model: fable },
          { model: gpt5 },
          { model: gpt5High },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "delivers each model in the order set to every reader, also to one that reads none until the last is set",
    () =>
      Effect.gen(function* () {
        const seen = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* createOn(S1, fable);
            const next = yield* itemsOf(yield* watching);
            const slow = yield* watching;
            const items = [yield* next];
            for (const to of [gpt5, gpt5High, gpt5Low, fable]) {
              yield* switchTo(to);
              items.push(yield* next);
            }
            return { items, slow: yield* Stream.runCollect(Stream.take(slow, 5)) };
          }),
        );
        const all = [fable, gpt5, gpt5High, gpt5Low, fable].map((each) => ({ model: each }));
        expect(seen.items).toStrictEqual(all);
        expect(seen.slow).toStrictEqual(all);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails, naming the session, when no session has the id and when the session has entries but no model",
    () =>
      Effect.gen(function* () {
        const failures = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* Actions.call(TranscriptApi.actions.create, { id: S2, cwd: "/tmp/w" });
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S2,
              entries: [{ kind: "note", data: "written by another plugin" }],
            });
            return yield* Effect.forEach([S9, S2], (session) =>
              Effect.match(Actions.subscribe(watchModel, { session }), {
                onFailure: ({ message }) => message,
                onSuccess: () => "subscribed",
              }),
            );
          }),
        );
        expect(failures).toStrictEqual([
          `no session with a model has the id ${S9}`,
          `no session with a model has the id ${S2}`,
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends when the session is deleted, without the model of a session created with its id right after",
    () =>
      Effect.gen(function* () {
        const seen = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* createOn(S1, fable);
            const items = yield* watching;
            const collecting = yield* Effect.forkScoped(Stream.runCollect(items));
            yield* Actions.call(archive, { session: S1, archived: true });
            const deleted = yield* Actions.call(remove, { session: S1 });
            const created = yield* createOn(S1, gpt5);
            return {
              answers: [deleted._tag, created._tag],
              items: yield* Fiber.join(collecting),
              now: yield* Stream.runCollect(Stream.take(yield* watching, 1)),
            };
          }),
        );
        expect(seen).toStrictEqual({
          answers: ["Deleted", "Created"],
          items: [{ model: fable }],
          now: [{ model: gpt5 }],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends for a reader that is behind when the session is deleted, after the oldest models set before the delete at most and none of a new session with its id",
    () =>
      Effect.gen(function* () {
        const later = ["1", "2", "3", "4", "5", "6"].map((effort) => ({ ...gpt5, effort }));
        const items = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* createOn(S1, fable);
            const behind = yield* watching;
            for (const to of later) yield* switchTo(to);
            yield* Actions.call(archive, { session: S1, archived: true });
            yield* Actions.call(remove, { session: S1 });
            yield* createOn(S1, gpt5High);
            return yield* Stream.runCollect(behind);
          }),
        );
        const set = [fable, ...later].map((each) => ({ model: each }));
        expect(items).toStrictEqual(set.slice(0, items.length));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stops following the session once its reader is gone, also one that left changes unread",
    () =>
      Effect.gen(function* () {
        const following = new Set<object>();
        const counted: typeof transcript = {
          ...transcript,
          setup: (settings) =>
            Effect.map(transcript.setup(settings), (handlers) => ({
              ...handlers,
              follow: {
                run: (input, call) =>
                  Effect.andThen(
                    Effect.acquireRelease(
                      Effect.sync(() => {
                        const one = {};
                        following.add(one);
                        return one;
                      }),
                      (one) => Effect.sync(() => following.delete(one)),
                    ),
                    handlers.follow.run(input, call),
                  ),
              },
            })),
        };
        const seen = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* createOn(S1, fable);
            const open = yield* Effect.scoped(
              Effect.gen(function* () {
                const next = yield* itemsOf(yield* watching);
                yield* next;
                yield* Effect.asVoid(watching);
                for (const to of [gpt5, gpt5High, gpt5Low]) yield* switchTo(to);
                return following.size;
              }),
            );
            return { open, left: following.size };
          }),
          { transcript: counted },
        );
        expect(seen).toStrictEqual({ open: 2, left: 0 });
      }).pipe(Effect.scoped),
  );
});
