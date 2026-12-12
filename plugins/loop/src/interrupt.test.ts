import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { Actions } from "@pico/kernel-api";
import { LoopApi } from "@pico/plugin-loop/api";
import { TranscriptApi } from "@pico/plugin-transcript/api";
import {
  answer,
  asUi,
  dataDir,
  fable,
  I1,
  I2,
  I3,
  nextRequest,
  readAll,
  reply,
  runEnds,
  S1,
  scriptedModels,
  shown,
  text,
  until,
  user,
} from "../test/loop.ts";

const { create, send, interrupt } = LoopApi.actions;
const remove = LoopApi.actions.delete;
const kinds = (entries: ReadonlyArray<{ readonly kind: string }>) =>
  entries.map(({ kind }) => kind);

describe("interrupt", () => {
  it.effect(
    "ends the open run as Interrupted and ends its model request; no model-result follows, and a second interrupt answers Idle",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
            const request = yield* nextRequest(models);
            const interrupted = yield* Actions.call(interrupt, { session: S1 });
            yield* Deferred.await(request.interrupted);
            yield* reply(request, text("先看一下电源"));
            const again = yield* Actions.call(interrupt, { session: S1 });
            return { interrupted, again, entries: yield* readAll(S1) };
          }),
        );
        expect(shown(seen.entries).slice(1)).toStrictEqual([
          { kind: "input", key: I1, data: { from: "test/ui", text: "打印机打印不了" } },
          { kind: "run-start", key: null, data: {} },
          { kind: "run-end", key: null, data: { _tag: "Interrupted" } },
        ]);
        expect(seen.interrupted).toStrictEqual({ _tag: "Interrupted", seq: seen.entries[3]?.seq });
        expect(seen.again).toStrictEqual({ _tag: "Idle" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts no run for an input sent during the interrupted run; the next send starts one with every input",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
            yield* nextRequest(models);
            yield* Actions.call(send, { session: S1, id: I2, text: "算了，查下墨盒" });
            yield* Actions.call(interrupt, { session: S1 });
            const interrupted = kinds(yield* readAll(S1));
            yield* Actions.call(send, { session: S1, id: I3, text: "还是先看打印机" });
            const next = yield* answer(models, text("好的"));
            return { interrupted, next: next.input, entries: yield* until(S1, runEnds(2)) };
          }),
        );
        expect(seen.interrupted).toStrictEqual(["model", "input", "run-start", "input", "run-end"]);
        expect(kinds(seen.entries).slice(5)).toStrictEqual([
          "input",
          "run-start",
          "model-result",
          "run-end",
        ]);
        expect(seen.next.messages).toStrictEqual([
          user("打印机打印不了"),
          user("算了，查下墨盒"),
          user("还是先看打印机"),
        ]);
      }).pipe(Effect.scoped),
  );
});

describe("delete", () => {
  it.effect("ends the session's model request and deletes the session, then answers NotFound", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
          const request = yield* nextRequest(models);
          const deleted = yield* Actions.call(remove, { session: S1 });
          yield* Deferred.await(request.interrupted);
          return {
            deleted,
            session: yield* Actions.call(TranscriptApi.actions.session, { session: S1 }),
            again: yield* Actions.call(remove, { session: S1 }),
          };
        }),
      );
      expect(seen).toStrictEqual({
        deleted: { _tag: "Deleted" },
        session: null,
        again: { _tag: "NotFound" },
      });
    }).pipe(Effect.scoped),
  );
});
