import { Database } from "bun:sqlite";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { transcript } from "@usepico/transcript";
import { Seq, TranscriptApi } from "@usepico/transcript/api";
import { UnreadApi } from "../src/api.ts";
import {
  answer,
  asUnread,
  client,
  endOf,
  fable,
  I1,
  runEnds,
  S1,
  scriptedModels,
  tempDir,
  text,
  until,
} from "../test/unread.ts";

const { archive, create, send } = LoopApi.actions;
const { read } = UnreadApi.actions;

const rowsIn = (dir: string) => {
  const db = new Database(`${dir}/unread/unread.db`, { readonly: true });
  try {
    return db.query("SELECT session FROM positions").all();
  } finally {
    db.close();
  }
};

const ended = Effect.gen(function* () {
  const models = yield* scriptedModels;
  return models;
});

describe("pico/unread when a session is deleted", () => {
  it.effect(
    "drops the row of the session, and answers NoSession for a report that comes while its delete runs and after it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* ended;
        const stopped = yield* Deferred.make<void>();
        const go = yield* Deferred.make<void>();
        const answers = yield* asUnread(
          models,
          Effect.gen(function* () {
            const a = yield* client;
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "go" });
            yield* answer(models, text("done"));
            yield* a.row(S1, { mark: "unread" });
            const end = yield* endOf(S1);
            yield* Actions.call(read, { session: S1, through: end });
            expect(rowsIn(dir)).toHaveLength(1);
            yield* Actions.call(archive, { session: S1, archived: true });
            const deleting = yield* Effect.forkChild(
              Actions.call(LoopApi.actions.delete, { session: S1 }),
            );
            yield* Deferred.await(stopped);
            const during = yield* Actions.call(read, { session: S1, through: Seq.make(end + 1) });
            yield* Deferred.succeed(go, undefined);
            yield* Fiber.join(deleting);
            const after = yield* Actions.call(read, { session: S1, through: Seq.make(end + 1) });
            return { during, after };
          }),
          {
            dir,
            more: Hooks.on(
              LoopApi.hooks.deleted,
              (value) =>
                Effect.gen(function* () {
                  yield* Deferred.succeed(stopped, undefined);
                  yield* Deferred.await(go);
                  return value;
                }),
              { stage: "final" },
            ),
          },
        );
        expect(answers).toStrictEqual({
          during: { _tag: "NoSession" },
          after: { _tag: "NoSession" },
        });
        expect(rowsIn(dir)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps no row for a report that read the session before the delete began and writes after the delete dropped its row",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* ended;
        const reached = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        let armed = false;
        const slow: typeof transcript = {
          ...transcript,
          setup: (settings) =>
            Effect.map(transcript.setup(settings), (handlers) => ({
              ...handlers,
              read: {
                run: (request, call) =>
                  Effect.tap(handlers.read.run(request, call), () =>
                    armed && request.where?.values.join() === "archive"
                      ? Effect.andThen(
                          Deferred.succeed(reached, undefined),
                          Deferred.await(release),
                        )
                      : Effect.void,
                  ),
              },
            })),
        };
        yield* asUnread(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "go" });
            yield* answer(models, text("done"));
            yield* until(S1, runEnds(1));
            yield* Actions.call(archive, { session: S1, archived: true });
            armed = true;
            const reporting = yield* Effect.forkChild(
              Actions.call(read, { session: S1, through: Seq.make(9_999) }),
            );
            yield* Deferred.await(reached);
            armed = false;
            const deleting = yield* Effect.forkChild(
              Actions.call(LoopApi.actions.delete, { session: S1 }),
            );
            yield* Effect.repeat(Effect.yieldNow, { times: 200 });
            yield* Deferred.succeed(release, undefined);
            yield* Fiber.join(reporting);
            yield* Fiber.join(deleting);
          }),
          { dir, transcript: slow },
        );
        expect(rowsIn(dir)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("drops the rows of sessions deleted while it was off when it starts", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* ended;
      yield* asUnread(
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(read, { session: S1, through: Seq.make(5) });
        }),
        { dir },
      );
      expect(rowsIn(dir)).toHaveLength(1);
      yield* asUnread(
        yield* scriptedModels,
        Actions.call(TranscriptApi.actions.delete, { session: S1 }),
        { dir, on: false },
      );
      yield* asUnread(
        yield* scriptedModels,
        Effect.repeat(Effect.yieldNow, { until: () => rowsIn(dir).length === 0 }),
        { dir },
      );
      expect(rowsIn(dir)).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});
