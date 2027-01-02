import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import type { ReplyOutput } from "@usepico/models/testing";
import { Seq } from "@usepico/transcript/api";
import { UnreadApi } from "../src/api.ts";
import {
  answer,
  asker,
  asking,
  asUnread,
  client,
  endOf,
  fable,
  I2,
  I3,
  nextRequest,
  readAll,
  runEnds,
  S1,
  scriptedModels,
  settle,
  started,
  tempDir,
  text,
  until,
} from "../test/unread.ts";

const { archive, interrupt, notify, send } = LoopApi.actions;
const { read } = UnreadApi.actions;

const rejected: ReplyOutput = {
  _tag: "Error",
  model: fable,
  error: { _tag: "Rejected", message: "bad request" },
};

describe("pico/unread/list", () => {
  it.effect(
    "marks a session running while its run is open, unread when it ends Done, for every client at once, and clears it for all of them when one reports through the run's end, which a later older report does not undo",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asUnread(
          models,
          Effect.gen(function* () {
            const [a, b] = [yield* client, yield* client];
            yield* started;
            yield* a.row(S1, { mark: "running" });
            yield* b.row(S1, { mark: "running" });
            yield* answer(models, text("done"));
            yield* until(S1, runEnds(1));
            const end = yield* endOf(S1);
            yield* a.row(S1, { mark: "unread" });
            yield* b.row(S1, { mark: "unread" });
            expect(
              yield* Actions.call(read, { session: S1, through: Seq.make(end - 1) }),
            ).toMatchObject({ _tag: "Read" });
            yield* settle;
            const lists = a.count();
            expect(
              yield* Actions.call(read, { session: S1, through: Seq.make(end - 2) }),
            ).toMatchObject({ _tag: "Read" });
            yield* settle;
            expect(a.count()).toBe(lists);
            expect(a.rowOf(S1)?.mark).toBe("unread");
            expect(yield* Actions.call(read, { session: S1, through: end })).toStrictEqual({
              _tag: "Read",
              through: end,
            });
            yield* a.none(S1);
            yield* b.none(S1);
            expect(
              yield* Actions.call(read, { session: S1, through: Seq.make(end - 1) }),
            ).toStrictEqual({ _tag: "Read", through: end });
            expect(b.rowOf(S1)).toBeUndefined();
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps needs you through a report to the end and a notice's run, also after a restart, until the user answers, then runs and is unread",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUnread(
          models,
          Effect.gen(function* () {
            const a = yield* client;
            yield* started;
            yield* answer(models, asking);
            yield* until(S1, runEnds(1));
            yield* a.row(S1, { mark: "needs you" });
            yield* Actions.call(read, { session: S1, through: yield* endOf(S1) });
            yield* a.row(S1, { mark: "needs you" });
            yield* Actions.call(notify, {
              session: S1,
              id: I2,
              text: "Job 7 is done",
              start: Seq.make(0),
            });
            yield* a.row(S1, { mark: "needs you" });
            yield* answer(models, text("noted"));
            yield* until(S1, runEnds(2));
            expect(a.rowOf(S1)?.mark).toBe("needs you");
          }),
          { dir, more: asker },
        );
        const restarted = yield* scriptedModels;
        yield* asUnread(
          restarted,
          Effect.gen(function* () {
            const a = yield* client;
            yield* a.row(S1, { mark: "needs you" });
            yield* Actions.call(send, { session: S1, id: I3, text: "my answer" });
            yield* a.row(S1, { mark: "running" });
            yield* answer(restarted, text("thanks"));
            yield* a.row(S1, { mark: "unread" });
          }),
          { dir, more: asker },
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "marks a failed run failed, which a report through its end clears, and leaves an interrupted run and an archived unread session unmarked",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asUnread(
          models,
          Effect.gen(function* () {
            const a = yield* client;
            yield* started;
            yield* answer(models, rejected);
            yield* a.row(S1, { mark: "failed" });
            yield* Actions.call(read, { session: S1, through: yield* endOf(S1) });
            yield* a.none(S1);
            yield* Actions.call(send, { session: S1, id: I2, text: "again" });
            yield* nextRequest(models);
            yield* a.row(S1, { mark: "running" });
            yield* Actions.call(interrupt, { session: S1 });
            yield* a.none(S1);
            yield* Actions.call(send, { session: S1, id: I3, text: "once more" });
            yield* answer(models, text("ok"));
            yield* a.row(S1, { mark: "unread" });
            yield* Actions.call(archive, { session: S1, archived: true });
            yield* a.none(S1);
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("a report through a seq before the run's end leaves it unread", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      yield* asUnread(
        models,
        Effect.gen(function* () {
          const a = yield* client;
          yield* started;
          yield* answer(models, text("done"));
          yield* a.row(S1, { mark: "unread" });
          const entries = yield* readAll(S1);
          const before = Seq.make(entries.find(({ kind }) => kind === "model-result")?.seq ?? 0);
          expect(yield* Actions.call(read, { session: S1, through: before })).toMatchObject({
            _tag: "Read",
          });
          yield* Effect.yieldNow;
          expect(a.rowOf(S1)).toMatchObject({ mark: "unread", readThrough: before });
          const newest = Seq.make((yield* readAll(S1)).at(-1)?.seq ?? 0);
          expect(
            yield* Actions.call(read, { session: S1, through: Seq.make(newest + 1_000) }),
          ).toStrictEqual({
            _tag: "Read",
            through: newest,
          });
        }),
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "marks a held open run paused, running once a message goes on with it, and unread when it ends",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const first = yield* scriptedModels;
        yield* asUnread(first, Effect.andThen(started, nextRequest(first)), { dir });
        const models = yield* scriptedModels;
        yield* asUnread(
          models,
          Effect.gen(function* () {
            const a = yield* client;
            yield* a.row(S1, { mark: "paused" });
            yield* Actions.call(send, { session: S1, id: I2, text: "go on" });
            yield* a.row(S1, { mark: "running" });
            yield* answer(models, text("done"));
            yield* a.row(S1, { mark: "unread" });
          }),
          {
            dir,
            more: Hooks.on(LoopApi.hooks["resume-runs"], () => Effect.succeed({ resume: false }), {
              stage: "extend",
            }),
          },
        );
      }).pipe(Effect.scoped),
  );

  const holding = {
    more: Hooks.on(LoopApi.hooks["resume-runs"], () => Effect.succeed({ resume: false }), {
      stage: "extend",
    }),
  };
  const noticed = { session: S1, id: I2, text: "Job 7 is done", start: Seq.make(0) };

  it.effect(
    "keeps needs you while a held notice's run is open, and marks it running once the user answers",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUnread(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, asking);
            yield* until(S1, runEnds(1));
          }),
          { dir, more: asker },
        );
        const held = yield* scriptedModels;
        yield* asUnread(
          held,
          Effect.gen(function* () {
            const a = yield* client;
            yield* a.row(S1, { mark: "needs you" });
            yield* Actions.call(notify, noticed);
            yield* settle;
            expect(a.rowOf(S1)?.mark).toBe("needs you");
            yield* Actions.call(send, { session: S1, id: I3, text: "my answer" });
            yield* a.row(S1, { mark: "running" });
          }),
          { dir, more: Effect.andThen(asker, holding.more) },
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "marks a held notice's run paused in a session with nothing unread, and running once a message goes on",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUnread(
          models,
          Effect.gen(function* () {
            const a = yield* client;
            yield* started;
            yield* answer(models, text("done"));
            yield* a.row(S1, { mark: "unread" });
            yield* Actions.call(read, { session: S1, through: yield* endOf(S1) });
            yield* a.none(S1);
          }),
          { dir },
        );
        const held = yield* scriptedModels;
        yield* asUnread(
          held,
          Effect.gen(function* () {
            const a = yield* client;
            yield* Actions.call(notify, noticed);
            yield* a.row(S1, { mark: "paused" });
            yield* Actions.call(send, { session: S1, id: I3, text: "go on" });
            yield* a.row(S1, { mark: "running" });
          }),
          { dir, ...holding },
        );
      }).pipe(Effect.scoped),
  );
});
