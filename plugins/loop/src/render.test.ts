import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { Actions, Hooks } from "@usepico/kernel-api";
import { InputId, LoopApi, type LoopEntry } from "@usepico/loop/api";
import { type Message, ToolCallId, ToolName } from "@usepico/models/api";
import { TranscriptApi } from "@usepico/transcript/api";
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
  replyWith,
  runEnds,
  S1,
  S2,
  S9,
  scriptedModels,
  text,
  until,
  user,
} from "../test/loop.ts";

const { create, send } = LoopApi.actions;
const { render } = LoopApi.actions;
const I4 = InputId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QV");

const callOf = (id: string, name: string) =>
  ({ type: "call", id: ToolCallId.make(id), name: ToolName.make(name), input: {} }) as const;

const printers = {
  name: ToolName.make("printers"),
  description: "List the printers.",
  input: { type: "object" },
};

// A request handler that adds a system part and a tool, so the render's system and tools have
// something to match.
const withPartAndTool = () =>
  Hooks.on(
    LoopApi.hooks.request,
    (value) =>
      Effect.succeed({
        ...value,
        system: [...value.system, { priority: 100, text: `You fix printers in ${value.cwd}.` }],
        tools: [...value.tools, printers],
      }),
    { stage: "extend" },
  );

const newest = (session: typeof S1) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, { session, order: "desc", limit: 1 }),
    ({ last }) => last,
  );

const unansweredCalls = (messages: ReadonlyArray<Message>) => {
  const results = new Set(messages.flatMap((m) => (m.role === "result" ? [m.call] : [])));
  return messages.flatMap((m) =>
    m.role === "assistant"
      ? m.parts.flatMap((part) => (part.type === "call" && !results.has(part.id) ? [part.id] : []))
      : [],
  );
};

describe("pico/loop/render", () => {
  it.effect(
    "renders what the next run sends: its request has the same model, system, tools and cache key, and the rendered messages then the new input",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "A" });
            yield* answer(models, text("reply to A"));
            const ended = yield* until(S1, runEnds(1));
            const before = yield* newest(S1);
            const rendered = yield* Actions.call(render, { session: S1 });
            const after = yield* newest(S1);
            yield* Actions.call(send, { session: S1, id: I2, text: "go" });
            const next = yield* nextRequest(models);
            yield* reply(next, text("went"));
            yield* until(S1, runEnds(2));
            return { ended, before, after, rendered, sent: next.input };
          }),
          withPartAndTool,
        );
        expect(seen.rendered).toStrictEqual({
          model: fable,
          system: ["You fix printers in /tmp/w."],
          tools: [printers],
          messages: [
            user("A"),
            { role: "assistant", model: fable, parts: [{ type: "text", text: "reply to A" }] },
          ],
          cacheKey: S1,
          through: seen.ended.at(-1)?.seq,
        });
        expect(seen.after).toBe(seen.before);
        if (!("messages" in seen.rendered)) return;
        const { through: _, messages, ...rest } = seen.rendered;
        expect(seen.sent).toStrictEqual({ ...rest, messages: [...messages, user("go")] });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "while a tool call of the run executes, renders the messages of the request that led to it, with no call left without its result, and writes nothing",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const quick = callOf("c1", "lpstat");
        const second = replyWith([
          { type: "text", text: "再查一下" },
          callOf("c2", "lpq"),
          callOf("c3", "sleep"),
        ]);
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "A" });
            yield* answer(models, replyWith([quick]));
            const latest = yield* answer(models, second);
            yield* Deferred.await(started);
            const entries = yield* readAll(S1);
            const before = yield* newest(S1);
            const rendered = yield* Actions.call(render, { session: S1 });
            const after = yield* newest(S1);
            yield* Deferred.succeed(release, undefined);
            yield* answer(models, text("好了"));
            yield* until(S1, runEnds(1));
            return { entries, before, after, rendered, latest: latest.input };
          }),
          () =>
            Effect.andThen(
              withPartAndTool(),
              Hooks.on(
                LoopApi.hooks["tool-call"],
                (value) =>
                  Effect.gen(function* () {
                    if (value.call.name === "sleep") {
                      yield* Deferred.succeed(started, undefined);
                      yield* Deferred.await(release);
                    }
                    return { ...value, result: { failed: false, text: `${value.call.name} ran` } };
                  }),
                { stage: "extend" },
              ),
            ),
        );
        const executing = seen.entries.findLast(({ kind }) => kind === "model-result");
        expect(seen.entries.map(({ kind }) => kind).slice(-3)).toStrictEqual([
          "tool-result",
          "model-result",
          "tool-result",
        ]);
        if (!("messages" in seen.rendered)) return expect.fail("rendered NoSession");
        expect(seen.rendered.messages).toStrictEqual(seen.latest.messages);
        expect(seen.rendered.messages).toContainEqual({
          role: "result",
          call: "c1",
          failed: false,
          parts: [{ type: "text", text: "lpstat ran" }],
        });
        expect(unansweredCalls(seen.rendered.messages)).toStrictEqual([]);
        expect(seen.rendered.through).toBe((executing?.seq ?? 0) - 1);
        const { through: _, ...sent } = seen.rendered;
        expect(sent).toStrictEqual(seen.latest);
        expect(seen.after).toBe(seen.before);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "while a tool call executes, leaves out an input that arrived during the model call that led to it, as that request did",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "A" });
            const first = yield* nextRequest(models);
            yield* Actions.call(send, { session: S1, id: I2, text: "B during the call" });
            yield* reply(first, replyWith([callOf("c1", "sleep")]));
            yield* Deferred.await(started);
            const entries = yield* readAll(S1);
            const rendered = yield* Actions.call(render, { session: S1 });
            yield* Deferred.succeed(release, undefined);
            yield* answer(models, text("好了"));
            yield* until(S1, runEnds(1));
            return { entries, rendered, first: first.input };
          }),
          () =>
            Hooks.on(
              LoopApi.hooks["tool-call"],
              (value) =>
                Effect.gen(function* () {
                  yield* Deferred.succeed(started, undefined);
                  yield* Deferred.await(release);
                  return { ...value, result: { failed: false, text: "slept" } };
                }),
              { stage: "extend" },
            ),
        );
        const result = seen.entries.find(({ kind }) => kind === "model-result");
        expect(seen.entries.map(({ kind }) => kind)).toStrictEqual([
          "model",
          "input",
          "run-start",
          "input",
          "model-result",
        ]);
        if (!("messages" in seen.rendered)) return expect.fail("rendered NoSession");
        expect(seen.rendered.messages).toStrictEqual([user("A")]);
        expect(seen.rendered.messages).toStrictEqual(seen.first.messages);
        expect(result?.data).toMatchObject({ seen: seen.rendered.through });
        expect(seen.rendered.through).toBe(seen.entries[2]?.seq);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "renders what an init handler that hides entries leaves, as the next run's request does",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "A" });
            yield* answer(models, text("reply to A"));
            yield* until(S1, runEnds(1));
            const { seq: b } = yield* Effect.flatMap(
              Actions.call(send, { session: S1, id: I2, text: "B" }),
              (sent) => ("seq" in sent ? Effect.succeed(sent) : Effect.die("B not sent")),
            );
            yield* answer(models, text("reply to B"));
            yield* until(S1, runEnds(2));
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [{ kind: "rewind", data: { input: b } }],
            });
            yield* Actions.call(send, { session: S1, id: I3, text: "C" });
            yield* answer(models, text("reply to C"));
            yield* until(S1, runEnds(3));
            const rendered = yield* Actions.call(render, { session: S1 });
            yield* Actions.call(send, { session: S1, id: I4, text: "go" });
            const next = yield* nextRequest(models);
            yield* reply(next, text("went"));
            yield* until(S1, runEnds(4));
            return { rendered, sent: next.input };
          }),
          () =>
            Hooks.on(
              LoopApi.hooks.request,
              (value) => {
                const marker = value.entries.find(({ kind }) => kind === "rewind");
                const from = (marker?.data as { readonly input: number } | undefined)?.input;
                return Effect.succeed({
                  ...value,
                  entries: value.entries.filter(
                    (entry: LoopEntry) =>
                      marker === undefined ||
                      from === undefined ||
                      entry.seq < from ||
                      entry.seq >= marker.seq,
                  ),
                });
              },
              { stage: "init" },
            ),
        );
        const assistant = (said: string) => ({
          role: "assistant",
          model: fable,
          parts: [{ type: "text", text: said }],
        });
        if (!("messages" in seen.rendered)) return expect.fail("rendered NoSession");
        expect(seen.rendered.messages).toStrictEqual([
          user("A"),
          assistant("reply to A"),
          user("C"),
          assistant("reply to C"),
        ]);
        expect(seen.sent.messages).toStrictEqual([...seen.rendered.messages, user("go")]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers NoSession for an unknown session and for one pico/loop did not create, and runs no request handler",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        let handled = 0;
        const seen = yield* asUi(
          yield* dataDir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(TranscriptApi.actions.create, { id: S2, cwd: "/tmp/w" });
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S2,
              entries: [{ kind: "note", data: { text: "not a loop session" } }],
            });
            const unknown = yield* Actions.call(render, { session: S9 });
            const bare = yield* Actions.call(render, { session: S2 });
            const handledBefore = handled;
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(render, { session: S1 });
            return { unknown, bare, handledBefore };
          }),
          () =>
            Hooks.on(LoopApi.hooks.request, (value) => Effect.sync(() => ((handled += 1), value)), {
              stage: "extend",
            }),
        );
        expect(seen).toStrictEqual({
          unknown: { _tag: "NoSession" },
          bare: { _tag: "NoSession" },
          handledBefore: 0,
        });
        expect(handled).toBe(1);
      }).pipe(Effect.scoped),
  );
});
