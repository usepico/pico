import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { ActionName, Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { type Reply, ToolCallId, ToolName } from "@usepico/models/api";
import {
  answer,
  asUi,
  fable,
  type Options,
  replyWith,
  runEnds,
  S1,
  scriptedModels,
  shown,
  started,
  tempDir,
  text,
  until,
  user,
} from "../../test/loop.ts";

const { render } = LoopApi.actions;
const toolCall = LoopApi.hooks["tool-call"];
type ToolCall = typeof toolCall.value.Type;

const callOf = (id: string, name: string, input: Record<string, string> = {}) =>
  ({
    type: "call",
    id: ToolCallId.make(id),
    name: ToolName.make(name),
    input,
  }) as const;

const assistant = (content: Reply["content"]) => ({
  role: "assistant",
  model: fable,
  parts: content,
});

const result = (call: string, failed: boolean, said: string) => ({
  role: "result",
  call,
  failed,
  parts: [{ type: "text", text: said }],
});

const kinds = (entries: ReadonlyArray<{ readonly kind: string }>) =>
  entries.map(({ kind }) => kind);

const onToolCall = (handler: (value: ToolCall) => Effect.Effect<ToolCall>) => () =>
  Hooks.on(toolCall, handler, { stage: "extend" });

const answering = (seen: Array<ToolCall>) =>
  onToolCall((value) =>
    Effect.sync(() => {
      seen.push(value);
      return {
        ...value,
        result: {
          failed: false,
          text: `${value.call.name} ran`,
          action: ActionName.make(`acme/cups/${value.call.name}`),
          output: { ran: value.call.name },
        },
      };
    }),
  );

const noResultText =
  "no result was recorded for this call, so it may have taken effect. Check before running it again.";

describe("a restart during a tool call", () => {
  const callTwo = (entries: ReadonlyArray<{ readonly kind: string; readonly data: unknown }>) =>
    entries.find(
      ({ kind, data }) =>
        kind === "tool-result" &&
        Schema.is(Schema.Struct({ call: Schema.Literal("call_2") }))(data),
    )?.data;

  const resumeCall = LoopApi.hooks["resume-tool-call"];
  type ResumeCall = typeof resumeCall.value.Type;
  const asked = replyWith([
    callOf("call_1", "lpstat"),
    callOf("call_2", "lpq"),
    callOf("call_3", "lpr"),
  ]);

  const onResume = (handler: (value: ResumeCall) => Effect.Effect<ResumeCall>) => () =>
    Effect.andThen(
      Hooks.on(resumeCall, handler, { stage: "extend" }),
      Hooks.on(
        toolCall,
        (value) =>
          Effect.succeed({ ...value, result: { failed: false, text: `${value.call.name} ran` } }),
        { stage: "extend" },
      ),
    );

  const hang =
    (running: Deferred.Deferred<void>) =>
    <A>(value: A) =>
      Effect.as(Effect.andThen(Deferred.succeed(running, undefined), Effect.never), value);

  // The first kernel answers the reply with three calls, answers lpstat, and stops during lpq.
  const firstKernel = (dir: string) =>
    Effect.gen(function* () {
      const models1 = yield* scriptedModels;
      const running = yield* Deferred.make<void>();
      yield* asUi(
        models1,
        Effect.gen(function* () {
          yield* started;
          yield* answer(models1, asked);
          yield* Deferred.await(running);
        }),
        {
          dir,
          more: onToolCall((value) =>
            value.call.name === "lpstat"
              ? Effect.succeed({ ...value, result: { failed: false, text: "hp idle" } })
              : Effect.andThen(Deferred.succeed(running, undefined), Effect.never),
          ),
        },
      );
    });

  const secondKernel = (dir: string, more: Options["more"]) =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      return yield* asUi(
        models,
        Effect.gen(function* () {
          const request = yield* answer(models, text("刚才重启了"));
          return { request: request.input, entries: yield* until(S1, runEnds(1)) };
        }),
        { dir, ...(more === undefined ? {} : { more }) },
      );
    });

  it.effect(
    "asks resume-tool-call about the first call without a result, writes its answer as a tool-result, and runs the calls after it through tool-call",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* firstKernel(dir);
        const ran: Array<string> = [];
        const asking: Array<ResumeCall> = [];
        const seen = yield* secondKernel(dir, () =>
          Effect.andThen(
            Hooks.on(
              resumeCall,
              (value) =>
                Effect.sync(() => {
                  asking.push(value);
                  return {
                    ...value,
                    result: {
                      failed: false,
                      text: "still printing",
                      action: ActionName.make("acme/cups/status"),
                    },
                  };
                }),
              { stage: "extend" },
            ),
            Hooks.on(
              toolCall,
              (value) =>
                Effect.sync(() => {
                  ran.push(value.call.name);
                  return { ...value, result: { failed: false, text: `${value.call.name} ran` } };
                }),
              { stage: "extend" },
            ),
          ),
        );
        expect(asking.map(({ call }) => call.id)).toStrictEqual(["call_2"]);
        expect(ran).toStrictEqual(["lpr"]);
        const startedAts = seen.entries
          .filter(({ kind }) => kind === "tool-result")
          .map(({ data }) => "startedAt" in (data as object));
        expect(startedAts).toStrictEqual([true, false, true]);
        expect(shown(seen.entries).slice(4)).toMatchObject([
          { kind: "tool-result", data: { call: "call_1", text: "hp idle" } },
          { kind: "resume" },
          {
            kind: "tool-result",
            data: {
              call: "call_2",
              failed: false,
              text: "still printing",
              action: "acme/cups/status",
            },
          },
          { kind: "tool-result", data: { call: "call_3", text: "lpr ran" } },
          { kind: "model-result" },
          { kind: "run-end", data: { _tag: "Done" } },
        ]);
        expect(seen.request.messages).toStrictEqual([
          user("打印机打印不了"),
          assistant(asked.content),
          result("call_1", false, "hp idle"),
          result("call_2", false, "still printing"),
          result("call_3", false, "lpr ran"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "writes a failed tool-result saying no result was recorded when no handler sets one, and runs no call again",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* firstKernel(dir);
        const calls: Array<ToolCall> = [];
        const seen = yield* secondKernel(dir, answering(calls));
        expect(calls.map(({ call }) => call.id)).toStrictEqual(["call_3"]);
        expect(callTwo(seen.entries)).toStrictEqual({
          call: "call_2",
          failed: true,
          text: noResultText,
        });
        expect(seen.request.messages.slice(3, 5)).toStrictEqual([
          result("call_2", true, noResultText),
          result("call_3", false, "lpr ran"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks resume-tool-call again for the same call when pico stops during the hook, and runs no call through tool-call again",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* firstKernel(dir);
        const running = yield* Deferred.make<void>();
        const models2 = yield* scriptedModels;
        yield* asUi(models2, Deferred.await(running), {
          dir,
          more: onResume(hang(running)),
        });
        const asking: Array<string> = [];
        const ran: Array<string> = [];
        const seen = yield* secondKernel(dir, () =>
          Effect.andThen(
            Hooks.on(
              resumeCall,
              (value) =>
                Effect.sync(() => {
                  asking.push(value.call.id);
                  return { ...value, result: { failed: false, text: "done earlier" } };
                }),
              { stage: "extend" },
            ),
            Hooks.on(
              toolCall,
              (value) =>
                Effect.sync(() => {
                  ran.push(value.call.id);
                  return { ...value, result: { failed: false, text: "ran" } };
                }),
              { stage: "extend" },
            ),
          ),
        );
        expect(asking).toStrictEqual(["call_2"]);
        expect(ran).toStrictEqual(["call_3"]);
        expect(kinds(seen.entries).filter((kind) => kind === "resume")).toHaveLength(2);
        expect(seen.request.messages.slice(3, 5)).toStrictEqual([
          result("call_2", false, "done earlier"),
          result("call_3", false, "ran"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "writes its own text without asking the hook once five restarts in a row left the call without a result, and the run ends Done",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* firstKernel(dir);
        let asks = 0;
        for (let at = 0; at < 4; at++) {
          const running = yield* Deferred.make<void>();
          const models = yield* scriptedModels;
          yield* asUi(models, Deferred.await(running), {
            dir,
            more: onResume((value) =>
              Effect.andThen(
                Effect.sync(() => asks++),
                hang(running)(value),
              ),
            ),
          });
        }
        const last: Array<string> = [];
        const seen = yield* secondKernel(dir, () =>
          Hooks.on(resumeCall, (value) => Effect.sync(() => (last.push(value.call.id), value)), {
            stage: "extend",
          }),
        );
        expect(asks).toBe(4);
        expect(last).toStrictEqual([]);
        expect(callTwo(seen.entries)).toMatchObject({
          failed: true,
          text: noResultText,
        });
        expect(callTwo(seen.entries)).not.toHaveProperty("startedAt");
        expect(seen.entries.at(-1)?.data).toStrictEqual({ _tag: "Done" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks the hook for every call of a run that restarts more than five times, each restart after a tool-result",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const names = ["a1", "a2", "a3", "a4", "a5", "a6"];
        const sixCalls = replyWith(names.map((name) => callOf(`call_${name}`, name)));
        const hangOn = (stop: string, running: Deferred.Deferred<void>) =>
          Hooks.on(
            toolCall,
            (value) =>
              value.call.name === stop
                ? Effect.andThen(Deferred.succeed(running, undefined), Effect.never)
                : Effect.succeed({ ...value, result: { failed: false, text: "ran" } }),
            { stage: "extend" },
          );
        const answerFirst = Hooks.on(
          resumeCall,
          (value) => Effect.succeed({ ...value, result: { failed: false, text: "was done" } }),
          { stage: "extend" },
        );
        const models1 = yield* scriptedModels;
        const running1 = yield* Deferred.make<void>();
        yield* asUi(
          models1,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models1, sixCalls);
            yield* Deferred.await(running1);
          }),
          { dir, more: () => hangOn("a2", running1) },
        );
        for (const stop of ["a3", "a4", "a5", "a6"]) {
          const running = yield* Deferred.make<void>();
          const models = yield* scriptedModels;
          yield* asUi(models, Deferred.await(running), {
            dir,
            more: () => Effect.andThen(answerFirst, hangOn(stop, running)),
          });
        }
        const seen = yield* secondKernel(dir, () => answerFirst);
        expect(seen.request.messages.filter(({ role }) => role === "result")).toStrictEqual([
          result("call_a1", false, "ran"),
          ...names.slice(1).map((name) => result(`call_${name}`, false, "was done")),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "renders the resumed call as one without a result while its resume-tool-call handler works",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* firstKernel(dir);
        const running = yield* Deferred.make<void>();
        const models = yield* scriptedModels;
        const rendered = yield* asUi(
          models,
          Effect.andThen(Deferred.await(running), Actions.call(render, { session: S1 })),
          { dir, more: onResume(hang(running)) },
        );
        if (!("messages" in rendered)) return expect.fail("rendered NoSession");
        expect(rendered.messages).toStrictEqual([user("打印机打印不了")]);
      }).pipe(Effect.scoped),
  );
});
