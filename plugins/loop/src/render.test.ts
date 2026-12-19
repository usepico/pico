import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Hooks } from "@usepico/kernel-api";
import { InputId, LoopApi, type LoopEntry } from "@usepico/loop/api";
import { type Message, ToolCallId, ToolName } from "@usepico/models/api";
import { transcript } from "@usepico/transcript";
import { TranscriptApi } from "@usepico/transcript/api";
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
  S2,
  S9,
  scriptedModels,
  tempDir,
  text,
  transient,
  until,
  untilSleeping,
  user,
} from "../test/loop.ts";

const { archive, create, render, send } = LoopApi.actions;
const remove = LoopApi.actions.delete;
const I4 = InputId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QV");
const I5 = InputId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QW");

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

const note = (at: number) => ({ kind: "note", data: { at } });

const quickTools = () =>
  Hooks.on(
    LoopApi.hooks["tool-call"],
    (value) =>
      Effect.succeed({ ...value, result: { failed: false, text: `${value.call.name} ran` } }),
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
          { more: withPartAndTool },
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
          {
            more: () =>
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
                      return {
                        ...value,
                        result: { failed: false, text: `${value.call.name} ran` },
                      };
                    }),
                  { stage: "extend" },
                ),
              ),
          },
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
          {
            more: () =>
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
          },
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
    "renders what an init handler that hides entries leaves, as the next run's request does: A and C-new after A, B, C-old and a rewind to B",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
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
            yield* Actions.call(send, { session: S1, id: I3, text: "C-old" });
            yield* answer(models, text("reply to C-old"));
            yield* until(S1, runEnds(3));
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [{ kind: "rewind", data: { input: b } }],
            });
            yield* Actions.call(send, { session: S1, id: I4, text: "C-new" });
            yield* answer(models, text("reply to C-new"));
            yield* until(S1, runEnds(4));
            const rendered = yield* Actions.call(render, { session: S1 });
            yield* Actions.call(send, { session: S1, id: I5, text: "go" });
            const next = yield* nextRequest(models);
            yield* reply(next, text("went"));
            yield* until(S1, runEnds(5));
            return { rendered, sent: next.input };
          }),
          {
            more: () =>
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
          },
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
          user("C-new"),
          assistant("reply to C-new"),
        ]);
        expect(seen.sent.messages).toStrictEqual([...seen.rendered.messages, user("go")]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "while the run waits on its model after every call of the reply has its result, renders every entry, as that request read",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "A" });
            yield* answer(models, replyWith([callOf("c1", "lpstat")]));
            const waiting = yield* nextRequest(models);
            const entries = yield* readAll(S1);
            const rendered = yield* Actions.call(render, { session: S1 });
            yield* reply(waiting, text("好了"));
            yield* until(S1, runEnds(1));
            return { entries, rendered, waiting: waiting.input };
          }),
          { more: quickTools },
        );
        expect(seen.entries.map(({ kind }) => kind).slice(-2)).toStrictEqual([
          "model-result",
          "tool-result",
        ]);
        if (!("messages" in seen.rendered)) return expect.fail("rendered NoSession");
        const { through, ...sent } = seen.rendered;
        expect(sent).toStrictEqual(seen.waiting);
        expect(sent.messages.at(-1)).toMatchObject({ role: "result", call: "c1" });
        expect(through).toBe(seen.entries.at(-1)?.seq);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "while the run waits to retry after an Error result, renders every entry, as the retried request does",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "A" });
            yield* answer(models, replyWith([callOf("c1", "lpstat")]));
            yield* answer(models, transient(2000));
            yield* untilSleeping(2000);
            const entries = yield* readAll(S1);
            const rendered = yield* Actions.call(render, { session: S1 });
            yield* TestClock.adjust(2000);
            const retried = yield* nextRequest(models);
            yield* reply(retried, text("好了"));
            yield* until(S1, runEnds(1));
            return { entries, rendered, retried: retried.input };
          }),
          { more: quickTools },
        );
        expect(seen.entries.at(-1)?.data).toMatchObject({ _tag: "Error" });
        if (!("messages" in seen.rendered)) return expect.fail("rendered NoSession");
        const { through, ...sent } = seen.rendered;
        expect(sent).toStrictEqual(seen.retried);
        expect(through).toBe(seen.entries.at(-1)?.seq);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "after a restart resumes a run whose tool call never got its result, renders every entry, the call included, as the resumed run's request does",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models1 = yield* scriptedModels;
        const started = yield* Deferred.make<void>();
        yield* asUi(
          models1,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "A" });
            yield* answer(models1, replyWith([callOf("c1", "sleep")]));
            yield* Deferred.await(started);
          }),
          {
            dir,
            more: () =>
              Hooks.on(
                LoopApi.hooks["tool-call"],
                () => Effect.andThen(Deferred.succeed(started, undefined), Effect.never),
                { stage: "extend" },
              ),
          },
        );
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            const resumed = yield* nextRequest(models);
            const entries = yield* readAll(S1);
            const rendered = yield* Actions.call(render, { session: S1 });
            yield* reply(resumed, text("好了"));
            yield* until(S1, runEnds(1));
            return { entries, rendered, resumed: resumed.input };
          }),
          { dir },
        );
        expect(seen.entries.map(({ kind }) => kind).slice(-2)).toStrictEqual([
          "model-result",
          "resume",
        ]);
        if (!("messages" in seen.rendered)) return expect.fail("rendered NoSession");
        const { through, ...sent } = seen.rendered;
        expect(sent).toStrictEqual(seen.resumed);
        expect(sent.messages).toContainEqual(
          expect.objectContaining({ role: "assistant", parts: [callOf("c1", "sleep")] }),
        );
        expect(through).toBe(seen.entries.at(-1)?.seq);
      }).pipe(Effect.scoped),
  );

  it.effect("answers NoSession when the session is deleted between two pages of its entries", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const reached = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      let armed = false;
      const pausing: typeof transcript = {
        ...transcript,
        setup: (settings) =>
          Effect.map(transcript.setup(settings), (handlers) => ({
            ...handlers,
            read: {
              run: (read, call) => {
                if (!armed || read.after === undefined) return handlers.read.run(read, call);
                armed = false;
                return Effect.andThen(
                  Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(release)),
                  handlers.read.run(read, call),
                );
              },
            },
          })),
      };
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(TranscriptApi.actions.write, {
            session: S1,
            entries: [note(0), ...Array.from({ length: 149 }, (_, at) => note(at + 1))],
          });
          armed = true;
          const rendering = yield* Effect.forkChild(Actions.call(render, { session: S1 }));
          yield* Deferred.await(reached);
          yield* Actions.call(archive, { session: S1, archived: true });
          const deleted = yield* Actions.call(remove, { session: S1 });
          yield* Deferred.succeed(release, undefined);
          return { deleted, rendered: yield* Fiber.join(rendering) };
        }),
        { transcript: pausing },
      );
      expect(seen).toStrictEqual({ deleted: { _tag: "Deleted" }, rendered: { _tag: "NoSession" } });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers NoSession for an unknown session and for one pico/loop did not create, and runs no request handler",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        let handled = 0;
        const seen = yield* asUi(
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
          {
            more: () =>
              Hooks.on(
                LoopApi.hooks.request,
                (value) => Effect.sync(() => ((handled += 1), value)),
                {
                  stage: "extend",
                },
              ),
          },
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
