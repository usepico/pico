import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { ActionName, Actions, Hooks } from "@usepico/kernel-api";
import { ImageHash } from "@usepico/images/api";
import { LoopApi } from "@usepico/loop/api";
import { type Reply, type Tool, ToolCallId, ToolName } from "@usepico/models/api";
import {
  answer,
  asUi,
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
  scriptedModels,
  shown,
  started,
  tempDir,
  text,
  until,
  user,
} from "../../test/loop.ts";

const { create, interrupt, render, send } = LoopApi.actions;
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

describe("a tool result with images", () => {
  it.effect("is written with them, and the request and a render send them after its text", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const shot = {
        session: S1,
        hash: ImageHash.make("0f".repeat(32)),
        mime: "image/png",
        width: 40,
        height: 30,
      } as const;
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* started;
          yield* answer(models, replyWith([callOf("call_1", "camera")]));
          const second = yield* answer(models, text("打印机好了"));
          const entries = yield* until(S1, runEnds(1));
          const rendered = yield* Actions.call(LoopApi.actions.render, { session: S1 });
          return { second: second.input, entries, rendered };
        }),
        {
          more: onToolCall((value) =>
            Effect.succeed({
              ...value,
              result: { failed: false, text: "PNG image, 40x30", images: [shot] },
            }),
          ),
        },
      );
      expect(seen.entries.find(({ kind }) => kind === "tool-result")?.data).toStrictEqual({
        call: "call_1",
        failed: false,
        text: "PNG image, 40x30",
        images: [shot],
      });
      const sent = {
        role: "result",
        call: "call_1",
        failed: false,
        parts: [
          { type: "text", text: "PNG image, 40x30" },
          { type: "image", ...shot },
        ],
      };
      expect(seen.second.messages.at(-1)).toStrictEqual(sent);
      expect(seen.rendered).toMatchObject({ messages: [{}, {}, sent, {}] });
    }).pipe(Effect.scoped),
  );
});

describe("a Reply with tool calls", () => {
  const lpstat = callOf("call_1", "lpstat", { printer: "hp" });
  const cancel = callOf("call_2", "cancel");
  const asked = replyWith([{ type: "text", text: "我查一下" }, lpstat, cancel]);

  it.effect(
    "answers its calls one at a time in order through the tool-call hook, writes a tool-result for each, then sends the next request with the results after the reply",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const calls: Array<ToolCall> = [];
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, asked);
            const second = yield* answer(models, text("打印机好了"));
            return { second: second.input, entries: yield* until(S1, runEnds(1)) };
          }),
          { more: answering(calls) },
        );
        expect(calls).toStrictEqual([
          {
            session: S1,
            cwd: "/tmp/w",
            plugins: expect.arrayContaining([LoopApi.name, "test/ui"]),
            call: { id: "call_1", name: "lpstat", input: { printer: "hp" } },
            result: null,
          },
          {
            session: S1,
            cwd: "/tmp/w",
            plugins: expect.arrayContaining([LoopApi.name, "test/ui"]),
            call: { id: "call_2", name: "cancel", input: {} },
            result: null,
          },
        ]);
        expect(shown(seen.entries).slice(3)).toStrictEqual([
          { kind: "model-result", key: null, data: { ...asked, seen: seen.entries[2]?.seq } },
          {
            kind: "tool-result",
            key: null,
            data: {
              call: "call_1",
              failed: false,
              text: "lpstat ran",
              action: "acme/cups/lpstat",
              output: { ran: "lpstat" },
            },
          },
          {
            kind: "tool-result",
            key: null,
            data: {
              call: "call_2",
              failed: false,
              text: "cancel ran",
              action: "acme/cups/cancel",
              output: { ran: "cancel" },
            },
          },
          {
            kind: "model-result",
            key: null,
            data: { ...text("打印机好了"), seen: seen.entries[5]?.seq },
          },
          { kind: "run-end", key: null, data: { _tag: "Done" } },
        ]);
        expect(seen.second.messages).toStrictEqual([
          user("打印机打印不了"),
          assistant(asked.content),
          result("call_1", false, "lpstat ran"),
          result("call_2", false, "cancel ran"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("answers each call of a Reply even when two calls share an id", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const calls: Array<ToolCall> = [];
      const twice = replyWith([
        callOf("same", "lpstat", { printer: "hp" }),
        callOf("same", "lpstat", { printer: "canon" }),
      ]);
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* started;
          yield* answer(models, twice);
          const second = yield* answer(models, text("两台都好了"));
          return { second: second.input, entries: yield* until(S1, runEnds(1)) };
        }),
        { more: answering(calls) },
      );
      expect(calls.map(({ call }) => call.input)).toStrictEqual([
        { printer: "hp" },
        { printer: "canon" },
      ]);
      expect(kinds(seen.entries).slice(3)).toStrictEqual([
        "model-result",
        "tool-result",
        "tool-result",
        "model-result",
        "run-end",
      ]);
      expect(seen.second.messages).toStrictEqual([
        user("打印机打印不了"),
        assistant(twice.content),
        result("same", false, "lpstat ran"),
        result("same", false, "lpstat ran"),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "records a handler's result against the call it answers and stores only the result's fields",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const cached = {
          call: "call_0",
          failed: false,
          text: "lpstat ran",
          action: ActionName.make("acme/cups/lpstat"),
          output: { ran: "lpstat" },
          cachedAt: 1,
        };
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, replyWith([lpstat]));
            const second = yield* answer(models, text("打印机好了"));
            return { second: second.input, entries: yield* until(S1, runEnds(1)) };
          }),
          { more: onToolCall((value) => Effect.succeed({ ...value, result: cached })) },
        );
        expect(seen.entries[4]?.data).toStrictEqual({
          call: "call_1",
          failed: false,
          text: "lpstat ran",
          action: "acme/cups/lpstat",
          output: { ran: "lpstat" },
        });
        expect(seen.second.messages.at(-1)).toStrictEqual(result("call_1", false, "lpstat ran"));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers a call no handler answers as failed, no plugin ran the tool, and calls the model again",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const bash = replyWith([callOf("call_1", "bash", { command: "lpstat -p" })]);
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, bash);
            const second = yield* answer(models, text("没有工具可用"));
            return { second: second.input, entries: yield* until(S1, runEnds(1)) };
          }),
          {
            more: () => Hooks.on(toolCall, () => Effect.fail("cups is down"), { stage: "extend" }),
          },
        );
        expect(kinds(seen.entries).slice(3)).toStrictEqual([
          "model-result",
          "tool-result",
          "model-result",
          "run-end",
        ]);
        expect(seen.entries[4]?.data).toStrictEqual({
          call: "call_1",
          failed: true,
          text: "no plugin ran the tool bash",
        });
        expect(seen.second.messages.at(-1)).toStrictEqual(
          result("call_1", true, "no plugin ran the tool bash"),
        );
        expect(seen.entries.at(-1)?.data).toStrictEqual({ _tag: "Done" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "puts the results after the reply and before inputs sent during the request and the call",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const release = yield* Deferred.make<void>();
        const running = yield* Deferred.make<void>();
        const lpstatOnly = replyWith([lpstat]);
        const second = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            const first = yield* nextRequest(models);
            yield* Actions.call(send, { session: S1, id: I2, text: "算了，查下墨盒" });
            yield* reply(first, lpstatOnly);
            yield* Deferred.await(running);
            yield* Actions.call(send, { session: S1, id: I3, text: "还是先看打印机" });
            yield* Deferred.succeed(release, undefined);
            return (yield* answer(models, text("好的"))).input;
          }),
          {
            more: onToolCall((value) =>
              Effect.gen(function* () {
                yield* Deferred.succeed(running, undefined);
                yield* Deferred.await(release);
                return { ...value, result: { failed: false, text: "hp idle" } };
              }),
            ),
          },
        );
        expect(second.messages).toStrictEqual([
          user("打印机打印不了"),
          assistant(lpstatOnly.content),
          result("call_1", false, "hp idle"),
          user("算了，查下墨盒"),
          user("还是先看打印机"),
        ]);
      }).pipe(Effect.scoped),
  );
});

describe("a tool call the run does not finish", () => {
  const lpstat = replyWith([callOf("call_1", "lpstat")]);
  const blocking = (running: Deferred.Deferred<void>, stopped: Deferred.Deferred<void>) =>
    onToolCall((value) =>
      Effect.andThen(Deferred.succeed(running, undefined), Effect.never).pipe(
        Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
        Effect.as(value),
      ),
    );

  it.effect(
    "an interrupt stops the handler and writes no tool-result; the next run's request answers the call as failed, the run ended",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const running = yield* Deferred.make<void>();
        const stopped = yield* Deferred.make<void>();
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, lpstat);
            yield* Deferred.await(running);
            yield* Actions.call(interrupt, { session: S1 });
            yield* Deferred.await(stopped);
            const interrupted = kinds(yield* readAll(S1));
            const rendered = yield* Actions.call(render, { session: S1 });
            yield* Actions.call(send, { session: S1, id: I2, text: "怎么停了" });
            const next = yield* answer(models, text("刚才被打断了"));
            yield* until(S1, runEnds(2));
            return { interrupted, rendered, next: next.input };
          }),
          { more: blocking(running, stopped) },
        );
        expect(seen.interrupted.slice(3)).toStrictEqual(["model-result", "run-end"]);
        expect(seen.next.messages).toStrictEqual([
          user("打印机打印不了"),
          assistant(lpstat.content),
          result("call_1", true, "interrupted: the run ended"),
          user("怎么停了"),
        ]);
        expect(seen.rendered).toMatchObject({ messages: seen.next.messages.slice(0, -1) });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a restart writes resume, does not run the call again, and the request answers it as failed, pico restarted, after the stored result of the call before it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models1 = yield* scriptedModels;
        const running = yield* Deferred.make<void>();
        const asked = replyWith([callOf("call_1", "lpstat"), callOf("call_2", "lpq")]);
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
        const models = yield* scriptedModels;
        const calls: Array<ToolCall> = [];
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            const request = yield* answer(models, text("刚才重启了"));
            return { request: request.input, entries: yield* until(S1, runEnds(1)) };
          }),
          { dir, more: answering(calls) },
        );
        expect(calls).toStrictEqual([]);
        expect(kinds(seen.entries).slice(3)).toStrictEqual([
          "model-result",
          "tool-result",
          "resume",
          "model-result",
          "run-end",
        ]);
        expect(seen.request.messages).toStrictEqual([
          user("打印机打印不了"),
          assistant(asked.content),
          result("call_1", false, "hp idle"),
          result("call_2", true, "interrupted: pico restarted while this ran"),
        ]);
      }).pipe(Effect.scoped),
  );
});

describe("the request hook", () => {
  it.effect(
    "runs before each request and the request carries the model, system, tools and entries its last handler returns",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const values: Array<typeof LoopApi.hooks.request.value.Type> = [];
        const lpstat: Tool = {
          name: ToolName.make("lpstat"),
          description: "Show printer status.",
          input: { type: "object" },
        };
        yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, replyWith([callOf("call_1", "lpstat")]));
            yield* answer(models, text("好了"));
            yield* until(S1, runEnds(1));
          }),
          {
            more: () =>
              Effect.andThen(
                Hooks.on(
                  LoopApi.hooks.request,
                  (value) =>
                    Effect.sync(() => {
                      values.push(value);
                      return {
                        ...value,
                        system: [...value.system, { priority: 0, text: "Be brief." }],
                        tools: [...value.tools, lpstat],
                      };
                    }),
                  { stage: "extend" },
                ),
                answering([])(),
              ),
          },
        );
        expect(values.map(({ entries }) => kinds(entries))).toStrictEqual([
          ["model", "input", "run-start"],
          ["model", "input", "run-start", "model-result", "tool-result"],
        ]);
        expect({ ...values[0], entries: [] }).toStrictEqual({
          session: S1,
          cwd: "/tmp/w",
          model: fable,
          last: values[0]?.entries.at(-1)?.seq,
          plugins: expect.arrayContaining([LoopApi.name, "test/ui"]),
          system: [],
          tools: [],
          entries: [],
        });
        expect(models.seen.map(({ system, tools }) => ({ system, tools }))).toStrictEqual([
          { system: ["Be brief."], tools: [lpstat] },
          { system: ["Be brief."], tools: [lpstat] },
        ]);
      }).pipe(Effect.scoped),
  );
});

describe("the request and tool-call hooks", () => {
  it.effect(
    "carry the session's working directory as cwd on every request and call of a run, and of the run a restart resumes",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const seen: Array<readonly [hook: string, cwd: string]> = [];
        const recording = () =>
          Effect.andThen(
            Hooks.on(
              LoopApi.hooks.request,
              (value) =>
                Effect.sync(() => {
                  seen.push(["request", value.cwd]);
                  return value;
                }),
              { stage: "extend" },
            ),
            Hooks.on(
              toolCall,
              (value) =>
                Effect.sync(() => {
                  seen.push(["tool-call", value.cwd]);
                  return { ...value, result: { failed: false, text: "hp idle" } };
                }),
              { stage: "extend" },
            ),
          );
        const models1 = yield* scriptedModels;
        yield* asUi(
          models1,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/proj", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "打印机打印不了" });
            yield* answer(models1, replyWith([callOf("call_1", "lpstat")]));
            yield* nextRequest(models1);
          }),
          { dir, more: recording },
        );
        const models2 = yield* scriptedModels;
        yield* asUi(
          models2,
          Effect.gen(function* () {
            yield* answer(models2, replyWith([callOf("call_2", "lpstat")]));
            yield* answer(models2, text("打印机好了"));
            yield* until(S1, runEnds(1));
          }),
          { dir, more: recording },
        );
        expect(seen).toStrictEqual([
          ["request", "/tmp/proj"],
          ["tool-call", "/tmp/proj"],
          ["request", "/tmp/proj"],
          ["request", "/tmp/proj"],
          ["tool-call", "/tmp/proj"],
          ["request", "/tmp/proj"],
        ]);
      }).pipe(Effect.scoped),
  );
});
