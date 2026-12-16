import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { type Reply, ToolCallId, ToolName } from "@usepico/models/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  acmeNotifier,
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
  replyWith,
  runEnds,
  S1,
  S9,
  scriptedModels,
  shown,
  text,
  until,
  user,
} from "../test/loop.ts";

const { create, notify, send } = LoopApi.actions;
const toolCall = LoopApi.hooks["tool-call"];

const kinds = (entries: ReadonlyArray<{ readonly kind: string }>) =>
  entries.map(({ kind }) => kind);

const lpstat = {
  type: "call",
  id: ToolCallId.make("call_1"),
  name: ToolName.make("lpstat"),
  input: {},
} as const;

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
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            const sent = yield* acme.as(
              Actions.call(notify, { session: S1, id: I1, text: "job j1 done" }),
            );
            const request = yield* answer(models, text("好的"));
            return { sent, request: request.input, entries: yield* until(S1, runEnds(1)) };
          }),
          undefined,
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
          { kind: "model-result", key: null, data: { ...text("好的"), seen: runStart?.seq } },
          { kind: "run-end", key: null, data: { _tag: "Done" } },
        ]);
        expect(seen.request.messages).toStrictEqual([user("[from acme/notifier]\njob j1 done")]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves a sent message unmarked and unprefixed beside a notice in the same request",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const acme = yield* acmeNotifier;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "hello" });
            const first = yield* nextRequest(models);
            yield* acme.as(Actions.call(notify, { session: S1, id: I2, text: "job j1 done" }));
            yield* reply(first, text("你好"));
            const second = yield* answer(models, text("知道了"));
            return { second: second.input, entries: yield* until(S1, runEnds(2)) };
          }),
          undefined,
          { acme: acme.plugin },
        );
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
        const dir = yield* dataDir;
        const models1 = yield* scriptedModels;
        yield* asUi(
          dir,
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
        );
        const models = yield* scriptedModels;
        const request = yield* asUi(dir, models, answer(models, text("先看一下电源")));
        expect(request.input.messages).toStrictEqual([
          user("打印机打印不了"),
          user("[from acme/cups]\njob j1 done"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shares the input ids of send: a repeated id answers Duplicate with the first seq and writes nothing, whichever action wrote it",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const acme = yield* acmeNotifier;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            const noticed = yield* acme.as(
              Actions.call(notify, { session: S1, id: I1, text: "job j1 done" }),
            );
            const sent = yield* Actions.call(send, { session: S1, id: I2, text: "hello" });
            const before = yield* readAll(S1);
            const again = {
              notify: yield* acme.as(
                Actions.call(notify, { session: S1, id: I1, text: "job j1 done" }),
              ),
              send: yield* Actions.call(send, { session: S1, id: I1, text: "job j1 done" }),
              notifySent: yield* acme.as(
                Actions.call(notify, { session: S1, id: I2, text: "hello" }),
              ),
            };
            return { noticed, sent, again, before, after: yield* readAll(S1) };
          }),
          undefined,
          { acme: acme.plugin },
        );
        expect(seen.noticed._tag).toBe("Sent");
        expect(seen.sent._tag).toBe("Sent");
        const first = seen.noticed._tag === "Sent" ? seen.noticed.seq : undefined;
        const second = seen.sent._tag === "Sent" ? seen.sent.seq : undefined;
        expect(seen.again).toStrictEqual({
          notify: { _tag: "Duplicate", seq: first },
          send: { _tag: "Duplicate", seq: first },
          notifySent: { _tag: "Duplicate", seq: second },
        });
        expect(seen.after).toStrictEqual(seen.before);
        expect(kinds(seen.after)).toStrictEqual(["model", "input", "run-start", "input"]);
      }).pipe(Effect.scoped),
  );

  it.effect("answers NoSession for a session that does not exist and writes nothing", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const acme = yield* acmeNotifier;
      const seen = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          const missing = yield* acme.as(
            Actions.call(notify, { session: S9, id: I1, text: "job j1 done" }),
          );
          return {
            missing,
            session: yield* Actions.call(TranscriptApi.actions.session, { session: S9 }),
            entries: yield* readAll(S9),
          };
        }),
        undefined,
        { acme: acme.plugin },
      );
      expect(seen).toStrictEqual({ missing: { _tag: "NoSession" }, session: null, entries: [] });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "a notice that arrives while a tool call runs leaves the call running, and the next request has the call's result before the notice",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const acme = yield* acmeNotifier;
        const calling = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const ended = yield* Deferred.make<string>();
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
            yield* answer(models, replyWith([lpstat]));
            yield* Deferred.await(calling);
            const noticed = yield* acme.as(
              Actions.call(notify, { session: S1, id: I3, text: "job j1 done" }),
            );
            yield* Deferred.succeed(release, undefined);
            const next = yield* answer(models, text("打印机好了"));
            return {
              noticed: noticed._tag,
              ended: yield* Deferred.await(ended),
              next: next.input,
              entries: yield* until(S1, runEnds(1)),
            };
          }),
          () =>
            Hooks.on(
              toolCall,
              (value) =>
                Effect.gen(function* () {
                  yield* Deferred.succeed(calling, undefined);
                  yield* Deferred.await(release);
                  return { ...value, result: { failed: false, text: "hp: idle" } };
                }).pipe(
                  Effect.onExit((exit) =>
                    Deferred.succeed(ended, exit._tag === "Success" ? "returned" : "interrupted"),
                  ),
                ),
              { stage: "extend" },
            ),
          { acme: acme.plugin },
        );
        expect(seen.noticed).toBe("Sent");
        expect(seen.ended).toBe("returned");
        expect(seen.next.messages).toStrictEqual([
          user("打印机打印不了"),
          assistant([lpstat]),
          {
            role: "result",
            call: "call_1",
            failed: false,
            parts: [{ type: "text", text: "hp: idle" }],
          },
          user("[from acme/notifier]\njob j1 done"),
        ]);
        expect(kinds(seen.entries)).toStrictEqual([
          "model",
          "input",
          "run-start",
          "model-result",
          "input",
          "tool-result",
          "model-result",
          "run-end",
        ]);
      }).pipe(Effect.scoped),
  );
});
