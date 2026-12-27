import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { transcript } from "@usepico/transcript";
import { Seq, TranscriptApi } from "@usepico/transcript/api";
import { UnreadApi } from "../src/api.ts";
import {
  answer,
  asker,
  asking,
  asUnread,
  client,
  endOf,
  fable,
  firstList,
  I1,
  I2,
  nextRequest,
  reply,
  runEnds,
  S1,
  S2,
  S9,
  scriptedModels,
  settle,
  tempDir,
  text,
  until,
} from "../test/unread.ts";

const { create, send } = LoopApi.actions;

const finish = (
  models: Parameters<typeof answer>[0],
  session: typeof S1,
  id: typeof I1,
  count: number,
) =>
  Effect.gen(function* () {
    yield* Actions.call(send, { session, id, text: "go" });
    yield* answer(models, text("done"));
    yield* until(session, runEnds(count));
  });

describe("pico/unread when it starts", () => {
  it.effect(
    "counts a session that ended before it was first on as read, also after a restart, and a session that ends while it is off as unread once it is on again",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUnread(
          models,
          Effect.gen(function* () {
            for (const id of [S1, S2, S9]) {
              yield* Actions.call(create, { id, cwd: "/tmp/w", model: fable });
              yield* finish(models, id, I1, 1);
            }
          }),
          { dir, on: false },
        );
        for (let round = 0; round < 2; round += 1) {
          expect(
            yield* asUnread(
              yield* scriptedModels,
              Effect.andThen(
                Actions.call(UnreadApi.actions.read, { session: S1, through: Seq.make(1) }),
                firstList,
              ),
              { dir },
            ),
          ).toStrictEqual([]);
        }
        yield* asUnread(models, finish(models, S2, I2, 2), { dir, on: false });
        const marked = yield* asUnread(yield* scriptedModels, firstList, { dir });
        expect(marked.map(({ session, mark }) => [session, mark])).toStrictEqual([[S2, "unread"]]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps a position that was reported across a restart", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      yield* asUnread(
        models,
        Effect.gen(function* () {
          const a = yield* client;
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* finish(models, S1, I1, 1);
          yield* a.row(S1, { mark: "unread" });
          const end = yield* endOf(S1);
          yield* Actions.call(UnreadApi.actions.read, { session: S1, through: end });
          yield* a.none(S1);
        }),
        { dir },
      );
      expect(yield* asUnread(yield* scriptedModels, firstList, { dir })).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "starts again when it cannot read where it starts, and lists and answers once it can, still marking a run that ends after the start",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        let failures = 2;
        const flaky: typeof transcript = {
          ...transcript,
          setup: (settings) =>
            Effect.map(transcript.setup(settings), (handlers) => ({
              ...handlers,
              head: {
                run: (request, call) =>
                  failures-- > 0 ? Effect.die("head failed") : handlers.head.run(request, call),
              },
            })),
        };
        const answers = yield* asUnread(
          models,
          Effect.gen(function* () {
            yield* settle;
            yield* TestClock.adjust("1 second");
            const a = yield* client;
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            const early = yield* Actions.call(UnreadApi.actions.read, {
              session: S1,
              through: Seq.make(1),
            });
            yield* finish(models, S1, I1, 1);
            yield* a.row(S1, { mark: "unread" });
            return { early, failures };
          }),
          { transcript: flaky },
        );
        expect(answers).toMatchObject({ early: { _tag: "Read" }, failures: -1 });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "deletes a session while a report waits for the start that cannot read where it starts yet",
    () =>
      Effect.gen(function* () {
        const unreadable: typeof transcript = {
          ...transcript,
          setup: (settings) =>
            Effect.map(transcript.setup(settings), (handlers) => ({
              ...handlers,
              head: { run: () => Effect.die("head failed") },
            })),
        };
        const deleted = yield* asUnread(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
            const reader = yield* Effect.forkChild(
              Actions.call(
                UnreadApi.actions.read,
                { session: S1, through: Seq.make(1) },
                { timeout: Duration.seconds(30) },
              ),
            );
            yield* settle;
            const deleting = yield* Effect.forkChild(
              Actions.call(LoopApi.actions.delete, { session: S1 }),
            );
            yield* settle;
            yield* TestClock.adjust("11 seconds");
            const result = yield* Fiber.join(deleting);
            yield* Fiber.interrupt(reader);
            return result;
          }),
          { transcript: unreadable },
        );
        expect(deleted).toStrictEqual({ _tag: "Deleted" });
      }).pipe(Effect.scoped),
  );

  it.effect("answers a report below the first start with the position that list shows", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      yield* asUnread(
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* finish(models, S1, I1, 1);
        }),
        { dir, on: false },
      );
      const answered = yield* asUnread(
        yield* scriptedModels,
        Effect.gen(function* () {
          const first = yield* Actions.call(TranscriptApi.actions.head, {});
          const below = yield* Actions.call(UnreadApi.actions.read, {
            session: S1,
            through: Seq.make(1),
          });
          return { first, below };
        }),
        { dir },
      );
      expect(answered.below).toStrictEqual({ _tag: "Read", through: answered.first });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "with it off, chat, ask and delete work, and pico/loop/states says a session runs, needs the user, and is gone after its delete",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const states = Effect.scoped(
          Effect.flatMap(Actions.subscribe(LoopApi.actions.states, {}), (lists) =>
            Effect.flatMap(Stream.runHead(lists), (head) => Effect.orDie(Effect.fromOption(head))),
          ),
        );
        const seen = yield* asUnread(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "go" });
            yield* answer(models, asking);
            yield* until(S1, runEnds(1));
            yield* Actions.call(create, { id: S2, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S2, id: I1, text: "go" });
            const held = yield* nextRequest(models);
            const open = yield* states;
            yield* reply(held, text("done"));
            yield* until(S2, runEnds(1));
            yield* Actions.call(LoopApi.actions.archive, { session: S2, archived: true });
            const deleted = yield* Actions.call(LoopApi.actions.delete, { session: S2 });
            return { open, deleted, after: yield* states };
          }),
          { on: false, more: asker },
        );
        const rowOf = (rows: typeof seen.open, session: typeof S1) =>
          rows.find((row) => row.session === session);
        expect(rowOf(seen.open, S1)).toMatchObject({
          running: false,
          needsUser: true,
          end: { tag: "WaitingForUser" },
        });
        expect(rowOf(seen.open, S2)).toMatchObject({ running: true, needsUser: false });
        expect(seen.deleted).toStrictEqual({ _tag: "Deleted" });
        expect(rowOf(seen.after, S2)).toBeUndefined();
      }).pipe(Effect.scoped),
  );
});
