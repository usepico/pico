import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, Hooks, PluginName } from "@usepico/kernel-api";
import { InputId, isForeign, LoopApi, type LoopEntry } from "@usepico/loop/api";
import { ToolCallId, ToolName } from "@usepico/models/api";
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
  scriptedModels,
  text,
  until,
  user,
} from "../../test/loop.ts";

const { create, render, send } = LoopApi.actions;
const request = LoopApi.hooks.request;
type Request = typeof request.value.Type;

const notice = InputId.make("01KDVDNC7Q2YJ4TW0N8X9PRB5M");

const appendingNotice = () =>
  Hooks.on(
    request,
    (value) =>
      Effect.succeed({
        ...value,
        entries: [
          ...value.entries,
          {
            seq: Seq.make(value.last + 1),
            kind: "input",
            key: notice,
            data: { from: PluginName.make("test/x"), notice: true, text: "INDEX" },
          } satisfies LoopEntry,
        ],
      }),
    { stage: "extend" },
  );

const lpstat = {
  type: "call",
  id: ToolCallId.make("c1"),
  name: ToolName.make("lpstat"),
  input: {},
} as const;

const assistant = (said: string) => ({
  role: "assistant",
  model: fable,
  parts: [{ type: "text", text: said }],
});

describe("the request hook's entries", () => {
  it.effect(
    "are the session's loop entries in the transcript, in seq order, last is the newest one's seq, and the value has no messages",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const values: Array<Request> = [];
        const transcriptAtRequest = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "hi" });
            const pending = yield* nextRequest(models);
            const entries = yield* readAll(S1);
            yield* reply(pending, text("你好"));
            yield* until(S1, runEnds(1));
            return entries;
          }),
          {
            more: () =>
              Hooks.on(request, (value) => Effect.sync(() => (values.push(value), value)), {
                stage: "extend",
              }),
          },
        );
        expect(values).toHaveLength(1);
        expect(Object.keys(values[0] ?? {}).toSorted()).toStrictEqual([
          "cwd",
          "entries",
          "last",
          "model",
          "plugins",
          "session",
          "system",
          "tail",
          "tools",
        ]);
        expect(values[0]?.entries.map(({ seq, kind }) => ({ seq, kind }))).toStrictEqual(
          transcriptAtRequest.map(({ seq, kind }) => ({ seq, kind })),
        );
        expect(values[0]?.last).toBe(transcriptAtRequest.at(-1)?.seq);
        expect(transcriptAtRequest.map(({ kind }) => kind)).toStrictEqual([
          "model",
          "input",
          "run-start",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("that a handler drops never reach the model", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      yield* asUi(
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(send, { session: S1, id: I1, text: "U1" });
          yield* answer(models, text("R1"));
          yield* until(S1, runEnds(1));
          yield* Actions.call(send, { session: S1, id: I2, text: "U2" });
          yield* answer(models, text("R2"));
          yield* until(S1, runEnds(2));
        }),
        {
          more: () =>
            Hooks.on(
              request,
              (value) =>
                Effect.succeed({
                  ...value,
                  entries: value.entries.filter(({ kind }) => kind === "input"),
                }),
              { stage: "extend" },
            ),
        },
      );
      expect(models.seen.map(({ messages }) => messages)).toStrictEqual([
        [user("U1")],
        [user("U1"), user("U2")],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "that a handler appends reach the model in that request only, and the loop never writes them",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const entries = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "hi" });
            yield* answer(models, replyWith([lpstat]));
            yield* answer(models, text("你好"));
            return yield* until(S1, runEnds(1));
          }),
          {
            more: () =>
              Effect.andThen(
                appendingNotice(),
                Hooks.on(
                  LoopApi.hooks["tool-call"],
                  (value) =>
                    Effect.succeed({ ...value, result: { failed: false, text: "hp idle" } }),
                  { stage: "extend" },
                ),
              ),
          },
        );
        expect(models.seen.map(({ messages }) => messages)).toStrictEqual([
          [user("hi"), user("[from test/x]\nINDEX")],
          [
            user("hi"),
            { role: "assistant", model: fable, parts: [lpstat] },
            {
              role: "result",
              call: "c1",
              failed: false,
              parts: [{ type: "text", text: "hp idle" }],
            },
            user("[from test/x]\nINDEX"),
          ],
        ]);
        expect(entries.map(({ kind }) => kind)).toStrictEqual([
          "model",
          "input",
          "run-start",
          "model-result",
          "tool-result",
          "model-result",
          "run-end",
        ]);
        expect(entries.filter(({ key }) => key === notice)).toStrictEqual([]);
        expect(entries.map(({ data }) => data)).not.toContainEqual(
          expect.objectContaining({ text: "INDEX" }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "that a handler appends leave seen to the transcript, so an input that takes an appended seq gets its own request",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const { lastBeforeRequest, entries } = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "hi" });
            const first = yield* nextRequest(models);
            const lastBeforeRequest = (yield* readAll(S1)).at(-1)?.seq;
            const sent = yield* Actions.call(send, { session: S1, id: I2, text: "U2" });
            expect(sent).toStrictEqual({ _tag: "Sent", seq: (lastBeforeRequest ?? 0) + 1 });
            yield* reply(first, text("你好"));
            yield* answer(models, text("收到 U2"));
            return { lastBeforeRequest, entries: yield* until(S1, runEnds(1)) };
          }),
          { more: appendingNotice },
        );
        const [firstResult] = entries.filter(({ kind }) => kind === "model-result");
        expect(firstResult?.data).toMatchObject({ seen: lastBeforeRequest });
        expect(models.seen.map(({ messages }) => messages)).toStrictEqual([
          [user("hi"), user("[from test/x]\nINDEX")],
          [user("hi"), assistant("你好"), user("U2"), user("[from test/x]\nINDEX")],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "that are not loop entries skip the handler that returned them, and the request goes on without them",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "hi" });
            yield* answer(models, text("你好"));
            yield* until(S1, runEnds(1));
          }),
          {
            more: () =>
              Effect.andThen(
                appendingNotice(),
                Hooks.on(
                  request,
                  (value) =>
                    Effect.succeed({
                      ...value,
                      entries: [
                        ...value.entries,
                        {
                          seq: Seq.make(value.last + 1),
                          kind: "input",
                          key: InputId.make("not-a-ulid", { disableChecks: true }),
                          data: { from: PluginName.make("test/y"), notice: true, text: "BAD" },
                        } satisfies LoopEntry,
                      ],
                    }),
                  { stage: "extend" },
                ),
              ),
          },
        );
        expect(models.seen.map(({ messages }) => messages)).toStrictEqual([
          [user("hi"), user("[from test/x]\nINDEX")],
        ]);
      }).pipe(Effect.scoped),
  );
});

// Appends an input from test/x at the seq at picks, with key.
const appendingAt = (at: (value: Request) => Seq, key: InputId = notice) =>
  Hooks.on(
    request,
    (value) =>
      Effect.succeed({
        ...value,
        entries: [
          ...value.entries,
          {
            seq: at(value),
            kind: "input",
            key,
            data: { from: PluginName.make("test/x"), notice: true, text: "INDEX" },
          } satisfies LoopEntry,
        ],
      }),
    { stage: "extend" },
  );

const seqOf = (
  entries: ReadonlyArray<{ readonly seq: Seq; readonly kind: string }>,
  kind: string,
) => entries.find((entry) => entry.kind === kind)?.seq ?? Seq.make(-1);

const renderFailure = Effect.map(
  Effect.flip(Effect.andThen(Actions.call(render, { session: S1 }), Effect.die("it rendered"))),
  ({ reason }) => reason.message,
);

const refused = (kind: string, at: number, last: number) =>
  `the request hook added an entry of kind ${kind} at seq ${at}, at or below the session's newest seq ${last}; an added entry needs a seq above ${last}`;

describe("an entry a request handler adds", () => {
  it.effect(
    "at the seq of a session entry of another kind fails the request: the run ends Failed and render fails, both naming the seq and the newest seq; above last it reaches the model",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        let above = false;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            const created = yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            const rendered = yield* renderFailure;
            const model = seqOf(yield* readAll(S1), "model");
            yield* Actions.call(send, { session: S1, id: I1, text: "hi" });
            const failedRun = yield* until(S1, runEnds(1));
            above = true;
            const renderedAbove = yield* Actions.call(render, { session: S1 });
            yield* Actions.call(send, { session: S1, id: I2, text: "again" });
            const next = yield* answer(models, text("你好"));
            yield* until(S1, runEnds(2));
            return { created, model, failedRun, rendered, renderedAbove, next };
          }),
          {
            more: () =>
              appendingAt((value) =>
                above ? Seq.make(value.last + 1) : seqOf(value.entries, "model"),
              ),
          },
        );
        const { model } = seen;
        expect(seen.created).toStrictEqual({ _tag: "Created" });
        expect(seen.rendered).toBe(refused("input", model, model));
        expect(seen.failedRun.at(-1)?.data).toStrictEqual({
          _tag: "Failed",
          error: refused("input", model, seqOf(seen.failedRun, "run-start")),
        });
        expect(
          "messages" in seen.renderedAbove && seen.renderedAbove.messages.at(-1),
        ).toStrictEqual(user("[from test/x]\nINDEX"));
        expect(models.seen).toHaveLength(1);
        expect(seen.next.input.messages.at(-1)).toStrictEqual(user("[from test/x]\nINDEX"));
      }).pipe(Effect.scoped),
  );

  it.effect(
    "at the seq of a session input with another key fails the request, while a filter handler that changes the data of an entry in place reaches the model",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [{ kind: "input", key: I1, data: { from: "test/ui", text: "hi" } }],
            });
            const input = seqOf(yield* readAll(S1), "input");
            return { input, rendered: yield* renderFailure };
          }),
          { more: () => appendingAt((value) => seqOf(value.entries, "input")) },
        );
        expect(seen.rendered).toBe(refused("input", seen.input, seen.input));

        const changed = yield* scriptedModels;
        const rendered = yield* asUi(
          changed,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "hi" });
            const rendered = yield* Actions.call(render, { session: S1 });
            yield* answer(changed, text("你好"));
            yield* until(S1, runEnds(1));
            return rendered;
          }),
          {
            more: () =>
              Hooks.on(
                request,
                (value) =>
                  Effect.succeed({
                    ...value,
                    entries: value.entries.map((entry) =>
                      !isForeign(entry) && entry.kind === "input" && entry.key === I1
                        ? { ...entry, data: { from: PluginName.make("test/ui"), text: "hello" } }
                        : entry,
                    ),
                  }),
                { stage: "filter" },
              ),
          },
        );
        expect("messages" in rendered && rendered.messages).toStrictEqual([user("hello")]);
        expect(changed.seen.map(({ messages }) => messages)).toStrictEqual([[user("hello")]]);
      }).pipe(Effect.scoped),
  );

  it.effect("at the seq of an entry of another kind with the same key fails the request", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
          yield* Actions.call(TranscriptApi.actions.write, {
            session: S1,
            entries: [{ kind: "acme/note", key: I1, data: {} }],
          });
          const note = seqOf(yield* readAll(S1), "acme/note");
          return { note, rendered: yield* renderFailure };
        }),
        { more: () => appendingAt((value) => seqOf(value.entries, "acme/note"), I1) },
      );
      expect(seen.rendered).toBe(refused("input", seen.note, seen.note));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "pushed into the entries the hook started with, at the seq of an entry it then drops from them in place, fails the request",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            const model = seqOf(yield* readAll(S1), "model");
            return { model, rendered: yield* renderFailure };
          }),
          {
            more: () =>
              Hooks.on(
                request,
                (value) => {
                  const entries = value.entries as Array<LoopEntry>;
                  const at = entries.findIndex((entry) => entry.kind === "model");
                  const [dropped] = entries.splice(at, 1);
                  entries.push({
                    seq: dropped?.seq ?? Seq.make(-1),
                    kind: "input",
                    key: notice,
                    data: { from: PluginName.make("test/x"), notice: true, text: "INDEX" },
                  });
                  return Effect.succeed(value);
                },
                { stage: "extend" },
              ),
          },
        );
        expect(seen.rendered).toBe(refused("input", seen.model, seen.model));
      }).pipe(Effect.scoped),
  );
});

describe("the request hook's system parts", () => {
  it.effect(
    "reach the model as their texts, by ascending priority, negative and fractional ones included, and parts of equal priority in the order handlers appended them; a priority that is not a finite number skips the handler that returned it",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "hi" });
            yield* answer(models, text("你好"));
            yield* until(S1, runEnds(1));
          }),
          {
            more: () =>
              Effect.andThen(
                Hooks.on(
                  request,
                  (value) =>
                    Effect.succeed({
                      ...value,
                      system: [
                        ...value.system,
                        { priority: 300, text: "x" },
                        { priority: 0.5, text: "half" },
                        { priority: 300, text: "z" },
                        { priority: -1, text: "negative" },
                      ],
                    }),
                  { stage: "extend" },
                ),
                Hooks.on(
                  request,
                  (value) =>
                    Effect.succeed({
                      ...value,
                      system: [
                        ...value.system,
                        { priority: 100, text: "kept out" },
                        { priority: Number.POSITIVE_INFINITY, text: "last" },
                      ],
                    }),
                  { stage: "extend" },
                ),
              ),
          },
        );
        expect(models.seen.map(({ system }) => system)).toStrictEqual([
          ["negative", "half", "x", "z"],
        ]);
      }).pipe(Effect.scoped),
  );
});

describe("the request hook's tail parts", () => {
  it.effect(
    "reach the model as their own field of texts, by ascending priority and in append order among equals, and no entry holds them; a priority that is not a finite number skips the handler that returned it",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asUi(
          models,
          Effect.gen(function* () {
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(send, { session: S1, id: I1, text: "hi" });
            yield* answer(models, text("你好"));
            yield* until(S1, runEnds(1));
          }),
          {
            more: () =>
              Effect.andThen(
                Hooks.on(
                  request,
                  (value) =>
                    Effect.succeed({
                      ...value,
                      tail: [
                        ...value.tail,
                        { priority: 300, text: "x" },
                        { priority: -1, text: "negative" },
                        { priority: 300, text: "z" },
                      ],
                    }),
                  { stage: "extend" },
                ),
                Hooks.on(
                  request,
                  (value) =>
                    Effect.succeed({
                      ...value,
                      tail: [...value.tail, { priority: Number.POSITIVE_INFINITY, text: "last" }],
                    }),
                  { stage: "extend" },
                ),
              ),
          },
        );
        expect(models.seen.map(({ tail }) => tail)).toStrictEqual([["negative", "x", "z"]]);
        expect(models.seen.map(({ messages }) => messages)).toStrictEqual([
          [{ role: "user", parts: [{ type: "text", text: "hi" }] }],
        ]);
      }).pipe(Effect.scoped),
  );
});
