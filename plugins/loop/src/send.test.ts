import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Kernel from "@usepico/kernel";
import { type ActionFailed, Actions, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { type InputId, LoopApi } from "@usepico/loop/api";
import { transcript } from "@usepico/transcript";
import { type Entry, TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  dataDir,
  fable,
  I1,
  I2,
  I3,
  nextRequest,
  pathsIn,
  readAll,
  reply,
  runEnds,
  S1,
  S9,
  scriptedModels,
  shown,
  text,
  until,
  user,
} from "../test/loop.ts";

const { create, send } = LoopApi.actions;
const kinds = (entries: ReadonlyArray<{ readonly kind: string }>) =>
  entries.map(({ kind }) => kind);

describe("send", () => {
  it.effect(
    "writes the input and a run-start, answers Sent before the model answers, and the run writes the reply and Done; a resend answers Duplicate and writes nothing",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            const sent = yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
            yield* answer(models, text("先看一下电源"));
            const entries = yield* until(S1, runEnds(1));
            const again = yield* Actions.call(send, {
              session: S1,
              id: I1,
              text: "打印机打印不了",
            });
            return { sent, entries, again, after: yield* readAll(S1) };
          }),
        );
        const [, input, runStart] = seen.entries;
        expect(seen.sent).toStrictEqual({ _tag: "Sent", seq: input?.seq });
        expect(shown(seen.entries)).toStrictEqual([
          { kind: "model", key: "model", data: { model: fable } },
          { kind: "input", key: I1, data: { from: "test/ui", text: "打印机打印不了" } },
          { kind: "run-start", key: null, data: {} },
          {
            kind: "model-result",
            key: null,
            data: { ...text("先看一下电源"), seen: runStart?.seq },
          },
          { kind: "run-end", key: null, data: { _tag: "Done" } },
        ]);
        expect(models.seen).toStrictEqual([
          {
            model: fable,
            system: [],
            tools: [],
            messages: [user("打印机打印不了")],
            cacheKey: S1,
          },
        ]);
        expect(seen.again).toStrictEqual({ _tag: "Duplicate", seq: input?.seq });
        expect(seen.after).toStrictEqual(seen.entries);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers NoSession for a session that does not exist, and refuses an input id that is not a ULID",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            const missing = yield* Actions.call(send, { session: S9, id: I1, text: "Hi." });
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            const notUlid = yield* Effect.result(
              Actions.call(send, {
                session: S1,
                id: "81KDVDNAZ9GMVY4WD7SY5WWXHK" as InputId,
                text: "Hi.",
              }),
            );
            return {
              missing,
              notUlid: notUlid._tag === "Failure" ? notUlid.failure.reason._tag : notUlid.success,
              entries: (yield* readAll(S1)).length,
            };
          }),
        );
        expect(seen).toStrictEqual({
          missing: { _tag: "NoSession" },
          notUlid: "Invalid",
          entries: 1,
        });
      }).pipe(Effect.scoped),
  );

  it.effect("a run reads a session longer than one page of the transcript", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const request = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          const earlier = (at: number) => ({
            kind: "input",
            key: `01KDVDNC${String(at).padStart(18, "0")}`,
            data: { from: "test/ui", text: `earlier ${at}` },
          });
          yield* Actions.call(TranscriptApi.actions.write, {
            session: S1,
            entries: [earlier(0), ...Array.from({ length: 149 }, (_, at) => earlier(at + 1))],
          });
          yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
          return yield* answer(models, text("先看一下电源"));
        }),
      );
      expect(request.input.messages).toHaveLength(151);
      expect(request.input.messages.at(-1)).toStrictEqual(user("打印机打印不了"));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "an input sent during a run joins it, and the run's end starts the next run, whose request has the input after the reply",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
            const first = yield* nextRequest(models);
            const during = yield* Actions.call(send, {
              session: S1,
              id: I2,
              text: "算了，查下墨盒",
            });
            const joined = kinds(yield* readAll(S1));
            yield* reply(first, text("先看一下电源"));
            const second = yield* answer(models, text("好的"));
            return { during, joined, second: second.input, entries: yield* until(S1, runEnds(2)) };
          }),
        );
        expect(seen.during._tag).toBe("Sent");
        expect(seen.joined).toStrictEqual(["model", "input", "run-start", "input"]);
        expect(kinds(seen.entries)).toStrictEqual([
          "model",
          "input",
          "run-start",
          "input",
          "model-result",
          "run-end",
          "run-start",
          "model-result",
          "run-end",
        ]);
        expect(seen.second.messages).toStrictEqual([
          user("打印机打印不了"),
          { role: "assistant", model: fable, parts: [{ type: "text", text: "先看一下电源" }] },
          user("算了，查下墨盒"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("an input whose write races the run's end starts the next run", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const paused = yield* Deferred.make<void>();
      const gate = yield* Deferred.make<void>();
      const isSecondInput = Schema.is(
        Schema.Struct({ entries: Schema.Tuple([Schema.Struct({ key: Schema.Literal(I2) })]) }),
      );
      const holdSecondInput = () =>
        Hooks.on(
          KernelApi.hooks["action-call"],
          (value) =>
            value.call.action === TranscriptApi.actions.write.name &&
            value.decision._tag === "Continue" &&
            isSecondInput(value.decision.input)
              ? Effect.as(
                  Effect.andThen(Deferred.succeed(paused, undefined), Deferred.await(gate)),
                  value,
                )
              : Effect.succeed(value),
          { stage: "extend" },
        );
      const seen = yield* asUi(
        yield* dataDir,
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
          const first = yield* nextRequest(models);
          const late = yield* Effect.forkChild(
            Actions.call(send, { session: S1, id: I2, text: "算了，查下墨盒" }),
          );
          yield* Deferred.await(paused);
          yield* reply(first, text("先看一下电源"));
          yield* until(S1, runEnds(1));
          yield* Deferred.succeed(gate, undefined);
          const sent = yield* Fiber.join(late);
          const afterSend = kinds(yield* readAll(S1));
          yield* answer(models, text("好的"));
          return { sent, afterSend, entries: yield* until(S1, runEnds(2)) };
        }),
        holdSecondInput,
      );
      expect(seen.sent._tag).toBe("Sent");
      expect(seen.afterSend).toStrictEqual([
        "model",
        "input",
        "run-start",
        "model-result",
        "run-end",
        "input",
        "run-start",
      ]);
      expect(kinds(seen.entries).slice(-2)).toStrictEqual(["model-result", "run-end"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "a run that ends with a waiting input starts the next run in the same write, so an input sent right after joins that run",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const gate = yield* Deferred.make<void>();
        const leadsWithRunStart = Schema.is(
          Schema.Struct({
            entries: Schema.TupleWithRest(
              Schema.Tuple([Schema.Struct({ kind: Schema.Literal("run-start") })]),
              [Schema.Unknown],
            ),
          }),
        );
        const holdLoneRunStart = () =>
          Hooks.on(
            KernelApi.hooks["action-call"],
            (value) =>
              value.call.action === TranscriptApi.actions.write.name &&
              value.decision._tag === "Continue" &&
              leadsWithRunStart(value.decision.input)
                ? Effect.as(Deferred.await(gate), value)
                : Effect.succeed(value),
            { stage: "extend" },
          );
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
            const first = yield* nextRequest(models);
            yield* Actions.call(send, { session: S1, id: I2, text: "算了，查下墨盒" });
            yield* reply(first, text("先看一下电源"));
            yield* until(S1, runEnds(1));
            const sent = yield* Actions.call(send, { session: S1, id: I3, text: "还是先看打印机" });
            const entries = kinds(yield* readAll(S1));
            yield* Deferred.succeed(gate, undefined);
            return { sent: sent._tag, entries };
          }),
          holdLoneRunStart,
        );
        expect(seen).toStrictEqual({
          sent: "Sent",
          entries: [
            "model",
            "input",
            "run-start",
            "input",
            "model-result",
            "run-end",
            "run-start",
            "input",
          ],
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers a send made inside the started handler of a plugin that sorts before the loop, and the run ends Done",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const dir = yield* dataDir;
        const done = yield* Deferred.make<
          { readonly sent: string; readonly entries: ReadonlyArray<Entry> },
          ActionFailed
        >();
        const EarlyApi = Plugin.api("chat/early", {});
        const early = Plugin.define(EarlyApi, {
          requires: [LoopApi, TranscriptApi],
          setup: () =>
            Effect.gen(function* () {
              const scope = yield* Scope.Scope;
              yield* Hooks.on(
                KernelApi.hooks.started,
                () =>
                  Effect.gen(function* () {
                    const sent = yield* Effect.exit(
                      Effect.andThen(
                        Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable }),
                        Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" }),
                      ),
                    );
                    if (Exit.isFailure(sent)) return yield* Deferred.failCause(done, sent.cause);
                    yield* Effect.forkIn(
                      Effect.flatMap(
                        Effect.exit(
                          Effect.andThen(
                            answer(models, text("先看一下电源")),
                            until(S1, runEnds(1)),
                          ),
                        ),
                        (entries) =>
                          Deferred.done(
                            done,
                            Exit.map(entries, (entries) => ({ sent: sent.value._tag, entries })),
                          ),
                      ),
                      scope,
                    );
                  }).pipe(Effect.asVoid),
                { stage: "extend" },
              );
            }),
        });
        const plugins = [
          { definition: transcript, settings: {}, paths: pathsIn(dir, "transcript") },
          {
            definition: models.definition,
            settings: models.settings,
            paths: pathsIn(dir, "models"),
          },
          { definition: loop, settings: {}, paths: pathsIn(dir, "loop") },
          { definition: early, settings: {}, paths: pathsIn(dir, "ui") },
        ];
        const seen = yield* Effect.scoped(
          Effect.andThen(Layer.build(Kernel.layer({ plugins })), Deferred.await(done)),
        );
        expect({ sent: seen.sent, entries: kinds(seen.entries) }).toStrictEqual({
          sent: "Sent",
          entries: ["model", "input", "run-start", "model-result", "run-end"],
        });
        expect(seen.entries.at(-1)?.data).toStrictEqual({ _tag: "Done" });
      }).pipe(Effect.scoped),
  );
});
