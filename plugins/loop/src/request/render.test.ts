import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Hooks, PluginName } from "@usepico/kernel-api";
import { InputId, LoopApi, type LoopEntry } from "@usepico/loop/api";
import { type Message, ToolCallId, ToolName } from "@usepico/models/api";
import { transcript } from "@usepico/transcript";
import { Seq, TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  fable,
  I1,
  I2,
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
} from "../../test/loop.ts";

const { archive, create, model, render, send } = LoopApi.actions;
const remove = LoopApi.actions.delete;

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
    "renders what the next run sends: its request has the same model, system, tools and cache key, and the rendered messages then the new input, all as the request handlers leave them",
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
          {
            more: () =>
              Effect.andThen(
                withPartAndTool(),
                Hooks.on(
                  LoopApi.hooks.request,
                  (value) =>
                    Effect.succeed({
                      ...value,
                      entries: value.entries.filter(({ kind }) => kind !== "model-result"),
                    }),
                  { stage: "init" },
                ),
              ),
          },
        );
        expect(seen.rendered).toStrictEqual({
          model: fable,
          system: ["You fix printers in /tmp/w."],
          tools: [printers],
          messages: [user("A")],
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
    "while a tool call of the run executes, renders the messages of the request that led to it, with no call left without its result and without an input that arrived during that request, and writes nothing",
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
            const latest = yield* nextRequest(models);
            yield* Actions.call(send, { session: S1, id: I2, text: "B during the call" });
            yield* reply(latest, second);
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
        expect(seen.entries.map(({ kind }) => kind).slice(-4)).toStrictEqual([
          "tool-result",
          "input",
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
        expect(executing?.data).toMatchObject({ seen: seen.rendered.through });
        const { through: _, ...sent } = seen.rendered;
        expect(sent).toStrictEqual(seen.latest);
        expect(seen.after).toBe(seen.before);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "while a tool call of the run executes, fails when a request handler adds an entry between through and the session's newest seq, and renders the entry a handler adds above that seq as the last message",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const started = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        let above = false;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "A" });
            yield* answer(models, replyWith([callOf("c1", "sleep")]));
            yield* Deferred.await(started);
            const entries = yield* readAll(S1);
            const failed = yield* Effect.flip(
              Effect.andThen(Actions.call(render, { session: S1 }), Effect.die("it rendered")),
            );
            above = true;
            const rendered = yield* Actions.call(render, { session: S1 });
            yield* Deferred.succeed(release, undefined);
            yield* answer(models, text("好了"));
            yield* until(S1, runEnds(1));
            return { entries, failed: failed.reason.message, rendered };
          }),
          {
            more: () =>
              Effect.andThen(
                Hooks.on(
                  LoopApi.hooks.request,
                  (value) =>
                    Effect.succeed({
                      ...value,
                      entries: [
                        ...value.entries,
                        {
                          seq: Seq.make(
                            above ? value.last + 1 : (value.entries.at(-1)?.seq ?? 0) + 1,
                          ),
                          kind: "input",
                          key: InputId.make("01KDVDNC7Q2YJ4TW0N8X9PRB5M"),
                          data: { from: PluginName.make("test/x"), notice: true, text: "INDEX" },
                        } satisfies LoopEntry,
                      ],
                    }),
                  { stage: "extend" },
                ),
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
              ),
          },
        );
        const runStart = seen.entries.find(({ kind }) => kind === "run-start")?.seq;
        const newest = seen.entries.at(-1);
        expect(newest?.kind).toBe("model-result");
        expect(seen.failed).toBe(
          `the request hook added an entry of kind input at seq ${(runStart ?? 0) + 1}, at or below the session's newest seq ${newest?.seq}; an added entry needs a seq above ${newest?.seq}`,
        );
        if (!("messages" in seen.rendered)) return expect.fail("rendered NoSession");
        expect(seen.rendered.through).toBe(runStart);
        expect(seen.rendered.messages).toStrictEqual([user("A"), user("[from test/x]\nINDEX")]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "while the run waits on its model after every call of the reply has its result, and while it waits to retry after an Error result, renders every entry, as the request that follows reads",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const rendering = Effect.all({
          entries: readAll(S1),
          rendered: Actions.call(render, { session: S1 }),
        });
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "A" });
            yield* answer(models, replyWith([callOf("c1", "lpstat")]));
            const waiting = yield* nextRequest(models);
            const atWait = yield* rendering;
            yield* reply(waiting, transient(2000));
            yield* untilSleeping(2000);
            const atRetry = yield* rendering;
            yield* TestClock.adjust(2000);
            const retried = yield* nextRequest(models);
            yield* reply(retried, text("好了"));
            yield* until(S1, runEnds(1));
            return { atWait, atRetry, requests: [waiting.input, retried.input] };
          }),
          { more: quickTools },
        );
        expect(seen.atWait.entries.map(({ kind }) => kind).slice(-2)).toStrictEqual([
          "model-result",
          "tool-result",
        ]);
        expect(seen.atRetry.entries.at(-1)?.data).toMatchObject({ _tag: "Error" });
        expect([seen.atWait, seen.atRetry].map(({ rendered }) => rendered)).toStrictEqual(
          [seen.atWait, seen.atRetry].map(({ entries }, at) => ({
            ...seen.requests[at],
            through: entries.at(-1)?.seq,
          })),
        );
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
    "answers NoSession, as model does, for an unknown session and for one pico/loop did not create, and runs no request handler",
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
            const asModel = [
              yield* Actions.call(model, { session: S9 }),
              yield* Actions.call(model, { session: S2 }),
            ];
            const handledBefore = handled;
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(render, { session: S1 });
            return { unknown, bare, asModel, handledBefore };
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
          asModel: [{ _tag: "NoSession" }, { _tag: "NoSession" }],
          handledBefore: 0,
        });
        expect(handled).toBe(1);
      }).pipe(Effect.scoped),
  );
});
