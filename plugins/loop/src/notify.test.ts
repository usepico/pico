import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import type { Reply } from "@usepico/models/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  acmeNotifier,
  answer,
  asUi,
  fable,
  I1,
  I2,
  I3,
  nextRequest,
  reply,
  runEnds,
  S1,
  S9,
  scriptedModels,
  shown,
  tempDir,
  text,
  until,
  user,
} from "../test/loop.ts";

const { create, notify, send } = LoopApi.actions;

const assistant = (content: Reply["content"]) => ({
  role: "assistant",
  model: fable,
  parts: content,
});

describe("notify", () => {
  it.effect(
    "writes the input marked as a notice from its caller, starts a run on an idle session, and the model reads it after a [from <caller>] line",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const acme = yield* acmeNotifier;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            const sent = yield* acme.as(
              Actions.call(notify, { session: S1, id: I1, text: "job j1 done" }),
            );
            const request = yield* answer(models, text("好的"));
            return { sent, request: request.input, entries: yield* until(S1, runEnds(1)) };
          }),
          { acme: acme.plugin },
        );
        const [, input, runStart] = seen.entries;
        expect(seen.sent).toStrictEqual({ _tag: "Sent", seq: input?.seq });
        expect(shown(seen.entries).slice(1)).toStrictEqual([
          {
            kind: "input",
            key: I1,
            data: { from: "acme/notifier", text: "job j1 done", notice: true },
          },
          { kind: "run-start", key: null, data: {} },
          {
            kind: "model-result",
            key: null,
            data: { ...text("好的"), seen: runStart?.seq, startedAt: 0 },
          },
          { kind: "run-end", key: null, data: { _tag: "Done" } },
        ]);
        expect(seen.request.messages).toStrictEqual([user("[from acme/notifier]\njob j1 done")]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "joins an open run beside a sent message, which stays unmarked and unprefixed; it shares input ids with send, and answers NoSession for a session that does not exist",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const acme = yield* acmeNotifier;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            const sent = yield* Actions.call(send, { session: S1, id: I1, text: "hello" });
            const first = yield* nextRequest(models);
            const noticed = yield* acme.as(
              Actions.call(notify, { session: S1, id: I2, text: "job j1 done" }),
            );
            const again = [
              yield* acme.as(Actions.call(notify, { session: S1, id: I1, text: "hello" })),
              yield* Actions.call(send, { session: S1, id: I2, text: "job j1 done" }),
              yield* acme.as(Actions.call(notify, { session: S9, id: I3, text: "job j1 done" })),
            ];
            yield* reply(first, text("你好"));
            const second = yield* answer(models, text("知道了"));
            const entries = yield* until(S1, runEnds(2));
            return { sent, noticed, again, second: second.input, entries };
          }),
          { acme: acme.plugin },
        );
        const [, input, , notice] = seen.entries;
        expect([seen.sent, seen.noticed]).toStrictEqual([
          { _tag: "Sent", seq: input?.seq },
          { _tag: "Sent", seq: notice?.seq },
        ]);
        expect(seen.again).toStrictEqual([
          { _tag: "Duplicate", seq: input?.seq },
          { _tag: "Duplicate", seq: notice?.seq },
          { _tag: "NoSession" },
        ]);
        expect(shown(seen.entries).filter(({ kind }) => kind === "input")).toStrictEqual([
          { kind: "input", key: I1, data: { from: "test/ui", text: "hello" } },
          {
            kind: "input",
            key: I2,
            data: { from: "acme/notifier", text: "job j1 done", notice: true },
          },
        ]);
        expect(seen.second.messages).toStrictEqual([
          user("hello"),
          assistant([{ type: "text", text: "你好" }]),
          user("[from acme/notifier]\njob j1 done"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a restarted run folds an input stored without notice as the plain text and one with notice after its [from] line",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models1 = yield* scriptedModels;
        yield* asUi(
          models1,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [
                { kind: "input", key: I1, data: { from: "pico/server", text: "打印机打印不了" } },
                {
                  kind: "input",
                  key: I2,
                  data: { from: "acme/cups", text: "job j1 done", notice: true },
                },
                { kind: "run-start", data: {} },
              ],
            });
          }),
          { dir },
        );
        const models = yield* scriptedModels;
        const request = yield* asUi(models, answer(models, text("先看一下电源")), { dir });
        expect(request.input.messages).toStrictEqual([
          user("打印机打印不了"),
          user("[from acme/cups]\njob j1 done"),
        ]);
      }).pipe(Effect.scoped),
  );
});
