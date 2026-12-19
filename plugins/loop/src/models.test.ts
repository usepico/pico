import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import { modelsPlugin } from "@usepico/models";
import { authFile, fakeAnthropic, said } from "@usepico/models/testing";
import { asUi, fable, I1, runEnds, S1, S2, shown, tempDir, until } from "../test/loop.ts";

describe("with the real pico/models", () => {
  it.effect(
    "a send writes the reply the model endpoint answered, and the request carries the input and the session as its cache key",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const fake = fakeAnthropic([[said("先看一下电源")]]);
        const models = {
          definition: modelsPlugin({ fetch: fake.fetch }),
          settings: { authFile: yield* authFile(`${dir}/agent.db`, "sk-ant-test-0123456789") },
        };
        const entries = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(LoopApi.actions.send, {
              session: S1,
              id: I1,
              text: "打印机打印不了",
            });
            return yield* until(S1, runEnds(1));
          }),
          { dir },
        );
        const [, , runStart, result] = entries;
        expect(shown(entries)).toStrictEqual([
          { kind: "model", key: "model", data: { model: fable } },
          { kind: "input", key: I1, data: { from: "test/ui", text: "打印机打印不了" } },
          { kind: "run-start", key: null, data: {} },
          { kind: "model-result", key: null, data: result?.data },
          { kind: "run-end", key: null, data: { _tag: "Done" } },
        ]);
        expect(result?.data).toMatchObject({
          _tag: "Reply",
          model: fable,
          content: [{ type: "text", text: "先看一下电源" }],
          stop: "end",
          seen: runStart?.seq,
        });
        expect(fake.requests).toHaveLength(1);
        expect(fake.requests[0]?.body).toMatchObject({
          messages: [{ role: "user", content: [{ type: "text", text: "打印机打印不了" }] }],
        });
        expect(fake.requests[0]?.headers.get("x-claude-code-session-id")).toBe(S1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "create refuses, naming why and creating no session, a model pico/models/check refuses",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = {
          definition: modelsPlugin({ fetch: fakeAnthropic([]).fetch }),
          settings: { authFile: `${dir}/missing/agent.db` },
        };
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            const refused = yield* Effect.result(
              Actions.call(LoopApi.actions.create, {
                id: S2,
                cwd: "/tmp/w",
                model: { provider: "nope", model: "xx" },
              }),
            );
            return {
              reason: refused._tag === "Failure" ? refused.failure.reason : refused.success,
              session: yield* Actions.call(TranscriptApi.actions.session, { session: S2 }),
            };
          }),
          { dir },
        );
        expect(seen).toStrictEqual({
          reason: expect.objectContaining({
            _tag: "Failed",
            message: "the model catalog has no provider nope",
          }),
          session: null,
        });
      }).pipe(Effect.scoped),
  );
});
